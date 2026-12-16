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
import { DA_FOLDER_REFUSAL, isDaFolderPath } from '../../shared/da-folder.js';
import notificationsDisabled from '../../shared/notifications.js';
import { SITE_BUSY_WAITING } from '../../shared/hlx6.js';

const WORKERS = {
  prod: 'https://publish-requests.aem-poc-lab.workers.dev',
  ci: 'https://publish-requests-ci.aem-poc-lab.workers.dev',
  local: 'http://localhost:8787',
};
const INBOX = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2';
const SETUP = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup';
const SETUP_HINT = 'A config admin for the site can finish setup.';
// Multi-step approvals are served by the worker's v2 API only.
const API = '/api/v2';

export function workerOrigin(location) {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const env = new URLSearchParams(location.search).get('env') || (local ? 'local' : 'prod');
  if (!Object.hasOwn(WORKERS, env) || (env === 'local' && !local)) throw new Error('Unknown workflow environment.');
  return WORKERS[env];
}

export function normalizeContext(context = {}) {
  const {
    org, path, ref = 'main', view,
  } = context;
  const site = context.site || context.repo;
  if (typeof ref !== 'string' || !ref || /[^a-z0-9-]/i.test(ref)) return null;
  if (![org, site].every((part) => typeof part === 'string' && /^[a-z0-9][a-z0-9.-]*$/i.test(part))) return null;
  if (typeof path !== 'string' || !path.startsWith('/') || /[?#\\]/.test(path)) return null;
  let decoded;
  try { decoded = decodeURIComponent(path); } catch { return null; }
  if (decoded.split('/').some((part) => part === '.' || part === '..')) return null;
  // Files opened in /media (PDFs, images) have no editor document to save or compare.
  const file = /\.[^/]+$/.test(path) && !path.endsWith('.html');
  if (file && view !== 'media') return null;
  return {
    org, site, path: path.replace(/\.html$/, ''), ref, ...(file ? { file } : {}),
  };
}

const forPage = (rows, path) => rows.filter((row) => row.path === path && row.status === 'pending');
export const sameRequest = (a, b) => !!a && !!b && ['path', 'requester', 'created', 'comment', 'step'].every((key) => (a[key] || '') === (b[key] || ''));

/** Parses the request row's `step` log: `email:step:ISO-date, ...`. */
export function parseStepLog(value) {
  if (!value) return [];
  return String(value).split(',').map((part) => part.trim()).filter(Boolean)
    .reduce((acc, entry) => {
      const parts = entry.split(':');
      const email = (parts[0] || '').trim();
      const step = Number.parseInt((parts[1] || '').trim(), 10);
      if (!email || !Number.isInteger(step) || step < 1) return acc;
      // ISO dates contain colons, so rejoin the remainder.
      acc.push({ email, step, date: parts.slice(2).join(':').trim() });
      return acc;
    }, []);
}

/**
 * Merges the worker's step definitions with a request's approval log into the
 * render model. `state` is approved | skipped | current | upcoming; a step with
 * no approvers is skipped, and `complete` means every step is done. A pending
 * request's position comes from the worker's `stepInfo`; it is only derived
 * here when there is none (before submission).
 */
export function buildStepModel(definitions = [], logValue = '', stepInfo = null) {
  const log = parseStepLog(logValue);
  const steps = definitions.map((definition, position) => {
    const index = definition.index || position + 1;
    const record = log.find((entry) => entry.step === index);
    return {
      index,
      title: definition.title || `Step ${index}`,
      description: definition.description || '',
      approvers: definition.approvers || [],
      cc: definition.cc || [],
      approvedBy: record?.email || null,
      approvedAt: record?.date || null,
      state: 'upcoming',
    };
  });

  let current = Number.isInteger(stepInfo?.current) && stepInfo.current > 0 ? stepInfo.current : 0;
  if (!current) {
    // Highest approved step + 1, skipping approver-less and already-logged steps.
    current = log.reduce((max, entry) => Math.max(max, entry.step), 0) + 1;
    while (current <= steps.length) {
      const step = steps[current - 1];
      if (step.approvers.length > 0 && !step.approvedBy) break;
      current += 1;
    }
  }

  steps.forEach((step) => {
    if (step.approvedBy) step.state = 'approved';
    else if (step.approvers.length === 0) step.state = 'skipped';
    else if (step.index === current) step.state = 'current';
  });

  const staffed = steps.filter((step) => step.approvers.length > 0);
  return {
    steps,
    current,
    count: steps.length,
    complete: current > steps.length,
    // The last step that can actually be approved; later empty steps are skipped.
    lastStaffed: staffed.length ? staffed[staffed.length - 1].index : 0,
    // A lone unlabelled step is an ordinary single approval: no stepper needed.
    bare: steps.length <= 1 && !definitions[0]?.title,
  };
}

export function deriveView(context, data) {
  const blocked = {
    view: 'blocked', canApprove: false, canWithdraw: false, steps: [], current: 1, count: 0,
  };
  if (!context) return { ...blocked, message: 'Open a page in the editor to manage its publish request.' };
  if (!data) return { view: 'loading' };
  const own = forPage(data.own, context.path);
  const approvable = forPage(data.approvable, context.path);
  // Everything pending for this page, whatever the caller's role.
  const onPage = forPage(data.page || [], context.path);
  if (own.length > 1 || approvable.length > 1 || onPage.length > 1
    || (own[0] && approvable[0] && !sameRequest(own[0], approvable[0]))) {
    return { ...blocked, message: 'Multiple pending records were returned for this page. Contact your site administrator before taking action.' };
  }
  const request = approvable[0] || own[0] || onPage[0];
  if (!request && !data.approvers.length) return { ...blocked, message: 'No approver is configured for this page. Contact your site administrator.' };
  let view = 'request';
  if (approvable.length) view = 'approver';
  else if (own.length) view = 'requester';
  else if (onPage.length) view = 'observer';
  const canApprove = !!approvable.length && request.canApproveNow === true
    && typeof request.isFinal === 'boolean'
    && Number.isInteger(request.stepInfo?.current) && request.stepInfo.current > 0;
  return {
    ...(view === 'observer'
      ? {
        steps: [], current: null, count: 0, bare: true,
      }
      : buildStepModel(data.steps, request?.step, request?.stepInfo)),
    view,
    request,
    canApprove,
    canWithdraw: !!own.length,
  };
}

/**
 * The setup app link: always the production app with only `org` and `site`, never `ref` or `env`.
 */
export function setupUrl({ org, site }) {
  return `${SETUP}?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`;
}

const deliveredPath = (path) => path.replace(/\.html$/, '').replace(/\/index$/, '/');

/**
 * The page as its preview and live links should show it. api.aem.live previews and publishes a
 * Helix 6 page (`backend` 'hlx6') without a ref, that is on main, so its links use main too.
 * Elsewhere the context's content ref, as before.
 */
export function deliveryContext(context, backend) {
  return backend === 'hlx6' && context?.ref !== 'main' ? { ...context, ref: 'main' } : context;
}

export function pageLinks(context, env, moduleUrl = import.meta.url) {
  const {
    org, site, path, ref: contentRef = 'main',
  } = context;
  const delivered = deliveredPath(path);
  const query = new URLSearchParams({ org, site });
  if (env === 'ci') query.set('env', env);
  const codeHost = new URL(moduleUrl).hostname;
  const ref = codeHost.match(/^([a-z0-9-]+)--aem-apps--adobe-rnd\.aem\.(?:page|live)$/)?.[1];
  if (ref && ref !== 'main') query.set('ref', ref);
  return {
    preview: `https://${contentRef}--${site}--${org}.aem.page${delivered}`,
    live: `https://${contentRef}--${site}--${org}.aem.live${delivered}`,
    inbox: `${INBOX}?${query}`,
    myRequests: `${INBOX}?${query}&requester=true`,
    setup: setupUrl(context),
  };
}

export function createWorkspaceActions({ actions = {} } = {}) {
  const available = (action) => typeof actions[action] === 'function';
  const requireAction = (action) => {
    if (!available(action)) throw new Error('The editor could not complete this action.');
  };
  return {
    canCompare: available('openComparison'),
    async review(view) {
      requireAction('openComparison');
      actions.openComparison({
        candidate: view === 'approver' ? 'preview' : 'document', baseline: 'live',
      });
    },
    async save() {
      requireAction('saveDocument');
      const result = await actions.saveDocument();
      if (result?.ok !== true) throw new Error(`Workspace action could not complete (${result?.error || 'unavailable'}).`);
      return result;
    },
    async close() {
      if (available('closeComparison')) actions.closeComparison();
    },
  };
}

function failure(message, details = {}) {
  return Object.assign(new Error(message), details);
}

// Neither the worker nor the page's admin ping could say where the site is.
const BACKEND_UNKNOWN = "Can't tell where this site's content is right now, so nothing was previewed or published. Refresh and try again in a moment.";

const siteKey = ({ org, site }) => `${org}/${site}`;

const RECIPIENT_DOMAINS = 'recipient-domain-not-allowed';
const DOMAIN_HINT = 'A config admin can allow them under Registration in the Request Publish setup app.';

// v2 create/resend refuse off-list approver or CC domains with this 403 (worker#41).
// A worker without the code is recognised by its message. Never a setup or registration problem.
function isRecipientDomainError(status, result) {
  if (status !== 403) return false;
  return result?.code === RECIPIENT_DOMAINS || /email domains are not allowed/i.test(result?.error || '');
}

function recipientDomainMessage(domains) {
  const list = Array.isArray(domains) ? domains.filter((d) => typeof d === 'string' && d) : [];
  return list.length
    ? `These approver or CC email domains aren't allowed for this site: ${list.join(', ')}. ${DOMAIN_HINT}`
    : `Some approver or CC email domains aren't allowed for this site. ${DOMAIN_HINT}`;
}

/**
 * The warning for `emailErrors` on a successful change: the existing delivery warning, plus the
 * worker's note naming refused recipient domains when it sends one.
 */
export function emailWarning(emailErrors) {
  if (!Array.isArray(emailErrors) || !emailErrors.length) return '';
  const domains = emailErrors.filter((entry) => typeof entry === 'string' && /domains are not allowed/i.test(entry));
  return ['Email notification delivery failed for one or more recipients.', ...new Set(domains)].join(' ');
}

// The worker's 403 for an unregistered site carries code 'site-not-registered'
// (publish-requests-worker#41). Workers without it send no code, so a code-less
// 403 still falls back to the message; any other code is a different denial.
function isUnregistered(error) {
  if (error.status !== 403) return false;
  if (error.code) return error.code === 'site-not-registered';
  return /not registered/i.test(error.message);
}

function settingsFrom(config) {
  const rows = config?.['publish-workflow-settings']?.data || [];
  const value = (key) => {
    const row = rows.find((item) => (item.key || item.Key) === key);
    return String(row?.value ?? row?.Value ?? '');
  };
  // Optional checklist shown before a request, e.g. request.guidance.item.1 (+ .marker).
  const items = rows
    .map((row) => /^request\.guidance\.item\.(\d+)$/.exec(row.key || row.Key || '')?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b)
    .map((index) => ({
      marker: value(`request.guidance.item.${index}.marker`).trim(),
      text: value(`request.guidance.item.${index}`).trim(),
    }))
    .filter((item) => item.text);
  const guidance = {
    title: value('request.guidance.title').trim(),
    text: value('request.guidance.text').trim(),
    items,
  };
  return {
    commentsRequired: value('request.comments.required').toLowerCase() === 'true',
    commentsMinLength: Math.max(1, parseInt(value('request.comments.length'), 10) || 1),
    supportContact: value('request.support.contact'),
    accentColor: value('theme.accent-color'),
    accentColorHover: value('theme.accent-color-hover'),
    notificationsDisabled: notificationsDisabled(config),
    guidance: guidance.title || guidance.text || items.length ? guidance : null,
  };
}

/**
 * The v2 workflow client. `preview` and `publish` get the page with the
 * `backend` to write on ('hlx6' or 'legacy'), which `resolveBackend(page,
 * workerBackend)` picks from the `backend` of the worker's latest answer for
 * the site (the entry passes writeBackend: then the admin ping, then legacy).
 * Without a resolver only a backend the worker named counts. When none can be
 * picked, nothing is previewed, published or submitted.
 */
export function createClient({
  base, request, preview, publish, beforePreview,
  resolveBackend = async (page, workerBackend) => workerBackend,
}) {
  // The `backend` of the worker's latest answer for each site (worker#42).
  const named = new Map();

  async function json(route, context, body, extra = {}) {
    const { org, site } = context;
    const url = new URL(route, base);
    let opts;
    if (body) {
      opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ org, site, ...body }) };
    } else {
      url.search = new URLSearchParams({ org, site, ...extra }).toString();
    }
    let resp;
    try { resp = await request(url.href, opts); } catch {
      throw failure('The workflow service could not be reached. Refresh to check the request before trying again.');
    }
    let result;
    try { result = await resp.json(); } catch {
      throw failure(`The workflow service returned an unreadable response (${resp.status}).`, { status: resp.status });
    }
    if (!resp.ok) {
      if (isRecipientDomainError(resp.status, result)) {
        throw failure(recipientDomainMessage(result.domains), {
          status: 403, code: RECIPIENT_DOMAINS,
        });
      }
      if (result.code === 'registration-unavailable') {
        // An outage reading the registration (503), not an unregistered site.
        throw failure("Can't check this site's registration right now. Try again in a moment.", {
          status: resp.status, code: result.code,
        });
      }
      throw failure(result.error || `The workflow service returned ${resp.status}.`, {
        status: resp.status,
        ...(typeof result.code === 'string' && { code: result.code }),
      });
    }
    if (typeof result?.backend === 'string') named.set(siteKey(context), result.backend);
    return result;
  }

  // Where to preview or publish, before anything is written: unknown stops here.
  async function backendFor(context) {
    let backend = null;
    try {
      backend = await resolveBackend(context, named.get(siteKey(context)));
    } catch { /* no answer is no backend */ }
    if (backend !== 'hlx6' && backend !== 'legacy') throw failure(BACKEND_UNKNOWN, { backendUnknown: true });
    return backend;
  }

  const invalidList = () => failure('The workflow service returned an invalid request list.');

  async function list(context, extra = {}) {
    const result = await json(`${API}/requests`, context, null, extra);
    if (!Array.isArray(result.requests)) throw invalidList();
    return result.requests;
  }

  // Whether the worker answered 404 for the one-call load: a worker without
  // GET /api/v2/panel, which gets the separate loads from then on.
  let separateLoads = false;

  // The page load as [config answer, approvers answer, own, approvable, page]:
  // one call to GET /api/v2/panel (worker#42), whose answer is the five below
  // put together, for 3 api.aem.live calls on Helix 6 instead of 13; on its
  // 404, the five separate loads.
  async function loadPage(context) {
    if (!separateLoads) {
      try {
        const result = await json(`${API}/panel`, context, null, { path: context.path });
        const { requester, approver, page } = result.requests || {};
        if (![requester, approver, page].every(Array.isArray)) throw invalidList();
        const {
          config, approvers, cc, workflow, steps,
        } = result;
        return [{ config }, {
          approvers, cc, workflow, steps,
        }, requester, approver, page];
      } catch (error) {
        if (error.status !== 404) throw error;
        separateLoads = true;
      }
    }
    return Promise.all([
      json(`${API}/config`, context),
      json(`${API}/approvers`, context, null, { path: context.path }),
      list(context, { role: 'requester', path: context.path }),
      list(context, { role: 'approver', path: context.path }),
      list(context, { role: 'page', path: context.path }),
    ]);
  }

  async function revalidate(context, expected, role) {
    const rows = forPage(await list(context, { role, path: context.path }), context.path);
    if (rows.length !== 1 || !sameRequest(rows[0], expected)) {
      throw failure('This request changed or is no longer pending. Refresh before taking action.', { stale: true });
    }
    return rows[0];
  }

  // A preview or publish that gave up on a busy site (`rateLimited`) never ran.
  async function contentAction(action, context, label, onPhase) {
    const phase = label === 'Publish' ? 'Publishing page…' : 'Updating preview…';
    onPhase(phase);
    let resp;
    try {
      resp = await action(context, { onWait: (ms) => onPhase(ms ? SITE_BUSY_WAITING : phase) });
    } catch (error) {
      if (error.rateLimited) throw failure(error.message);
      throw failure(`${label} could not be confirmed. Check the live page before taking another action.`, { publishUnknown: label === 'Publish' });
    }
    if (!resp?.ok) {
      const unknown = label === 'Publish' && (!resp || resp.status >= 500 || resp.status === 408);
      const message = unknown ? 'Publish could not be confirmed. Check the live page before taking another action.'
        : `${label} failed (${resp?.status || 'unavailable'}). The request was not completed.`;
      throw failure(message, { publishUnknown: unknown });
    }
  }

  async function reconcilePublished(context) {
    const rows = await list(context, { role: 'page', path: context.path });
    if (!forPage(rows, context.path).length) {
      return { approved: [context.path], completed: [context.path], alreadyCompleted: true };
    }
    throw failure('The page was published, but this request was advanced or changed. Refresh and review its current status.', { clearReceipt: true });
  }

  async function record(context, step, final) {
    let result;
    try {
      result = await json(`${API}/requests/approve`, context, {
        paths: [context.path], step, ...(final ? { final: true } : {}),
      });
    } catch (error) {
      if (error.status === 409) {
        await list(context, { role: 'approver', path: context.path }).catch(() => {});
        throw failure('Approval conflict. The request changed; refresh and review its current status.', { status: 409, clearReceipt: final });
      }
      throw error;
    }
    if (final && !result.unauthorized?.includes(context.path)
      && (result.stale?.includes(context.path) || result.notFound?.includes(context.path))) {
      return reconcilePublished(context);
    }
    if (result.stale?.includes(context.path)) {
      throw failure('This request was advanced by someone else. Refresh before taking action.');
    }
    if (!result.approved?.includes(context.path) || result.unauthorized?.includes(context.path)
      || result.notFound?.includes(context.path)) {
      throw failure(final
        ? 'The page was published, but approval was not recorded. Refresh to check access and request status.'
        : 'Approval was not recorded. Refresh to check access and request status.');
    }
    if (final ? !result.completed?.includes(context.path)
      : !result.advanced?.includes(context.path)) {
      throw failure(final
        ? 'Published, but workflow was not completed. Refresh to check the request.'
        : 'Approval did not advance the workflow. Refresh; if it completed, publish the page manually.');
    }
    return result;
  }

  return {
    async load(context) {
      const loaded = await loadPage(context).catch((error) => {
        if (!isUnregistered(error)) throw error;
        throw failure(`This site isn't registered for publish requests yet. ${SETUP_HINT}`, {
          status: 403, code: 'site-not-registered', setup: true,
        });
      });
      const [configResult, people, own, approvable, page] = loaded;
      if (!configResult.config) {
        throw failure(`The publish workflow is not configured for this site. ${SETUP_HINT}`, { setup: true });
      }
      if (!Array.isArray(people.approvers) || !Array.isArray(people.cc)) {
        throw failure('The workflow service returned invalid reviewers.');
      }
      // An older worker returns no step definitions; treat that as a single step.
      const steps = Array.isArray(people.steps) && people.steps.length
        ? people.steps
        : [{
          index: 1, title: '', description: '', approvers: people.approvers, cc: people.cc,
        }];
      return {
        own,
        approvable,
        page,
        approvers: people.approvers,
        cc: people.cc,
        steps,
        settings: settingsFrom(configResult.config),
        // What the worker named for the site, if anything (`hlx6`, `legacy`, `unknown`).
        backend: named.get(siteKey(context)) ?? null,
      };
    },
    // The `backend` of a cached load (createPanelLoader), kept as if the worker had just
    // named it, so a submission previews where that answer said.
    useBackend(context, backend) {
      if (typeof backend === 'string') named.set(siteKey(context), backend);
    },
    async submit(context, comment, onPhase = () => {}) {
      // A .da folder holds site config and request data: never previewed or requested.
      if (isDaFolderPath(context.path)) throw failure(DA_FOLDER_REFUSAL);
      if (!context.file) {
        if (typeof beforePreview !== 'function') throw failure('The editor could not confirm current edits were saved.');
        onPhase('Saving current edits…');
        const saved = await beforePreview(context);
        if (saved?.ok !== true) throw failure('The editor could not confirm current edits were saved.');
      }
      const backend = await backendFor(context);
      await contentAction(preview, { ...context, backend }, 'Preview', onPhase);
      onPhase('Sending request…');
      return json(`${API}/requests`, context, { path: context.path, comment });
    },
    async resend(context, expected) {
      await revalidate(context, expected, 'requester');
      return json(`${API}/requests`, context, { path: context.path, comment: expected.comment || '', resend: true });
    },
    async withdraw(context, expected) {
      await revalidate(context, expected, 'requester');
      const result = await json(`${API}/requests/withdraw`, context, { path: context.path });
      if (result.success !== true) throw failure('This request is no longer pending. Refresh to check its status.');
      return result;
    },
    async reject(context, expected, reason) {
      if (!reason.trim()) throw failure('Enter a reason for rejection.');
      await revalidate(context, expected, 'approver');
      const result = await json(`${API}/requests/reject`, context, { path: context.path, reason: reason.trim() });
      if (result.success !== true) throw failure('This request is no longer pending. Refresh to check its status.');
      return result;
    },
    async approve(context, expected, { step, final } = {}, onPhase = () => {}) {
      // The worker refuses it at any step, and a final step would publish it.
      if (isDaFolderPath(context.path)) throw failure(DA_FOLDER_REFUSAL);
      const fresh = await revalidate(context, expected, 'approver');
      if (fresh.canApproveNow !== true || typeof fresh.isFinal !== 'boolean'
        || fresh.isFinal !== final || fresh.stepInfo?.current !== step) {
        throw failure('This request changed. Refresh and review its current step before approving.');
      }
      if (final) {
        // The re-read above named the backend to publish on.
        const backend = await backendFor(context);
        await contentAction(publish, { ...context, backend }, 'Publish', onPhase);
      }
      onPhase('Updating request…');
      try { return await record(context, step, fresh.isFinal); } catch (error) {
        const message = final && error.clearReceipt
          ? `The page is live. ${error.message}` : error.message;
        throw failure(message, {
          status: error.status, published: !!final, clearReceipt: error.clearReceipt,
        });
      }
    },
    async complete(context, expected, { step } = {}) {
      try {
        await revalidate(context, expected, 'approver');
        return await record(context, step, true);
      } catch (error) {
        if (error.stale) return reconcilePublished(context);
        throw failure(error.message, {
          status: error.status, published: true, clearReceipt: error.clearReceipt,
        });
      }
    },
  };
}

/**
 * How long a page load counts as fresh: a return to the tab within it doesn't re-read the
 * page, and a remount within it is served from the tab's cache (createPanelLoader).
 */
export const PANEL_FRESH_MS = 60000;

/** Whether a load made at `loadedAt` (ms) is still fresh. A clock that went back isn't. */
export function isFresh(loadedAt, now = Date.now()) {
  const age = now - loadedAt;
  return Number.isFinite(age) && age >= 0 && age < PANEL_FRESH_MS;
}

/** The page data once its pending request is gone (withdrawn or rejected), from every queue. */
export function withoutRequest(data, path) {
  const gone = (row) => row?.path === path && row.status === 'pending';
  const keep = (rows) => (Array.isArray(rows) ? rows.filter((row) => !gone(row)) : rows);
  return {
    ...data, own: keep(data.own), approvable: keep(data.approvable), page: keep(data.page),
  };
}

/**
 * The page data after a clean withdraw, resend or reject, shown at once while the panel
 * re-reads the page: a withdraw or reject removed the page's pending row, a resend changed
 * nothing. `null` when the view waits for that re-read: any other action, an unconfirmed
 * result, or `emailErrors`, since an email can fail after the row was written or deleted.
 */
export function settledLocally(action, data, path, result) {
  if (!data || result?.success !== true) return null;
  const { emailErrors } = result;
  const emailed = emailErrors === undefined || (Array.isArray(emailErrors) && !emailErrors.length);
  if (!emailed) return null;
  if (action === 'resend') return data;
  if (action === 'withdraw' || action === 'reject') return withoutRequest(data, path);
  return null;
}

/** The tab's sessionStorage, or null where it can't be used. */
export function tabStorage(win = typeof window === 'undefined' ? {} : window) {
  try { return win.sessionStorage || null; } catch { return null; }
}

const CACHE_PREFIX = 'request-for-publish-v2:panel:';
const DATA_LISTS = ['own', 'approvable', 'page', 'approvers', 'cc', 'steps'];

async function sha256Hex(subtle, text) {
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Loads a page through `client.load` with fewer worker calls:
 * - a load of the page already running is joined, unless an action started since
 *   (`invalidate`), so a read from before an action is never reused;
 * - with `storage` (the tab's sessionStorage), `crypto.subtle` and the token, an answer is
 *   kept for PANEL_FRESH_MS under the page and a SHA-256 of the token (never the token), so a
 *   remount, or the panel and Prepare dialog in one tab, read the page once. `force` skips
 *   the cached answer (the Refresh button, the re-read after an action).
 * - `invalidate(page)`, at the start and end of every action, and a failed read forget the
 *   page; a read that started before that, in any panel of the tab, isn't cached.
 * Without storage or crypto.subtle it only joins loads. `load` answers `{ data, at }`, `at`
 * being when that answer's read started.
 */
export function createPanelLoader({
  client, token, storage, subtle, now = () => Date.now(),
} = {}) {
  const running = new Map();
  let generation = 0;
  let hashing;
  const pageId = ({ org, site, path }) => `${org}/${site}${path}`;
  const keyFor = async (page) => {
    if (!storage || !token || typeof subtle?.digest !== 'function') return null;
    hashing ??= sha256Hex(subtle, token).catch(() => null);
    const hash = await hashing;
    return hash && `${CACHE_PREFIX}${hash}:${pageId(page)}`;
  };
  const stored = (key) => {
    if (!key) return null;
    try { return JSON.parse(storage.getItem(key)); } catch { return null; }
  };
  // The tab's sessionStorage is shared by every tool of the origin: before each write, drop
  // this cache's answers and cleared marks of any token that are PANEL_FRESH_MS old or more,
  // or unreadable, so it holds about a minute of answers. Other keys are never touched.
  const prune = () => {
    try {
      for (let index = storage.length - 1; index >= 0; index -= 1) {
        const key = storage.key(index);
        if (key?.startsWith(CACHE_PREFIX)) {
          let entry = null;
          try { entry = JSON.parse(storage.getItem(key)); } catch { /* unreadable */ }
          if (!isFresh(entry?.at ?? entry?.cleared, now())) storage.removeItem(key);
        }
      }
    } catch { /* nothing to prune */ }
  };
  // A write the storage refuses (full) removes the page's entry instead, so an older answer
  // can't outlive the one that should have replaced it; the panel goes on without the cache.
  const put = (key, value) => {
    if (!key) return;
    prune();
    try { storage.setItem(key, JSON.stringify(value)); } catch {
      try { storage.removeItem(key); } catch { /* no cache */ }
    }
  };
  // A cleared page keeps when it was cleared, so a read that started earlier isn't cached.
  const clear = (key, at) => put(key, { cleared: at });
  const cached = (key) => {
    const entry = stored(key);
    const valid = entry && isFresh(entry.at, now()) && entry.data && typeof entry.data === 'object'
      && DATA_LISTS.every((list) => Array.isArray(entry.data[list]))
      && entry.data.settings && typeof entry.data.settings === 'object';
    return valid ? { data: entry.data, at: entry.at } : null;
  };
  // Not when another panel of the tab acted (cleared the page) after this read started.
  const save = (key, at, data) => {
    if (!key || stored(key)?.cleared > at) return;
    put(key, { at, data });
  };

  return {
    client,
    async load(page, { force = false } = {}) {
      // When the load was asked for: an action after this makes it a read from before it.
      const started = now();
      const current = generation;
      const key = await keyFor(page);
      if (!force) {
        const hit = cached(key);
        if (hit) {
          client.useBackend?.(page, hit.data.backend);
          return hit;
        }
      }
      const id = pageId(page);
      const joined = running.get(id);
      if (joined && joined.generation === current && current === generation) return joined.promise;
      const read = (async () => {
        try {
          const data = await client.load(page);
          if (current === generation) save(key, started, data);
          return { data, at: started };
        } catch (error) {
          clear(key, now());
          throw error;
        }
      })();
      const entry = { generation: current, promise: read };
      running.set(id, entry);
      read.catch(() => {}).finally(() => { if (running.get(id) === entry) running.delete(id); });
      return read;
    },
    async invalidate(page) {
      const at = now();
      generation += 1;
      running.delete(pageId(page));
      clear(await keyFor(page), at);
    },
  };
}
