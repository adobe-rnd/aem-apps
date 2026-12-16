/*
 * Copyright 2026 Adobe Systems Incorporated
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
/* eslint-disable no-underscore-dangle, import/no-unresolved, no-console */
/* eslint-disable class-methods-use-this, function-paren-newline, indent */
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { LitElement, html, nothing } from 'da-lit';
import {
  getUserEmail,
  createVersion,
  publishContent,
  bulkPublishContent,
  pollJobStatus,
  checkPublishRequest,
  approveRequests,
  isFinalStep,
  isUnchangedApproval,
  rejectRequest,
  withdrawRequest,
  getAllPendingRequestsForUser,
  getAllPendingRequestsByRequester,
  resendPublishRequest,
  fetchSiteConfig,
  getLiveHostFromConfig,
  fetchDisplaySettings,
  getSetupGap,
  emailWarning,
} from './api.js';
import { DA_FOLDER_REFUSAL, isDaFolderPath } from '../../shared/da-folder.js';
import { SITE_BUSY_WAITING } from '../../shared/hlx6.js';

// Super Lite (sl-*) — Spectrum-aligned controls for DA; pairs with S2 tokens in CSS.
// NX style pipeline matches other da.live shell apps (e.g. MSM): nx.js loadStyle + getStyle.
const NX = 'https://da.live/nx2';
let nexter = null;
let sl = null;
let styles = null;
try {
  const [{ default: getStyle }, { loadStyle, getColorScheme }] = await Promise.all([
    import(`${NX}/public/utils/styles.js`),
    import(`${NX}/scripts/nx.js`),
  ]);
  document.documentElement.style.colorScheme = getColorScheme() === 'dark-scheme' ? 'dark' : 'light';
  await Promise.all([
    loadStyle(`${NX}/styles/styles.css`),
    loadStyle(`${NX}/public/sl/styles.css`),
  ]);
  await import(`${NX}/public/sl/components.js`);
  [nexter, sl, styles] = await Promise.all([
    getStyle(`${NX}/styles/styles.css`),
    getStyle(`${NX}/public/sl/styles.css`),
    getStyle(import.meta.url),
  ]);
} catch (e) {
  console.warn('Failed to load styles:', e);
}

// RUM helper – safely fires a checkpoint if the RUM script is loaded
function sampleRUM(checkpoint, data = {}) {
  try {
    window.hlx?.rum?.sampleRUM?.(checkpoint, data);
  } catch { /* noop */ }
}

/** Parse `org/site` or `/org/site/` into `{ org, site }`. Returns null if invalid. */
function parseOrgSitePath(raw) {
  const normalized = (raw || '').trim().replace(/^\/+/, '').replace(/\/+$/, '');
  if (!normalized) return null;
  const parts = normalized.split('/').filter((segment) => segment.length > 0);
  if (parts.length !== 2) return null;
  const [org, site] = parts;
  if (!org || !site) return null;
  return { org, site };
}

class PublishRequestsApp extends LitElement {
  static properties = {
    context: { attribute: false },
    token: { attribute: false },
    // view states: 'loading', 'idle', 'inbox', 'review', 'approved',
    //               'rejected', 'error', 'unauthorized', 'no-request'
    _state: { state: true },
    _isProcessing: { state: true },
    _message: { state: true },
    _userEmail: { state: true },
    _needsEmail: { state: true },
    // Request data
    _org: { state: true },
    _site: { state: true },
    _path: { state: true },
    _liveHost: { state: true },
    _authorEmail: { state: true },
    _previewUrl: { state: true },
    _comment: { state: true },
    _requester: { state: true },
    // Single-review mode: the pending row, kept for its step position
    _reviewRequest: { state: true },
    _nextStep: { state: true },
    // Inbox mode
    _pendingRequests: { state: true },
    _processingPaths: { state: true },
    _approveAllProcessing: { state: true },
    // My-requests mode: tracks per-path action ('resending' | 'withdrawing')
    _myRequestActions: { state: true },
    // Toolbar
    _orgSiteValue: { state: true },
    // Inline reject error
    _rejectError: { state: true },
    _setupReason: { state: true },
    _notificationsOff: { state: true },
  };

  constructor() {
    super();
    this._state = 'loading';
    this._isProcessing = false;
    this._message = null;
    this._userEmail = '';
    this._needsEmail = false;
    this._org = '';
    this._site = '';
    this._path = '';
    this._liveHost = null;
    this._authorEmail = '';
    this._previewUrl = '';
    this._comment = '';
    this._reviewRequest = null;
    this._pendingRequests = [];
    this._processingPaths = new Set();
    this._approveAllProcessing = false;
    this._requester = false;
    this._myRequestActions = new Map();
    this._orgSiteValue = '';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [nexter, sl, styles].filter(Boolean);
    this.init();
  }

  /**
   * Build the parent DA app base URL from the context.
   * Since this app runs inside a DA iframe, window.location reflects the
   * iframe origin, not the parent DA URL. The context provides the host
   * org/repo used to construct the parent-level DA app path.
   */
  get appBaseUrl() {
    const { org, repo } = this.context || {};
    const appPath = 'tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2';
    return `https://da.live/app/${org}/${repo}/${appPath}`;
  }

  get liveUrl() {
    const path = this._path?.replace(/\/index$/, '/') || '';
    return `https://${this._liveHost}${path}`;
  }

  getPreviewUrl(path) {
    const preview = new URL(`https://main--${this._site}--${this._org}.aem.page`);
    preview.pathname = path?.replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
    return preview.href;
  }

  get diffUrl() {
    // Use the Page Status diff tool with embed mode for clean iframe display
    return `https://tools.aem.live/tools/page-status/diff.html?org=${encodeURIComponent(this._org)}&site=${encodeURIComponent(this._site)}&path=${encodeURIComponent(this._path)}`;
  }

  getDiffUrlForPath(path) {
    return `https://tools.aem.live/tools/page-status/diff.html?org=${encodeURIComponent(this._org)}&site=${encodeURIComponent(this._site)}&path=${encodeURIComponent(path)}`;
  }

  getReviewUrl(request) {
    const params = this.navigationParams({ org: this._org, site: this._site, path: request.path });
    return `${this.appBaseUrl}?${params.toString()}`;
  }

  getInboxUrl() {
    const params = this.navigationParams({ org: this._org, site: this._site });
    return `${this.appBaseUrl}?${params.toString()}`;
  }

  // Always the production setup app with only org and site: never `ref` or `env`.
  get setupUrl() {
    const app = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup';
    return `${app}?org=${encodeURIComponent(this._org)}&site=${encodeURIComponent(this._site)}`;
  }

  async isSetUp() {
    this._setupReason = await getSetupGap(this._org, this._site, this.token);
    if (this._setupReason) this._state = 'not-set-up';
    return !this._setupReason;
  }

  navigationParams(values) {
    const current = new URLSearchParams(window.location.search);
    const params = new URLSearchParams(values);
    ['env', 'ref'].forEach((key) => {
      if (current.has(key)) params.set(key, current.get(key));
    });
    return params;
  }

  async loadSiteSettings(org, site) {
    try {
      const [siteConfig, displaySettings] = await Promise.all([
        fetchSiteConfig(org, site),
        fetchDisplaySettings(org, site, this.token),
      ]);
      this._liveHost = getLiveHostFromConfig(org, site, siteConfig);
      if (displaySettings.accentColor) {
        this.style.setProperty('--pw-accent', displaySettings.accentColor);
      }
      if (displaySettings.accentColorHover) {
        this.style.setProperty('--pw-accent-hover', displaySettings.accentColorHover);
      }
      this._notificationsOff = displaySettings.notificationsDisabled === true;
    } catch {
      this._liveHost = null;
    }
  }

  updateUrl(params) {
    try {
      const qs = this.navigationParams(params).toString();
      window.history.replaceState(null, '', `${window.location.pathname}?${qs}`);
    } catch { /* cross-origin iframe — ignore */ }
  }

  async init() {
    this._userEmail = await getUserEmail(this.token);
    this._needsEmail = !this._userEmail;

    const urlParams = new URLSearchParams(window.location.search);
    this._org = urlParams.get('org') || '';
    this._site = urlParams.get('site') || '';
    this._path = urlParams.get('path') || '';
    this._authorEmail = '';
    this._previewUrl = '';
    this._comment = '';
    this._requester = urlParams.get('requester') || false;

    if (this._org && this._site) {
      this._orgSiteValue = `/${this._org}/${this._site}`;
    }

    if (!this._org || !this._site) {
      this._state = 'idle';
      return;
    }

    if (!await this.isSetUp()) return;
    await this.loadSiteSettings(this._org, this._site);

    // Sample RUM enhancer if the RUM script is loaded
    window.hlx?.rum?.sampleRUM?.enhance?.();

    sampleRUM('publish-requests-app:loaded', { source: window.location.href });

    // If no path specified → inbox or my-requests mode
    if (!this._path) {
      if (this._requester) {
        await this.initMyRequests();
      } else {
        await this.initInbox();
      }
      return;
    }

    // Path specified → single-request review mode
    await this.initReview();
  }

  /**
   * Initialize inbox mode: fetch all pending requests the user can approve
   */
  async initInbox() {
    if (this._needsEmail) {
      this._state = 'error';
      this._message = { type: 'error', text: 'Unable to determine your email. Please log in to DA first.' };
      return;
    }

    try {
      const requests = await getAllPendingRequestsForUser(
        this._org, this._site, this._userEmail, this.token,
      );

      this._pendingRequests = requests;
      this._state = 'inbox';
    } catch (error) {
      console.error('Error initializing inbox:', error);
      this._state = 'error';
      this._message = { type: 'error', text: error.message };
    }
  }

  /**
   * Re-read the inbox from the worker after an approval. An approved step can
   * land on the same person again (they approve consecutive steps, or the next
   * step is skipped and they staff the one after), so dropping the row locally
   * would hide work that is still theirs.
   */
  async refreshInbox() {
    try {
      this._pendingRequests = await getAllPendingRequestsForUser(
        this._org, this._site, this._userEmail, this.token,
      );
    } catch (error) {
      console.error('Error refreshing inbox:', error);
    }
  }

  /**
   * Initialize my-requests mode: fetch all pending requests submitted by the current user
   */
  async initMyRequests() {
    if (this._needsEmail) {
      this._state = 'error';
      this._message = { type: 'error', text: 'Unable to determine your email. Please log in to DA first.' };
      return;
    }

    try {
      const requests = await getAllPendingRequestsByRequester(
        this._org, this._site, this._userEmail, this.token,
      );

      this._pendingRequests = requests;
      this._state = 'my-requests';
    } catch (error) {
      console.error('Error loading my requests:', error);
      this._state = 'error';
      this._message = { type: 'error', text: error.message };
    }
  }

  /**
   * Initialize single-request review mode (existing behavior)
   */
  async initReview() {
    try {
      await this.loadReview();
    } catch (error) {
      this._state = 'error';
      this._message = { type: 'error', text: error.message };
    }
  }

  async loadReview() {
    // Check if this path has a pending publish request in the requests sheet
    const pendingRequest = await checkPublishRequest(this._org, this._site, this._path, this.token);
    if (!pendingRequest) {
      this._state = 'no-request';
      this._message = { type: 'error', text: 'No pending publish request found for this content path.' };
      return;
    }
    this._reviewRequest = pendingRequest;

    this._authorEmail = pendingRequest.requester || '';
    this._comment = pendingRequest.comment || '';
    if (![this._org, this._site].every((value) => /^[a-z0-9-]+$/.test(value))) {
      this._state = 'error';
      this._message = { type: 'error', text: 'Invalid organization or site.' };
      return;
    }
    this._previewUrl = this.getPreviewUrl(this._path);

    this._state = 'review';
  }

  // ======== Toolbar handler — loads inbox inline ========

  async handleSiteSelect(e) {
    if (e) e.preventDefault();
    this._message = null;

    const input = this.shadowRoot.querySelector('#org-site');
    const orgSite = (input?.value ?? '').trim();
    const parsed = parseOrgSitePath(orgSite);
    if (!parsed) {
      this._message = {
        type: 'error',
        text: 'Enter organization and site as /org/site (for example aemsites/da-blog-tools).',
      };
      return;
    }
    const { org, site } = parsed;

    this._state = 'loading';

    if (!this._userEmail) {
      this._userEmail = await getUserEmail(this.token);
      this._needsEmail = !this._userEmail;
    }

    if (this._needsEmail) {
      this._state = 'idle';
      this._message = { type: 'error', text: 'Unable to determine your email. Please log in to DA first.' };
      return;
    }

    this._org = org;
    this._site = site;
    this._orgSiteValue = `/${org}/${site}`;
    this._path = '';
    this._pendingRequests = [];

    const urlParams = { org, site };
    if (this._requester) urlParams.requester = 'true';
    this.updateUrl(urlParams);

    if (!await this.isSetUp()) return;
    await this.loadSiteSettings(org, site);

    // Load inbox inline — these methods set _state to 'inbox'/'my-requests' when done
    if (this._requester) {
      await this.initMyRequests();
    } else {
      await this.initInbox();
    }
  }

  // ======== Inline review — opens detail view without page navigation ========

  async handleInlineReview(request) {
    this._path = request.path;
    this._authorEmail = request.requester || request.authorEmail || '';
    this._comment = request.comment || '';
    this._message = null;
    this._state = 'loading';

    const urlParams = {
      org: this._org,
      site: this._site,
      path: request.path,
    };
    this.updateUrl(urlParams);

    await this.initReview();
  }

  // ======== Back to inbox — inline, no navigation ========

  backToInbox(e) {
    if (e) e.preventDefault();
    const reviewedPath = this._path;
    this._path = '';
    this._authorEmail = '';
    this._comment = '';
    this._previewUrl = '';
    this._message = null;
    this._rejectError = null;
    this._isProcessing = false;

    // Remove the just-processed request from the cached list
    if (reviewedPath && (this._state === 'approved' || this._state === 'rejected')) {
      this._pendingRequests = this._pendingRequests.filter((r) => r.path !== reviewedPath);
    }

    const urlParams = { org: this._org, site: this._site };
    if (this._requester) urlParams.requester = 'true';
    this.updateUrl(urlParams);

    if (this._pendingRequests.length > 0) {
      this._state = this._requester ? 'my-requests' : 'inbox';
    } else if (this._requester) {
      this.initMyRequests();
    } else {
      this.initInbox();
    }
  }

  // ======== Single-request action handlers ========

  // Shown while a Helix 6 publish waits for the busy site (`onWait`).
  showSiteBusyWait() {
    this._message = { type: 'info', text: SITE_BUSY_WAITING };
    this.requestUpdate();
  }

  mutationNotice(result, text) {
    const warning = [emailWarning(result.emailErrors), result.versionWarning]
      .filter(Boolean).join(' ');
    return {
      type: warning ? 'info' : 'success',
      text: warning ? `${text} ${warning}` : text,
    };
  }

  async prepareApproval(request) {
    const fresh = await checkPublishRequest(this._org, this._site, request.path, this.token);
    if (!isUnchangedApproval(request, fresh)) {
      throw new Error('This request changed or cannot be approved. Refresh and review its current step.');
    }
    return fresh;
  }

  /**
   * The worker's current row for each path, in one re-read of the inbox (each
   * worker read costs Helix 6 several api.aem.live calls against the site's
   * rate limit): the first pending row, which the worker approves.
   * @returns {Promise<Map<string, Object>>}
   */
  async currentRows() {
    const current = await getAllPendingRequestsForUser(
      this._org, this._site, this._userEmail, this.token,
    );
    const byPath = new Map();
    current.forEach((row) => { if (!byPath.has(row.path)) byPath.set(row.path, row); });
    return byPath;
  }

  /**
   * Approve All's freshness check: every selected row against the current
   * ones (currentRows). Throws when any row changed; returns the fresh rows
   * otherwise.
   */
  async prepareApprovals(requests) {
    const byPath = await this.currentRows();
    return requests.map((request) => {
      const fresh = byPath.get(request.path);
      if (!isUnchangedApproval(request, fresh)) {
        throw new Error(`${request.path} changed or cannot be approved. Refresh and review its current step.`);
      }
      return fresh;
    });
  }

  /**
   * The final rows still unchanged right before they go live, after the
   * intermediate steps were recorded (their writes and emails take a while),
   * read again once; `error` names those that changed. Nothing goes live when
   * they can't be read.
   * @returns {Promise<{finals: Object[], error: string|null}>}
   */
  async recheckFinals(finals) {
    let byPath;
    try {
      byPath = await this.currentRows();
    } catch (error) {
      return { finals: [], error: `Nothing was published: the final requests couldn't be checked again. ${error.message}` };
    }
    const fresh = finals
      .filter((request) => isUnchangedApproval(request, byPath.get(request.path)));
    const changed = finals.filter((request) => !fresh.includes(request)).map(({ path }) => path);
    return {
      finals: fresh.map(({ path }) => byPath.get(path)),
      error: changed.length ? `Not published: ${changed.join(', ')} changed while the other steps were recorded. Refresh and review their current step.` : null,
    };
  }

  /**
   * Create DA versions for published paths, stopping at the first batch the
   * busy site refused.
   * @returns {Promise<string|null>} Warning text, or null when all succeeded.
   */
  async versionPublishedPaths(paths) {
    const versions = [];
    const batchSize = 6;
    for (let i = 0; i < paths.length && !versions.some((v) => v.busy); i += batchSize) {
      const batchPaths = paths.slice(i, i + batchSize);
      // eslint-disable-next-line no-await-in-loop
      const batch = await Promise.all(batchPaths.map((path) => createVersion(
        this._org, this._site, path,
      )));
      versions.push(...batch);
    }
    const busy = paths.filter((path, i) => !versions[i] || versions[i].busy);
    const failed = paths.filter((path, i) => !busy.includes(path) && !versions[i].success);
    const warnings = [
      failed.length && `DA version not created for: ${failed.join(', ')}.`,
      busy.length && `The site was busy, so no DA version was created for: ${busy.join(', ')}.`,
    ].filter(Boolean);
    return warnings.length ? warnings.join(' ') : null;
  }

  async approveOne(request) {
    // A .da folder holds site config and request data: never approved or published.
    if (isDaFolderPath(request?.path)) {
      return { success: false, published: false, error: DA_FOLDER_REFUSAL };
    }
    let published = false;
    try {
      const fresh = await this.prepareApproval(request);
      if (fresh.isFinal) {
        const publication = await publishContent(this._org, this._site, fresh.path);
        if (!publication.success) return publication;
        published = true;
      }
      const result = await approveRequests(
        this._org, this._site, [fresh.path], this.token, fresh.stepInfo.current, fresh.isFinal,
      );
      let versionWarning = null;
      if (published) {
        const version = await createVersion(this._org, this._site, fresh.path);
        if (!version.success) versionWarning = `DA version not created (${version.error}).`;
      }
      if (result.status === 409 || result.stale?.includes(fresh.path)) {
        await checkPublishRequest(this._org, this._site, fresh.path, this.token).catch(() => {});
        return { success: false, published, error: 'Approval conflict. The request changed; refresh and review its current status.' };
      }
      const accepted = fresh.isFinal ? result.completed?.includes(fresh.path)
        : result.advanced?.includes(fresh.path);
      if (!result.success || !accepted || result.unauthorized?.includes(fresh.path)
        || result.notFound?.includes(fresh.path)) {
        return {
          success: false,
published,
          error: published ? `Published, but workflow was not completed. ${result.error || 'Refresh to check the request.'}`
            : result.error || 'Approval was not recorded. Refresh to check access and request status.',
        };
      }
      const nextRequest = fresh.isFinal ? null : await checkPublishRequest(
        this._org, this._site, fresh.path, this.token,
      ).catch(() => null);
      return {
        ...result, success: true, published, versionWarning, nextStep: nextRequest?.stepInfo,
      };
    } catch (error) {
      return { success: false, published, error: error.message };
    }
  }

  async handleApprove() {
    // guard against re-entry before Lit re-render disables the button
    if (this._isProcessing) return;
    if (this._needsEmail) {
      this._message = { type: 'error', text: 'Unable to determine your email. Please log in again.' };
      return;
    }

    this._isProcessing = true;
    this._message = null;

    try {
      const result = await this.approveOne(this._reviewRequest);
      if (result.success) {
        this._nextStep = result.nextStep;
        this._state = result.completed?.includes(this._path) ? 'approved' : 'advanced';
        this._message = this.mutationNotice(result, result.published ? 'Published.' : 'Step approved.');
      } else {
        this._message = { type: 'error', text: result.error };
      }
    } finally {
      this._isProcessing = false;
    }
  }

  async handleReject() {
    if (this._reviewRequest?.canApproveNow !== true) {
      this._message = { type: 'error', text: 'This step is awaiting another reviewer. Refresh to check access.' };
      return;
    }
    if (this._needsEmail) {
      this._rejectError = 'Unable to determine your email. Please log in again.';
      return;
    }

    const textarea = this.shadowRoot.querySelector('#reason');
    const reason = (textarea?.value ?? '').trim();

    if (!reason) {
      this._rejectError = 'Please provide a reason for rejection.';
      return;
    }

    this._rejectError = null;
    this._isProcessing = true;
    this._message = null;

    // Reject server-side: removes the pending row + emails the author the reason.
    const result = await rejectRequest(this._org, this._site, this._path, reason, this.token);

    this._isProcessing = false;

    if (result.success) {
      this._state = 'rejected';
      this._message = this.mutationNotice(result, 'Request rejected.');
    } else {
      this._message = { type: 'error', text: result.error };
    }
  }

  // ======== Inbox action handlers ========

  async handleInboxApprove(request) {
    if (this._processingPaths.has(request.path)) return; // guard against re-entry
    this._processingPaths = new Set([...this._processingPaths, request.path]);
    this.requestUpdate();

    try {
      const result = await this.approveOne(request);
      if (result.success) {
        this._message = this.mutationNotice(result, result.published ? `Published: ${request.path}` : `Step approved: ${request.path}`);
        await this.refreshInbox();
      } else {
        this._message = { type: 'error', text: result.error };
      }
    } finally {
      const updated = new Set(this._processingPaths);
      updated.delete(request.path);
      this._processingPaths = updated;
    }
  }

  /**
   * Record approval for several requests, grouped by the step each is waiting
   * on. Sequential: every call rewrites the whole requests sheet, so concurrent
   * writes would lose updates.
   */
  async approveGrouped(requests) {
    const byStep = new Map();
    requests.forEach((request) => {
      const step = request.stepInfo?.current;
      const final = request.isFinal === true;
      const key = `${step}:${final}`;
      if (!byStep.has(key)) byStep.set(key, { step, final, paths: [] });
      byStep.get(key).paths.push(request.path);
    });

    const approved = [];
    const errors = [];
    const warnings = [];
    const groups = [...byStep.values()];
    await groups.reduce(async (previous, { step, final, paths }) => {
      await previous;
      const result = await approveRequests(this._org, this._site, paths, this.token, step, final);
      const accepted = final ? result.completed || []
        : result.advanced || [];
      const denied = new Set([
        ...(result.stale || []), ...(result.unauthorized || []), ...(result.notFound || []),
      ]);
      const successes = paths.filter((path) => accepted.includes(path) && !denied.has(path));
      approved.push(...successes);
      const failed = paths.filter((path) => !successes.includes(path));
      // A conflict shows in the inbox read that ends Approve All, not a read per path.
      if (failed.length) {
        errors.push(`Not approved: ${failed.join(', ')}. ${result.error || 'Refresh to check conflicts, authorization, or requests not found.'}`);
      }
      const emailed = emailWarning(result.emailErrors);
      if (emailed) warnings.push(`Approval recorded. ${emailed}`);
    }, Promise.resolve());

    return { approved, error: errors.join(' ') || null, warning: warnings.join(' ') || null };
  }

  async handleApproveAll() {
    const approvable = this._pendingRequests.filter((r) => r.canApproveNow === true);
    const waiting = this._pendingRequests.length - approvable.length;
    // A .da folder holds site config and request data: such requests are never approved.
    const refused = approvable.filter((r) => isDaFolderPath(r.path)).map((r) => r.path);
    const refusedError = refused.length ? `Not approved: ${refused.join(', ')}. ${DA_FOLDER_REFUSAL}` : null;
    const listed = approvable.filter((r) => !isDaFolderPath(r.path));
    if (listed.length === 0) {
      if (refusedError) this._message = { type: 'error', text: refusedError };
      return;
    }

    this._approveAllProcessing = true;
    this._message = null;

    let actionable;
    try {
      actionable = await this.prepareApprovals(listed);
    } catch (error) {
      this._approveAllProcessing = false;
      this._message = { type: 'error', text: error.message };
      return;
    }

    let finals = actionable.filter((r) => isFinalStep(r));
    const intermediates = actionable.filter((r) => !isFinalStep(r));
    const intermediateResult = await this.approveGrouped(intermediates);
    let changedError = null;
    if (finals.length && intermediates.length) {
      ({ finals, error: changedError } = await this.recheckFinals(finals));
    }

    let publishedPaths = [];
    let publishError = null;

    // Only requests on their last staffed step may go live.
    if (finals.length > 0) {
      const paths = finals.map((r) => r.path);
      this._message = { type: 'info', text: `Starting bulk publish of ${paths.length} pages...` };
      this.requestUpdate();

      try {
        const bulkResult = await bulkPublishContent(this._org, this._site, paths);
        if (!bulkResult.success) {
          publishError = `Bulk publish failed: ${bulkResult.error}`;
        } else if (bulkResult.links?.self) {
          const onWait = () => this.showSiteBusyWait();
          const jobResult = await pollJobStatus(bulkResult.links.self, { onWait });
          const confirmed = new Set((jobResult.job?.data?.resources || [])
            .filter((resource) => resource.status === 200 || resource.status === 304)
            .map((resource) => resource.path));
          publishedPaths = paths.filter((path) => confirmed.has(path));
          const unconfirmed = paths.filter((path) => !confirmed.has(path));
          if (!jobResult.success || unconfirmed.length) {
            publishError = `Publication not confirmed for: ${unconfirmed.join(', ') || 'remaining job resources'}. ${jobResult.error || ''} Check the live pages before retrying.`;
          }
        } else {
          publishError = 'Bulk publication could not be confirmed. No job link was returned. Check the live pages before retrying.';
        }
      } catch (error) {
        publishError = `Bulk publish could not be confirmed. ${error.message}`;
      }
    }

    const publishedSet = new Set(publishedPaths);
    const finalResult = await this.approveGrouped(finals.filter((r) => publishedSet.has(r.path)));
    const versionWarning = await this.versionPublishedPaths(publishedPaths);

    const approved = [...intermediateResult.approved, ...finalResult.approved];
    const error = [intermediateResult.error, changedError, finalResult.error, refusedError]
      .filter(Boolean).join(' ');
    const warning = [intermediateResult.warning, finalResult.warning, versionWarning]
      .filter(Boolean).join(' ');

    const approvedSet = new Set(approved);
    await this.refreshInbox();
    this._approveAllProcessing = false;

    const publishedCount = finals.filter((r) => approvedSet.has(r.path)).length;
    const advancedCount = intermediates.filter((r) => approvedSet.has(r.path)).length;
    const parts = [];
    if (publishedCount > 0) parts.push(`${publishedCount} published`);
    if (advancedCount > 0) parts.push(`${advancedCount} advanced to the next step`);
    if (waiting > 0) parts.push(`${waiting} awaiting other reviewers`);
    const summary = parts.length > 0 ? `${parts.join(', ')}.` : 'Nothing was approved.';

    this._message = publishError || error
      ? { type: 'error', text: `${summary} ${publishError || ''} ${error || ''} ${versionWarning || ''}`.trim() }
      : { type: warning ? 'info' : 'success', text: `${summary} ${warning || ''}`.trim() };
  }

  // ======== My-requests action handlers ========

  async handleMyRequestResend(request) {
    if (this._notificationsOff || this._myRequestActions.has(request.path)) return;
    this._myRequestActions = new Map([...this._myRequestActions, [request.path, 'resending']]);
    this._message = null;

    const result = await resendPublishRequest(
      this._org, this._site, request.path, this._userEmail, this.token,
    );

    const updated = new Map(this._myRequestActions);
    updated.delete(request.path);
    this._myRequestActions = updated;

    if (result.success) {
      this._message = this.mutationNotice(result, `Publish request re-sent for ${request.path}`);
    } else {
      // A refused recipient domain is its own message, not a setup problem.
      const text = result.code === 'recipient-domain-not-allowed' ? result.error : `Failed to resend: ${result.error}`;
      this._message = { type: 'error', text };
    }
  }

  async handleMyRequestWithdraw(request) {
    if (this._myRequestActions.has(request.path)) return;
    this._myRequestActions = new Map([...this._myRequestActions, [request.path, 'withdrawing']]);
    this._message = null;

    const result = await withdrawRequest(
      this._org, this._site, request.path, this.token,
    );

    const updated = new Map(this._myRequestActions);
    updated.delete(request.path);
    this._myRequestActions = updated;

    if (result.success) {
      this._pendingRequests = this._pendingRequests.filter((r) => r.path !== request.path);
      this._message = this.mutationNotice(result, `Withdrawn: ${request.path}`);
    } else {
      this._message = { type: 'error', text: `Failed to withdraw: ${result.error}` };
    }
  }

  // ======== Render helpers ========

  renderLoading() {
    return html`
      <div class="loading-container" role="status" aria-live="polite" aria-busy="true">
        <div class="spectrum-loading-indicator" aria-hidden="true"></div>
        <p class="loading-label">Loading…</p>
      </div>
    `;
  }

  renderMessage() {
    if (!this._message) return nothing;
    return html`<div class="message ${this._message.type}">${this._message.text}</div>`;
  }

  // ======== Persistent toolbar (always visible) ========

  renderToolbar() {
    const isRequesterMode = !!this._requester;
    const title = isRequesterMode ? 'My Publish Requests' : 'Publish Request Inbox';
    const primaryLabel = isRequesterMode ? 'View my requests' : 'View publish requests';

    return html`
      <div class="site-select-container">
        <header class="site-select-header">
          <h1 class="site-select-title">${title}</h1>
        </header>

        <div class="site-select-toolbar">
          <div class="site-select-field site-select-field--grow">
            <sl-input
              type="text"
              id="org-site"
              placeholder="/org/site"
              autocomplete="off"
              aria-label="Organization and site, format org slash site"
              .value=${this._orgSiteValue}
              @keydown=${(e) => { if (e.key === 'Enter') this.handleSiteSelect(); }}
            ></sl-input>
          </div>
          <sl-button
            class="pw-fill-accent site-select-submit"
            @click=${() => this.handleSiteSelect()}
          >
            ${primaryLabel}
          </sl-button>
        </div>
      </div>
    `;
  }

  renderContent() {
    switch (this._state) {
      case 'loading':
        return this.renderLoading();
      case 'idle':
        return nothing;
      case 'error':
        return this.renderError();
      case 'unauthorized':
        return this.renderUnauthorized();
      case 'no-request':
        return this.renderNoRequest();
      case 'inbox':
        return this.renderInbox();
      case 'my-requests':
        return this.renderMyRequests();
      case 'approved':
        return this.renderApproved();
      case 'advanced':
        return this.renderAdvanced();
      case 'rejected':
        return this.renderRejected();
      case 'review':
        return this.renderReview();
      case 'not-set-up':
        return this.renderNotSetUp();
      default:
        return nothing;
    }
  }

  renderNotSetUp() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--neutral">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 15a1 1 0 1 1 1-1 1 1 0 0 1-1 1Zm1-4.5a1 1 0 0 1-2 0v-4a1 1 0 0 1 2 0Z" fill="currentColor"/></svg>
        </div>
        <h2 class="status-heading">Not Set Up Yet</h2>
        <p class="status-body">
          <strong>${this._org}/${this._site}</strong> ${this._setupReason}.
          A config admin for the site can finish setup.
        </p>
        <div class="decision-actions">
          <a class="setup-link" href=${this.setupUrl} target="_blank" rel="noopener">Open setup</a>
          <sl-button class="pw-quiet-secondary" @click=${() => { this._state = 'loading'; this.init(); }}>Check Again</sl-button>
        </div>
      </div>
    `;
  }

  // ======== Inbox renders ========

  renderInbox() {
    return html`
      <div class="inbox-container">
        <header class="inbox-header">
          <div>
            <p class="inbox-subtitle">Logged in as <strong>${this._userEmail}</strong></p>
          </div>
          ${this._pendingRequests.length > 0
            ? html`<span class="inbox-count">${this._pendingRequests.length} pending</span>`
            : nothing}
        </header>

        ${this._pendingRequests.length === 0
          ? this.renderInboxEmpty()
          : this.renderInboxList()}
      </div>
    `;
  }

  renderInboxEmpty() {
    return html`
      <div class="inbox-empty">
        <h2>No Pending Requests</h2>
        <p>You have no publish requests waiting for your approval.</p>
      </div>
    `;
  }

  renderInboxList() {
    return html`
      <div class="inbox-list">
        ${this._pendingRequests.map((request) => this.renderInboxItem(request))}
      </div>

      <div class="inbox-actions-bar">
        <sl-button
          class="pw-fill-accent"
          @click=${this.handleApproveAll}
          ?disabled=${this._approveAllProcessing || this.actionableCount === 0}
        >
          ${this._approveAllProcessing
            ? 'Processing all...'
            : `Approve All (${this.actionableCount})`}
        </sl-button>
      </div>
    `;
  }

  renderInboxItem(request) {
    const isProcessing = this._processingPaths.has(request.path);
    const reviewUrl = this.getReviewUrl(request);
    const diffUrl = this.getDiffUrlForPath(request.path);
    const requester = request.requester || 'Unknown';

    return html`
      <details class="inbox-item">
        <summary class="inbox-item-header">
          <svg class="inbox-item-chevron" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4"/></svg>
          <span class="inbox-item-path">${request.path}</span>
          <span class="inbox-item-actions">
            <a href="${diffUrl}" target="_blank" rel="noopener" class="action-link">
              <svg class="action-icon" viewBox="0 0 18 18"><path d="M16.5 1h-15A1.5 1.5 0 0 0 0 2.5v13A1.5 1.5 0 0 0 1.5 17h15a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 16.5 1ZM9 16H1.5a.5.5 0 0 1-.5-.5V3h8v13Zm8-.5a.5.5 0 0 1-.5.5H10V3h7v12.5Z"/></svg>
              Diff
            </a>
            <a href="${reviewUrl}" class="action-link" @click=${(e) => { e.preventDefault(); this.handleInlineReview(request); }}>
              <svg class="action-icon" viewBox="0 0 18 18"><path d="M9 1a8 8 0 1 0 8 8 8 8 0 0 0-8-8Zm0 15a7 7 0 1 1 7-7 7 7 0 0 1-7 7Z"/><path d="M9 4a1 1 0 0 0-1 1v4a1 1 0 0 0 .553.894l3 1.5a1 1 0 0 0 .894-1.788L10 8.382V5a1 1 0 0 0-1-1Z"/></svg>
              Review
            </a>
            <sl-button
              class="pw-fill-accent pw-action-sm"
              @click=${(e) => { e.stopPropagation(); this.handleInboxApprove(request); }}
              ?disabled=${isProcessing || this._approveAllProcessing || request.canApproveNow !== true}
            >
              ${this.approveLabel(request, isProcessing)}
            </sl-button>
          </span>
        </summary>
        <div class="inbox-item-details">
          <div class="inbox-item-detail-row">
            <span class="detail-label">Requested by</span>
            <span class="detail-value">${requester}</span>
          </div>
          ${request.stepInfo && request.stepInfo.count > 1 ? html`
            <div class="inbox-item-detail-row">
              <span class="detail-label">Step</span>
              <span class="detail-value">
                ${request.stepInfo.current} of ${request.stepInfo.count}${request.stepInfo.title ? ` — ${request.stepInfo.title}` : ''}
                ${request.canApproveNow !== true ? ' (awaiting another reviewer)' : ''}
              </span>
            </div>
          ` : nothing}
          ${request.comment ? html`
            <div class="inbox-item-detail-row">
              <span class="detail-label">Message</span>
              <span class="detail-value">${request.comment}</span>
            </div>
          ` : nothing}
        </div>
      </details>
    `;
  }

  /** Who the current step is waiting on, for the requester's own queue. */
  renderWaitingOn(request) {
    const approvers = request.stepInfo?.approvers;
    if (!approvers?.length) return nothing;
    return html`
      <div class="inbox-item-detail-row">
        <span class="detail-label">Waiting on</span>
        <span class="detail-value">${approvers.join(', ')}</span>
      </div>`;
  }

  approveLabel(request, isProcessing) {
    if (request.canApproveNow !== true) return 'Awaiting other reviewers';
    if (!isFinalStep(request)) return isProcessing ? 'Approving...' : 'Approve Step';
    return isProcessing ? 'Publishing...' : 'Approve & Publish';
  }

  /** Requests waiting on a step this user can act on right now. */
  get actionableCount() {
    return this._pendingRequests.filter((r) => r.canApproveNow === true).length;
  }

  // ======== My Requests (requester view) renders ========

  renderMyRequests() {
    return html`
      <div class="inbox-container">
        <header class="inbox-header">
          <div>
            <p class="inbox-subtitle">Logged in as <strong>${this._userEmail}</strong></p>
          </div>
          ${this._pendingRequests.length > 0
            ? html`<span class="inbox-count">${this._pendingRequests.length} pending</span>`
            : nothing}
        </header>

        ${this._pendingRequests.length === 0
          ? this.renderMyRequestsEmpty()
          : this.renderMyRequestsList()}
      </div>
    `;
  }

  renderMyRequestsEmpty() {
    return html`
      <div class="inbox-empty">
        <h2>No Pending Requests</h2>
        <p>You have no pending publish requests awaiting approval.</p>
      </div>
    `;
  }

  renderMyRequestsList() {
    return html`
      <div class="inbox-list">
        ${this._pendingRequests.map((request) => this.renderMyRequestItem(request))}
      </div>
    `;
  }

  renderMyRequestItem(request) {
    const previewUrl = this.getPreviewUrl(request.path);
    const action = this._myRequestActions.get(request.path);
    const isBusy = !!action;

    return html`
      <details class="inbox-item">
        <summary class="inbox-item-header">
          <svg class="inbox-item-chevron" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4"/></svg>
          <span class="inbox-item-path">${request.path}</span>
          <span class="inbox-item-actions">
            <a href="${previewUrl}" target="_blank" rel="noopener" class="action-link">
              <svg class="action-icon" viewBox="0 0 18 18"><path d="M15.5 1h-13A1.5 1.5 0 0 0 1 2.5v13A1.5 1.5 0 0 0 2.5 17h13a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 15.5 1Zm.5 14.5a.5.5 0 0 1-.5.5h-13a.5.5 0 0 1-.5-.5v-13a.5.5 0 0 1 .5-.5h13a.5.5 0 0 1 .5.5v13ZM13 4.5a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 0-.354.854L9.793 6.5 5.146 11.146a.5.5 0 0 0 .708.708L10.5 7.207l1.646 1.647A.5.5 0 0 0 13 8.5v-4Z"/></svg>
              Preview
            </a>
            ${this._notificationsOff ? nothing : html`<sl-button
              class="pw-quiet-secondary pw-action-sm"
              @click=${(e) => { e.stopPropagation(); this.handleMyRequestResend(request); }}
              ?disabled=${isBusy}
            >
              ${action === 'resending' ? 'Resending...' : 'Resend'}
            </sl-button>`}
            <sl-button
              class="pw-fill-negative pw-action-sm"
              @click=${(e) => { e.stopPropagation(); this.handleMyRequestWithdraw(request); }}
              ?disabled=${isBusy}
            >
              ${action === 'withdrawing' ? 'Withdrawing...' : 'Withdraw'}
            </sl-button>
          </span>
        </summary>
        <div class="inbox-item-details">
          <div class="inbox-item-detail-row">
            <span class="detail-label">Status</span>
            <span class="status-badge pending">${this.pendingLabel(request)}</span>
          </div>
          ${this.renderWaitingOn(request)}
          ${request.comment ? html`
            <div class="inbox-item-detail-row">
              <span class="detail-label">Message</span>
              <span class="detail-value">${request.comment}</span>
            </div>
          ` : nothing}
        </div>
      </details>
    `;
  }

  /** Pending status, naming the step when the flow has more than one. */
  pendingLabel(request) {
    const info = request.stepInfo;
    if (!info || info.count <= 1) return 'Pending Approval';
    const title = info.title ? ` — ${info.title}` : '';
    return `Step ${info.current} of ${info.count}${title}`;
  }

  /** Step context on the single-request review page. */
  renderReviewStep() {
    const request = this._reviewRequest;
    const info = request?.stepInfo;
    if (!info || info.count <= 1) return nothing;
    const title = info.title ? ` — ${info.title}` : '';
    let note = 'Approving this step publishes the page.';
    if (!isFinalStep(request)) note = 'Approving advances the request; the page is not published yet.';
    if (request.canApproveNow !== true) note = 'This step is waiting on another reviewer.';
    return html`
      <p class="reviewer-info">
        <strong>Step ${info.current} of ${info.count}${title}</strong> — ${note}
      </p>`;
  }

  // ======== Status page renders ========

  renderUnauthorized() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--warning">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 15a1 1 0 1 1 1-1 1 1 0 0 1-1 1Zm1-4.5a1 1 0 0 1-2 0v-4a1 1 0 0 1 2 0Z" fill="currentColor"/></svg>
        </div>
        <h2 class="status-heading">Not Authorized</h2>
        <p class="status-body">
          You do not have permission to approve or reject this publish request.
          Please contact the listed approvers if you believe this is an error.
        </p>

        <section class="review-card">
          <dl class="detail-list">
            <div class="detail-row">
              <dt>Content</dt>
              <dd><code>${this._path}</code></dd>
            </div>
            <div class="detail-row">
              <dt>Logged in as</dt>
              <dd><code>${this._userEmail}</code></dd>
            </div>
          </dl>
        </section>
      </div>
    `;
  }

  renderNoRequest() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--neutral">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 15a1 1 0 1 1 1-1 1 1 0 0 1-1 1Zm1-4.5a1 1 0 0 1-2 0v-4a1 1 0 0 1 2 0Z" fill="currentColor"/></svg>
        </div>
        <h2 class="status-heading">No Pending Request</h2>
        <p class="status-body">
          There is no pending publish request for this content.
          It may have already been approved, rejected, or was never submitted.
        </p>

        <section class="review-card">
          <dl class="detail-list">
            <div class="detail-row">
              <dt>Content</dt>
              <dd><code>${this._path}</code></dd>
            </div>
          </dl>
        </section>

        <a href="${this.getInboxUrl()}" class="back-link" @click=${(e) => this.backToInbox(e)}>
          <svg class="back-chevron" viewBox="0 0 10 10" aria-hidden="true"><path d="M7 1L3 5l4 4"/></svg>
          Back to Inbox
        </a>
      </div>
    `;
  }

  renderError() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--error">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 15a1 1 0 1 1 1-1 1 1 0 0 1-1 1Zm1-4.5a1 1 0 0 1-2 0v-4a1 1 0 0 1 2 0Z" fill="currentColor"/></svg>
        </div>
        <h2 class="status-heading">Error</h2>
        <p class="status-body">
          ${this._message?.text || 'Unable to load the workflow. Check the organization and site.'}
        </p>
        <sl-button @click=${() => this.init()}>Retry</sl-button>
      </div>
    `;
  }

  renderAdvanced() {
    return html`
      <div class="status-page">
        <h2 class="status-heading status-heading--success">Step approved</h2>
        <p class="status-body">${this._nextStep?.current
          ? `Waiting on step ${this._nextStep.current}.` : 'Waiting on the next reviewers.'}</p>
        <p><code>${this._path}</code></p>
        <a href="${this.getInboxUrl()}" class="back-link" @click=${(event) => this.backToInbox(event)}>
          Back to inbox
        </a>
      </div>
    `;
  }

  renderApproved() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--success">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 17.5L3.5 11.5l1.41-1.41L9.5 14.67l9.59-9.59L20.5 6.5z" fill="currentColor"/></svg>
        </div>
        <h2 class="status-heading status-heading--success">Published!</h2>
        <p class="status-body">The content has been published successfully.</p>

        <section class="review-card">
          <dl class="detail-list">
            <div class="detail-row">
              <dt>Page</dt>
              <dd><code>${this._path}</code></dd>
            </div>
            <div class="detail-row">
              <dt>Live URL</dt>
              <dd>
                <a href="${this.liveUrl}" target="_blank" rel="noopener" class="action-link">
                  <svg class="action-icon" viewBox="0 0 18 18"><path d="M15.5 1h-13A1.5 1.5 0 0 0 1 2.5v13A1.5 1.5 0 0 0 2.5 17h13a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 15.5 1Zm.5 14.5a.5.5 0 0 1-.5.5h-13a.5.5 0 0 1-.5-.5v-13a.5.5 0 0 1 .5-.5h13a.5.5 0 0 1 .5.5v13ZM13 4.5a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 0-.354.854L9.793 6.5 5.146 11.146a.5.5 0 0 0 .708.708L10.5 7.207l1.646 1.647A.5.5 0 0 0 13 8.5v-4Z"/></svg>
                  View Published Content
                </a>
              </dd>
            </div>
          </dl>
        </section>

        <a href="${this.getInboxUrl()}" class="back-link" @click=${(e) => this.backToInbox(e)}>
          <svg class="back-chevron" viewBox="0 0 10 10" aria-hidden="true"><path d="M7 1L3 5l4 4"/></svg>
          Back to Inbox
        </a>
      </div>
    `;
  }

  renderRejected() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--error">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.36 5.64a1 1 0 0 0-1.41 0L12 10.59 7.05 5.64a1 1 0 0 0-1.41 1.41L10.59 12l-4.95 4.95a1 1 0 1 0 1.41 1.41L12 13.41l4.95 4.95a1 1 0 0 0 1.41-1.41L13.41 12l4.95-4.95a1 1 0 0 0 0-1.41Z" fill="currentColor"/></svg>
        </div>
        <h2 class="status-heading status-heading--error">Request Rejected</h2>
        <p class="status-body">${this._notificationsOff
    ? "Email notifications are off for this site, so the author hasn't been told. Let them know directly."
    : 'The author has been notified about the rejection.'}</p>

        <section class="review-card">
          <dl class="detail-list">
            <div class="detail-row">
              <dt>Page</dt>
              <dd><code>${this._path}</code></dd>
            </div>
            <div class="detail-row">
              <dt>Requested by</dt>
              <dd><code>${this._authorEmail}</code></dd>
            </div>
          </dl>
        </section>

        <a href="${this.getInboxUrl()}" class="back-link" @click=${(e) => this.backToInbox(e)}>
          <svg class="back-chevron" viewBox="0 0 10 10" aria-hidden="true"><path d="M7 1L3 5l4 4"/></svg>
          Back to Inbox
        </a>
      </div>
    `;
  }

  // ======== Single-request review render ========

  renderReview() {
    return html`
      <div class="review-container">
        <a href="${this.getInboxUrl()}" class="back-link" @click=${(e) => this.backToInbox(e)}>
          <svg class="back-chevron" viewBox="0 0 10 10" aria-hidden="true"><path d="M7 1L3 5l4 4"/></svg>
          Back to Inbox
        </a>

        <header class="review-header">
          <h2>Publish Request Review</h2>
          <p class="review-subtitle">Review the requested content changes for accuracy and compliance before publishing.</p>
        </header>

        <section class="review-card">
          <h3 class="review-card-title">Request Details</h3>
          <dl class="detail-list">
            <div class="detail-row">
              <dt>Page</dt>
              <dd><code>${this._path}</code></dd>
            </div>
            <div class="detail-row">
              <dt>Requested by</dt>
              <dd><code>${this._authorEmail || 'Unknown'}</code></dd>
            </div>
            ${this._comment ? html`
              <div class="detail-row">
                <dt>Author's note</dt>
                <dd class="detail-comment"><code>${this._comment}</code></dd>
              </div>
            ` : nothing}
            ${this._previewUrl ? html`
              <div class="detail-row">
                <dt>Preview</dt>
                <dd>
                  <a href="${this._previewUrl}" target="_blank" rel="noopener" class="action-link">
                    <svg class="action-icon" viewBox="0 0 18 18"><path d="M15.5 1h-13A1.5 1.5 0 0 0 1 2.5v13A1.5 1.5 0 0 0 2.5 17h13a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 15.5 1Zm.5 14.5a.5.5 0 0 1-.5.5h-13a.5.5 0 0 1-.5-.5v-13a.5.5 0 0 1 .5-.5h13a.5.5 0 0 1 .5.5v13ZM13 4.5a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 0-.354.854L9.793 6.5 5.146 11.146a.5.5 0 0 0 .708.708L10.5 7.207l1.646 1.647A.5.5 0 0 0 13 8.5v-4Z"/></svg>
                    View Preview
                  </a>
                </dd>
              </div>
            ` : nothing}
          </dl>
        </section>

        <section class="review-card">
          <h3 class="review-card-title">Content Changes</h3>
          <p class="review-card-body">Before publishing, please review the requested changes. Have they been SMART?</p>
          <ul class="smart-checklist">
            <li><span aria-hidden="true">S</span> Streamline Site Structure</li>
            <li><span aria-hidden="true">M</span> Metadata for SEO</li>
            <li><span aria-hidden="true">A</span> Accessibility compliant</li>
            <li><span aria-hidden="true">R</span> Redirects requested</li>
            <li><span aria-hidden="true">T</span> Tested all links</li>
          </ul>
          <a href="${this.diffUrl}" target="_blank" rel="noopener" class="action-link">
            <svg class="action-icon" viewBox="0 0 18 18"><path d="M16.5 1h-15A1.5 1.5 0 0 0 0 2.5v13A1.5 1.5 0 0 0 1.5 17h15a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 16.5 1ZM9 16H1.5a.5.5 0 0 1-.5-.5V3h8v13Zm8-.5a.5.5 0 0 1-.5.5H10V3h7v12.5Z"/></svg>
            View Existing Page
          </a>
        </section>

        <section class="review-card review-card--decision">
          <h3 class="review-card-title">Your Decision</h3>

          ${this.renderReviewStep()}

          ${this._needsEmail
            ? html`
                <div class="warning-banner">
                  <svg class="warning-icon" viewBox="0 0 18 18" aria-hidden="true"><path d="M8.5 1.5a1 1 0 0 1 1.64 0l7 10.5A1 1 0 0 1 16.31 13.5H1.69a1 1 0 0 1-.83-1.5ZM9 5a.75.75 0 0 0-.75.75v3.5a.75.75 0 0 0 1.5 0v-3.5A.75.75 0 0 0 9 5Zm0 6a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z" fill="currentColor"/></svg>
                  Unable to determine your email. Please log in to DA first.
                </div>
              `
            : html`
                <p class="reviewer-info">Reviewing as <strong>${this._userEmail}</strong></p>
              `}

          <div class="decision-actions">
            <sl-button
              class="pw-fill-accent"
              @click=${this.handleApprove}
              ?disabled=${this._isProcessing || this._needsEmail
                || this._reviewRequest?.canApproveNow !== true}
            >
              ${this.approveLabel(this._reviewRequest || {}, this._isProcessing)}
            </sl-button>
          </div>

          <details class="reject-section" @toggle=${() => { this._rejectError = null; }}>
            <summary class="reject-toggle">
              <svg class="reject-chevron" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4"/></svg>
              Reject this request
            </summary>
            <div class="reject-form">
              <div class="form-group">
                <label for="reason">Reason for rejection <span class="required">*</span></label>
                <sl-textarea
                  id="reason"
                  rows="3"
                  placeholder="Please explain why this content cannot be published..."
                ></sl-textarea>
              </div>
              ${this._rejectError ? html`<div class="message error">${this._rejectError}</div>` : nothing}
              <sl-button
                class="pw-fill-negative"
                @click=${() => this.handleReject()}
                ?disabled=${this._isProcessing || this._needsEmail}
              >
                ${this._isProcessing ? 'Sending...' : 'Reject Request'}
              </sl-button>
            </div>
          </details>
        </section>
      </div>
    `;
  }

  render() {
    // render nothing but the spinner until init()
    // completes and the site theme (--pw-accent / --pw-accent-hover) is applied.
    // This prevents a brief flash of the default blue theme on the toolbar
    // button and action links before the site override takes effect.
    if (this._state === 'loading') {
      return this.renderLoading();
    }
    return html`
      ${this.renderToolbar()}
      ${new URLSearchParams(window.location.search).get('env') === 'ci' ? html`
        <div class="message message--info" role="status">
          CI workflow configuration. Publishing affects the live site.
        </div>` : nothing}
      ${this.renderMessage()}
      <div class="pw-content">
        ${this.renderContent()}
      </div>
    `;
  }
}

customElements.define('publish-requests-app', PublishRequestsApp);

(async function init() {
  const { context, token } = await DA_SDK;

  const cmp = document.createElement('publish-requests-app');
  cmp.context = context;
  cmp.token = token;

  document.body.append(cmp);
}());
