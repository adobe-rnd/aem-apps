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
  rejectRequest,
  withdrawRequest,
  getApproversForPath,
  getAllPendingRequestsForUser,
  getAllPendingRequestsByRequester,
  resendPublishRequest,
  fetchSiteConfig,
  getLiveHostFromConfig,
  fetchDisplaySettings,
  fetchDaConfigs,
  checkSiteExists,
  checkSiteRegistration,
} from './api.js';
import { DA_FOLDER_REFUSAL, isDaFolderPath } from '../../shared/da-folder.js';
import { isAemApiUrl, SITE_BUSY_WAITING } from '../../shared/hlx6.js';

const INFO_ICON = html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 15a1 1 0 1 1 1-1 1 1 0 0 1-1 1Zm1-4.5a1 1 0 0 1-2 0v-4a1 1 0 0 1 2 0Z" fill="currentColor"/></svg>`;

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
    //               'rejected', 'error', 'unauthorized', 'no-request',
    //               'site-not-found', 'not-set-up'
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
    this._pendingRequests = [];
    this._processingPaths = new Set();
    this._approveAllProcessing = false;
    this._requester = false;
    this._myRequestActions = new Map();
    this._orgSiteValue = '';
    this._setupReason = '';
    this._notificationsOff = false;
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
    const appPath = 'tools/apps/publish-requests-inbox/publish-requests-inbox';
    return `https://da.live/app/${org}/${repo}/${appPath}`;
  }

  get liveUrl() {
    const path = this._path?.replace(/\/index$/, '/') || '';
    return `https://${this._liveHost}${path}`;
  }

  getPreviewUrl(path) {
    const deliveryPath = path?.replace(/\/index$/, '/') || '';
    return `https://main--${this._site}--${this._org}.aem.page${deliveryPath}`;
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
    if (request.requester) params.set('author', request.requester);
    params.set('preview', this.getPreviewUrl(request.path));
    return `${this.appBaseUrl}?${params.toString()}`;
  }

  // Always the production setup app with only org and site: never `ref` or `env`.
  get setupUrl() {
    const app = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup';
    return `${app}?org=${encodeURIComponent(this._org)}&site=${encodeURIComponent(this._site)}`;
  }

  getInboxUrl() {
    const params = this.navigationParams({ org: this._org, site: this._site });
    return `${this.appBaseUrl}?${params.toString()}`;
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
    this._authorEmail = urlParams.get('author') || '';
    this._previewUrl = urlParams.get('preview') || '';
    if (this._path.endsWith('/index')) {
      const canonicalPreview = this.getPreviewUrl(this._path);
      // Correct previews from older Review links, without overriding custom URLs.
      if (this._previewUrl === canonicalPreview.slice(0, -1)) this._previewUrl = canonicalPreview;
    }
    this._comment = urlParams.get('comment') || '';
    this._requester = urlParams.get('requester') || false;

    if (this._org && this._site) {
      this._orgSiteValue = `/${this._org}/${this._site}`;
    }

    if (!this._org || !this._site) {
      this._state = 'idle';
      return;
    }

    // Sample RUM enhancer if the RUM script is loaded
    window.hlx?.rum?.sampleRUM?.enhance?.();

    sampleRUM('publish-requests-app:loaded', { source: window.location.href });

    await this.loadSite();
  }

  /** Returns false when the site still needs onboarding; `_state` then shows that step. */
  async checkOnboarding() {
    const [exists, registration, { siteConfig, orgConfig }] = await Promise.all([
      checkSiteExists(this._org, this._site, this.token),
      checkSiteRegistration(this._org, this._site, this.token),
      fetchDaConfigs(this._org, this._site, this.token),
    ]);
    if (!exists) {
      this._state = 'site-not-found';
      return false;
    }
    // A missing config reads as {}; an unreadable one (null) can't rule out org or site rules.
    const readable = !!siteConfig && !!orgConfig;
    const hasRules = (config) => config?.['publish-workflow-config']?.data?.length > 0;
    if (registration.status === 'unregistered') {
      this._setupReason = "isn't registered for publish requests";
    } else if (readable && !hasRules(siteConfig) && !hasRules(orgConfig)) {
      this._setupReason = 'has no approval rules';
    } else {
      return true;
    }
    this._state = 'not-set-up';
    return false;
  }

  async loadSite() {
    if (!await this.checkOnboarding()) return;
    await this.loadSiteSettings(this._org, this._site);
    if (this._path) {
      await this.initReview();
    } else if (this._requester) {
      await this.initMyRequests();
    } else {
      await this.initInbox();
    }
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
    // Check if this path has a pending publish request in the requests sheet
    let pendingRequest;
    try {
      pendingRequest = await checkPublishRequest(this._org, this._site, this._path, this.token);
    } catch (error) {
      // The worker says the site is busy, or can't read its requests right now.
      this._state = 'error';
      this._message = { type: 'error', text: error.message };
      return;
    }
    if (!pendingRequest) {
      this._state = 'no-request';
      this._message = { type: 'error', text: 'No pending publish request found for this content path.' };
      return;
    }

    // Use requester from sheet if author not in URL params
    if (!this._authorEmail && pendingRequest.requester) {
      this._authorEmail = pendingRequest.requester;
    }

    // Use comment from sheet if not provided via URL params
    if (!this._comment && pendingRequest.comment) {
      this._comment = pendingRequest.comment;
    }

    // Check if the current user is an authorized approver for this content path
    if (this._userEmail) {
      try {
        const approvers = await getApproversForPath(this._org, this._site, this._path, this.token);
        const normalizedUser = this._userEmail.toLowerCase();
        const isApprover = approvers.some((a) => a.toLowerCase() === normalizedUser);
        if (!isApprover) {
          this._state = 'unauthorized';
          this._message = {
            type: 'error',
            text: `You (${this._userEmail}) are not authorized to approve or reject this request. Please contact your administrator.`,
          };
          return;
        }
      } catch (error) {
        console.error('Error checking approvers:', error);
        this._state = 'error';
        this._message = { type: 'error', text: error.message };
        return;
      }
    }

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

    await this.loadSite();
  }

  async handleRecheck() {
    this._message = null;
    this._state = 'loading';
    await this.loadSite();
  }

  // ======== Inline review — opens detail view without page navigation ========

  async handleInlineReview(request) {
    this._path = request.path;
    this._authorEmail = request.requester || request.authorEmail || '';
    this._comment = request.comment || '';
    this._previewUrl = this.getPreviewUrl(request.path);
    this._message = null;
    this._state = 'loading';

    const urlParams = {
      org: this._org,
      site: this._site,
      path: request.path,
      preview: this._previewUrl,
    };
    if (request.requester) urlParams.author = request.requester;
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
      // Publish the content via Helix Admin API (under the user's session)
      const path = this._path;
      const result = await publishContent(this._org, this._site, path, this.token);

      if (result.success) {
        // Record the approval server-side: removes the pending row + emails the author.
        const bookkeep = await approveRequests(this._org, this._site, [path], this.token);
        const versionWarning = await this.versionPublishedPaths([path]);
        this._state = 'approved';
        if (!bookkeep.success) {
          this._message = { type: 'info', text: `Published, but recording the approval failed: ${bookkeep.error}${versionWarning}` };
        } else if (versionWarning) {
          this._message = { type: 'info', text: `Published.${versionWarning}` };
        }
      } else {
        this._message = { type: 'error', text: result.error };
      }
    } finally {
      this._isProcessing = false;
    }
  }

  async handleReject() {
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
    } else {
      this._message = { type: 'error', text: result.error };
    }
  }

  // ======== Inbox action handlers ========

  /**
   * Create DA versions for confirmed published paths, stopping at the first
   * batch the busy site refused.
   * @returns {Promise<string>} Warning text (leading space) or '' when all succeeded.
   */
  async versionPublishedPaths(paths) {
    const versions = [];
    const batchSize = 6;
    for (let i = 0; i < paths.length && !versions.some((v) => v.busy); i += batchSize) {
      const batchPaths = paths.slice(i, i + batchSize);
      // eslint-disable-next-line no-await-in-loop
      const batch = await Promise.all(batchPaths.map((path) => createVersion(
        this._org, this._site, path, this.token,
      )));
      versions.push(...batch);
    }
    if (paths.length === 1 && !versions[0].success) return ` DA version not created (${versions[0].error}).`;
    const busy = paths.filter((path, i) => !versions[i] || versions[i].busy);
    const failed = paths.filter((path, i) => !busy.includes(path) && !versions[i].success);
    const failedText = failed.length ? ` DA version not created for: ${failed.join(', ')}.` : '';
    const busyText = busy.length ? ` The site was busy, so no DA version was created for: ${busy.join(', ')}.` : '';
    return `${failedText}${busyText}`;
  }

  async handleInboxApprove(request) {
    if (this._processingPaths.has(request.path)) return; // guard against re-entry
    this._processingPaths = new Set([...this._processingPaths, request.path]);
    this.requestUpdate();

    const result = await publishContent(this._org, this._site, request.path, this.token);

    if (result.success) {
      this._pendingRequests = this._pendingRequests.filter((r) => r.path !== request.path);
      // Record approval server-side (sheet removal + author email).
      const bookkeep = await approveRequests(this._org, this._site, [request.path], this.token);
      const versionWarning = await this.versionPublishedPaths([request.path]);
      this._message = bookkeep.success
        ? { type: versionWarning ? 'info' : 'success', text: `Published: ${request.path}${versionWarning}` }
        : { type: 'info', text: `Published: ${request.path}. Recording approval failed: ${bookkeep.error}${versionWarning}` };
    } else {
      this._message = { type: 'error', text: `Failed to publish ${request.path}: ${result.error}` };
    }

    const updated = new Set(this._processingPaths);
    updated.delete(request.path);
    this._processingPaths = updated;
  }

  /**
   * What the worker didn't record of the published `paths` (its answer is
   * `bookkeep`), as text with a leading space, or '' when it recorded them all:
   * a failed call, requests no longer pending, requests the caller may not
   * approve, and any the answer leaves out.
   */
  notRecordedText(paths, bookkeep) {
    if (!paths.length) return '';
    if (!bookkeep.success) {
      return ` Published, but the approval wasn't recorded for: ${paths.join(', ')} (${bookkeep.error}). Refresh to check them.`;
    }
    const notFound = paths.filter((path) => bookkeep.notFound?.includes(path));
    const unauthorized = paths.filter((path) => bookkeep.unauthorized?.includes(path));
    const other = paths.filter((path) => !notFound.includes(path) && !unauthorized.includes(path));
    return [
      notFound.length && ` Published, but no longer pending, so not recorded: ${notFound.join(', ')}.`,
      unauthorized.length && ` Published, but not recorded: you can't approve ${unauthorized.join(', ')}.`,
      other.length && ` Published, but the approval wasn't recorded for: ${other.join(', ')}. Refresh to check them.`,
    ].filter(Boolean).join('');
  }

  async handleApproveAll() {
    if (this._pendingRequests.length === 0) return;

    this._approveAllProcessing = true;
    this._message = null;

    // A .da folder holds site config and request data: such requests are never published.
    const refusedPaths = this._pendingRequests.map((r) => r.path).filter(isDaFolderPath);
    const refused = refusedPaths.length ? `Not published: ${refusedPaths.join(', ')}. ${DA_FOLDER_REFUSAL}` : '';
    const report = (message) => {
      this._message = refused ? { type: 'error', text: `${message.text} ${refused}` } : message;
    };
    const allPaths = this._pendingRequests.map((r) => r.path)
      .filter((path) => !isDaFolderPath(path));
    if (!allPaths.length) {
      this._approveAllProcessing = false;
      this._message = { type: 'error', text: refused };
      return;
    }
    const totalCount = allPaths.length;

    // Use bulk publish API for all paths in a single request
    // https://www.aem.live/docs/admin.html#tag/publish/operation/bulkPublish
    this._message = { type: 'info', text: `Starting bulk publish of ${totalCount} pages...` };
    this.requestUpdate();

    const bulkResult = await bulkPublishContent(this._org, this._site, allPaths, this.token);

    if (!bulkResult.success) {
      this._approveAllProcessing = false;
      report({ type: 'error', text: `Bulk publish failed: ${bulkResult.error}` });
      return;
    }

    const jobSelfUrl = bulkResult.links?.self;
    if (!jobSelfUrl) {
      this._approveAllProcessing = false;
      report({ type: 'error', text: 'Bulk publication could not be confirmed. No job link was returned. Check the live pages before retrying.' });
      return;
    }

    this._message = { type: 'info', text: 'Bulk publish job started. Waiting for completion...' };
    this.requestUpdate();

    const jobResult = await pollJobStatus(jobSelfUrl, { onWait: () => this.showSiteBusyWait() });
    // A failed Helix 6 watch (the job was cancelled or expired, the time ran out, or
    // its status read was refused) still says which pages went live by its last read:
    // they are recorded below, as in the v2 inbox. A failed legacy watch records
    // nothing, as before.
    if (!jobResult.success && !jobResult.partial) {
      this._approveAllProcessing = false;
      report({
        type: 'error',
        text: `Bulk publish job did not complete in time. Some pages may still be publishing. ${jobResult.error || ''}`,
      });
      return;
    }

    // 200 = published, 304 = already up-to-date.
    const confirmed = new Set((jobResult.job?.data?.resources || [])
      .filter((r) => r.status === 200 || r.status === 304)
      .map((r) => r.path));
    const succeededPaths = allPaths.filter((path) => confirmed.has(path));
    const unconfirmedPaths = allPaths.filter((path) => !confirmed.has(path));
    // Record approval only for the published paths (sheet removal + author email).
    const bookkeep = succeededPaths.length
      ? await approveRequests(this._org, this._site, succeededPaths, this.token)
      : { success: true };
    const versionWarning = await this.versionPublishedPaths(succeededPaths);
    // Why a failed Helix 6 watch left pages unconfirmed, in the v2 inbox's words.
    const watch = jobResult.partial
      ? ` ${jobResult.error.replace(/([^.!?])$/, '$1.')} Check the live pages before retrying.` : '';

    // On Helix 6 (a job on api.aem.live) only the requests the worker recorded
    // leave the list; the others were published but not updated, and say why.
    if (isAemApiUrl(jobSelfUrl)) {
      const recorded = new Set(bookkeep.success ? bookkeep.approved || [] : []);
      this._pendingRequests = this._pendingRequests.filter((r) => !recorded.has(r.path));
      this._approveAllProcessing = false;
      const unrecorded = succeededPaths.filter((path) => !recorded.has(path));
      const notRecorded = this.notRecordedText(unrecorded, bookkeep);
      if (!unconfirmedPaths.length && !notRecorded) {
        report({ type: versionWarning ? 'info' : 'success', text: `All ${totalCount} requests published successfully!${versionWarning}` });
        return;
      }
      const published = unconfirmedPaths.length
        ? `Published ${succeededPaths.length} of ${totalCount}. Publication not confirmed for: ${unconfirmedPaths.join(', ')}.${watch}`
        : `All ${totalCount} requests published.`;
      report({ type: 'error', text: `${published}${notRecorded}${versionWarning}` });
      return;
    }

    this._pendingRequests = this._pendingRequests.filter((r) => !confirmed.has(r.path));
    this._approveAllProcessing = false;

    if (unconfirmedPaths.length) {
      report({
        type: 'error',
        text: `Published ${succeededPaths.length} of ${totalCount}. Publication not confirmed for: ${unconfirmedPaths.join(', ')}.${watch}${bookkeep.success ? '' : ` Author notification failed: ${bookkeep.error}`}${versionWarning}`,
      });
      return;
    }

    const bulkNotifyError = bookkeep.success ? null : bookkeep.error;

    report(bulkNotifyError
      ? { type: 'info', text: `All ${totalCount} requests published. Author notification failed: ${bulkNotifyError}${versionWarning}` }
      : {
        type: versionWarning ? 'info' : 'success',
        text: `All ${totalCount} requests published successfully!${versionWarning}`,
      });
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
      this._message = { type: 'success', text: `Publish request re-sent for ${request.path}` };
    } else {
      this._message = { type: 'error', text: `Failed to resend: ${result.error}` };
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
      this._message = { type: 'success', text: `Withdrawn: ${request.path}` };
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
      case 'site-not-found':
        return this.renderSiteNotFound();
      case 'not-set-up':
        return this.renderNotSetUp();
      case 'inbox':
        return this.renderInbox();
      case 'my-requests':
        return this.renderMyRequests();
      case 'approved':
        return this.renderApproved();
      case 'rejected':
        return this.renderRejected();
      case 'review':
        return this.renderReview();
      default:
        return nothing;
    }
  }

  // ======== Onboarding renders ========

  renderSiteNotFound() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--error">${INFO_ICON}</div>
        <h2 class="status-heading">Site Not Found</h2>
        <p class="status-body">
          <strong>${this._org}/${this._site}</strong> doesn't exist.
          Check the organization and site names and try again.
        </p>
      </div>
    `;
  }

  renderNotSetUp() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--neutral">${INFO_ICON}</div>
        <h2 class="status-heading">Not Set Up Yet</h2>
        <p class="status-body">
          <strong>${this._org}/${this._site}</strong> ${this._setupReason}.
          A config admin for the site can finish setup.
        </p>
        <div class="decision-actions">
          <a class="setup-link" href=${this.setupUrl} target="_blank" rel="noopener">Open setup</a>
          <sl-button class="pw-quiet-secondary" @click=${this.handleRecheck}>Check Again</sl-button>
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
          ?disabled=${this._approveAllProcessing}
        >
          ${this._approveAllProcessing
            ? 'Publishing all...'
            : `Approve & Publish All (${this._pendingRequests.length})`}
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
              ?disabled=${isProcessing || this._approveAllProcessing}
            >
              ${isProcessing ? 'Publishing...' : 'Approve & Publish'}
            </sl-button>
          </span>
        </summary>
        <div class="inbox-item-details">
          <div class="inbox-item-detail-row">
            <span class="detail-label">Requested by</span>
            <span class="detail-value">${requester}</span>
          </div>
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
            <span class="status-badge pending">Pending Approval</span>
          </div>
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
          This page requires URL parameters to identify the content to review.
          Please access this page via the link in your approval email.
        </p>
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
              ?disabled=${this._isProcessing || this._needsEmail}
            >
              ${this._isProcessing ? 'Publishing...' : 'Approve & Publish'}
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
