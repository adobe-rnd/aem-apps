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
/* eslint-disable import/no-unresolved, no-console, no-await-in-loop */

import {
  adminUrl, aemApiUrl, askWorkerBackend, createSourceVersion, isAemApiUrl, isRateLimited,
  pacedAemApiFetch, pingBackend, readWorkerBusy, SITE_BUSY, v1Backend, watchAemApiJob,
} from '../../shared/hlx6.js';
import { DA_FOLDER_REFUSAL, isDaFolderPath } from '../../shared/da-folder.js';
import notificationsDisabled from '../../shared/notifications.js';

const WORKER_URL = 'https://publish-requests.aem-poc-lab.workers.dev';
const CI_WORKER_URL = 'https://publish-requests-ci.aem-poc-lab.workers.dev';
const LOCAL_WORKER_URL = 'http://localhost:8787';

const CORS_PROXY = 'https://da-etc.adobeaem.workers.dev/cors';
const DA_ADMIN = 'https://admin.da.live';

// daFetch ensures a fresh IMS token is used on every request (handles token expiry)
const { daFetch } = await import('https://da.live/nx/utils/daFetch.js');

/**
 * Get the Worker URL. Falls back to localhost:8787 for local development;
 * `?env=ci` targets the CI worker.
 * @returns {string} Worker URL
 */
function getWorkerUrl() {
  const { hostname } = window.location;
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return LOCAL_WORKER_URL;
  }
  if (new URLSearchParams(window.location.search).get('env') === 'ci') {
    return CI_WORKER_URL;
  }
  return WORKER_URL;
}

/**
 * Build fetch options with the user's IMS bearer token. The worker derives the
 * caller's identity from this token; the client never sends an email/approver list.
 * @param {string} token - The authorization token
 * @param {string} method - HTTP method
 * @param {Object} body - Optional request body
 * @returns {Object} Fetch options object
 */
function getOpts(token, method = 'GET', body = null) {
  const opts = {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };
  if (body) {
    opts.body = JSON.stringify(body);
  }
  return opts;
}

/**
 * Where the inbox reads, publishes and versions a site: with the user's token,
 * the worker's backend (GET /api/v2/backend), else the admin ping, else legacy
 * as before Helix 6 (v1Backend). Without a token, the ping, else legacy.
 * @param {string} org
 * @param {string} site
 * @param {string} [token] - the user's token, to ask the worker
 * @returns {Promise<'hlx6'|'legacy'>}
 */
function siteBackend(org, site, token) {
  return v1Backend(org, site, token && askWorkerBackend(getWorkerUrl(), org, site, token));
}

/**
 * Extract a setting value from the publish-workflow-settings tab. Display-only;
 * the worker enforces the authoritative rules.
 * @param {Object} config - The workflow config returned by GET /api/config
 * @param {string} key - The setting key to look up
 * @returns {string|null} The setting value or null if not found
 */
function extractSetting(config, key) {
  const settings = config?.['publish-workflow-settings']?.data || [];
  const entry = settings.find((r) => (r.key || r.Key) === key);
  return entry?.value || entry?.Value || null;
}

// ===========================================================================
// Site config / live host (client-side)
// ===========================================================================

/**
 * Fetch site config (CDN config, etc.) from api.aem.live, or for a legacy site
 * from admin.hlx.page via CORS proxy. api.aem.live answers for legacy sites too,
 * so it is also asked when the admin ping has no answer. Not paced: a refusal only
 * costs the custom live host, and must not hold up a publish.
 * @param {string} org - Organization
 * @param {string} site - Site (repo)
 * @returns {Promise<Object|null>} Site config or null on failure
 */
export async function fetchSiteConfig(org, site) {
  try {
    const configUrl = `https://admin.hlx.page/sidekick/${org}/${site}/main/config.json`;
    const url = await pingBackend(org, site) === 'legacy'
      ? `${CORS_PROXY}?url=${encodeURIComponent(configUrl)}` : aemApiUrl(org, site, 'sidekick');
    const response = await daFetch(url);
    if (!response.ok) return null;
    return response.json();
  } catch (error) {
    console.warn('Failed to fetch site config:', error);
    return null;
  }
}

/**
 * Resolve the live host from site config.
 * Uses cdn.live.host (supports $owner, $repo placeholders) or falls back to default.
 * @param {string} org - Organization (owner)
 * @param {string} site - Site (repo)
 * @param {Object|null} config - Site config from fetchSiteConfig
 * @returns {string} Live host (e.g. main--repo--org.aem.live)
 */
export function getLiveHostFromConfig(org, site, config) {
  const liveHost = config?.host;
  if (liveHost) {
    return liveHost
      .replace(/\$owner/g, org)
      .replace(/\$repo/g, site);
  }
  return `main--${site}--${org}.aem.live`;
}

/**
 * Fetch the display settings from the workflow config: accent color overrides, and whether
 * email notifications are off.
 * @param {string} org - Organization
 * @param {string} site - Site
 * @param {string} token - Authorization token
 * @returns {Promise<{accentColor: string|null, accentColorHover: string|null,
 *   notificationsDisabled?: boolean}>}
 */
export async function fetchDisplaySettings(org, site, token) {
  try {
    const url = `${getWorkerUrl()}/api/config?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`;
    const resp = await fetch(url, getOpts(token, 'GET'));
    if (!resp.ok) return { accentColor: null, accentColorHover: null };
    const { config } = await resp.json();
    if (!config) return { accentColor: null, accentColorHover: null };
    return {
      accentColor: extractSetting(config, 'theme.accent-color'),
      accentColorHover: extractSetting(config, 'theme.accent-color-hover'),
      notificationsDisabled: notificationsDisabled(config),
    };
  } catch (error) {
    console.warn('Failed to fetch accent settings:', error);
    return { accentColor: null, accentColorHover: null };
  }
}

// ===========================================================================
// Site onboarding: site existence + config (DA or Helix 6), worker registration
// ===========================================================================

// The JSON, `missing` on a 404, or null when it can't be read.
async function getDaJson(url, missing = null, fetchFn = daFetch) {
  try {
    const resp = await fetchFn(url);
    if (resp.status === 404) return missing;
    return resp.ok ? await resp.json() : null;
  } catch {
    return null;
  }
}

// Sites whose content is in the source bus keep their DA site config in
// config/editor/da.json on api.aem.live, each tab a plain row array. Returned
// in DA's shape ({ tab: { data: rows } }).
async function getSiteConfig(org, site, hlx6) {
  if (!hlx6) return getDaJson(`${DA_ADMIN}/config/${org}/${site}/`, {});
  const config = await getDaJson(
    aemApiUrl(org, site, 'config/editor/da.json'),
    {},
    (url) => pacedAemApiFetch(daFetch, url),
  );
  return config && Object.fromEntries(Object.entries(config)
    .map(([tab, rows]) => [tab, Array.isArray(rows) ? { data: rows } : rows]));
}

// The rules a Helix 6 site gets, its org's included, as the worker reads them.
async function getWorkerRules(org, site, token) {
  const url = `${getWorkerUrl()}/api/config?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`;
  const answer = await getDaJson(url, null, () => fetch(url, getOpts(token)));
  return answer && (answer.config || {});
}

// A config that doesn't exist is {} (no tabs); one that can't be read is null.
// The org config is on DA: for a Helix 6 site the worker says what it adds.
export async function fetchDaConfigs(org, site, token) {
  const hlx6 = await siteBackend(org, site, token) === 'hlx6';
  const [siteConfig, orgConfig] = await Promise.all([
    getSiteConfig(org, site, hlx6),
    hlx6 ? getWorkerRules(org, site, token) : getDaJson(`${DA_ADMIN}/config/${org}/`, {}),
  ]);
  return { siteConfig, orgConfig };
}

// False only when the org listing loads without the site; an unreadable listing doesn't block.
// Source-bus sites aren't in the DA org listing.
export async function checkSiteExists(org, site, token) {
  if (await siteBackend(org, site, token) === 'hlx6') return true;
  const items = await getDaJson(`${DA_ADMIN}/list/${org}`);
  return !Array.isArray(items) || items.some((item) => item.name === site);
}

/**
 * 'registered', 'unregistered' (with the email providers the org may choose),
 * or 'unknown' when the worker can't say (no access, or no /api/site-config
 * route yet). Callers proceed on 'unknown'; every worker call gates anyway.
 */
export async function checkSiteRegistration(org, site, token) {
  try {
    const url = `${getWorkerUrl()}/api/site-config?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`;
    const resp = await fetch(url, getOpts(token));
    if (resp.ok) return { status: 'registered' };
    const { availableProviders } = await resp.json().catch(() => ({}));
    if (Array.isArray(availableProviders)) return { status: 'unregistered', availableProviders };
  } catch { /* unknown */ }
  return { status: 'unknown' };
}

// ===========================================================================
// Helix publish (runs under the user's session). Legacy sites go through the
// CORS proxy to admin.hlx.page; Helix 6 sites go to api.aem.live directly, at the
// site's pace, waiting while the site is rate-limited (`onWait`). Where a site
// is comes from siteBackend. A page in a .da folder (site config and request
// data) is never published.
// ===========================================================================

/**
 * Publish content via Helix Admin API
 * POST https://admin.hlx.page/live/{org}/{site}/main/{path}
 * Helix 6: POST https://api.aem.live/{org}/sites/{site}/live/{path}
 * @param {string} org - Organization
 * @param {string} site - Site
 * @param {string} path - Content path
 * @param {string} [token] - The user's token, to ask the worker where the site is
 * @returns {Promise<Object>} Result
 */
export async function publishContent(org, site, path, token) {
  if (isDaFolderPath(path)) return { success: false, error: DA_FOLDER_REFUSAL };
  try {
    // Ensure path starts with /
    const cleanPath = path.startsWith('/') ? path : `/${path}`;

    const hlx6 = await siteBackend(org, site, token) === 'hlx6';
    const publishUrl = hlx6
      ? adminUrl('live', { org, site, path: cleanPath }, true)
      : `${CORS_PROXY}?url=https://admin.hlx.page/live/${org}/${site}/main${cleanPath}`;

    // Sent at most once: the user's next click checks the request again.
    const response = hlx6
      ? await pacedAemApiFetch(daFetch, publishUrl, { method: 'POST' }, { retry: false })
      : await daFetch(publishUrl, { method: 'POST' });
    if (hlx6 && isRateLimited(response)) return { success: false, error: SITE_BUSY };

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Publish failed:', response.status, errorText);
      return {
        success: false,
        error: `Publish failed: ${response.status} ${errorText}`,
      };
    }

    const result = await response.json();
    return {
      success: true,
      data: result,
    };
  } catch (error) {
    console.error('Error publishing content:', error);
    return {
      success: false,
      error: error.message || 'An error occurred during publish',
    };
  }
}

/**
 * Bulk publish multiple content paths via Helix Admin API
 * POST https://admin.hlx.page/live/{org}/{site}/main/*
 * Helix 6: POST https://api.aem.live/{org}/sites/{site}/live/ (forceAsync)
 * @param {string} org - Organization
 * @param {string} site - Site
 * @param {string[]} paths - Array of content paths to publish
 * @param {string} [token] - The user's token, to ask the worker where the site is
 * @returns {Promise<Object>} Result with job info or error
 */
export async function bulkPublishContent(org, site, paths, token) {
  if (paths.some(isDaFolderPath)) return { success: false, error: DA_FOLDER_REFUSAL };
  try {
    // Normalize paths — ensure each starts with /
    const cleanPaths = paths.map((p) => (p.startsWith('/') ? p : `/${p}`));

    const hlx6 = await siteBackend(org, site, token) === 'hlx6';
    const bulkUrl = hlx6
      ? adminUrl('live', { org, site, path: '/' }, true)
      : `${CORS_PROXY}?url=https://admin.hlx.page/live/${org}/${site}/main/*`;
    // api.aem.live takes bulk paths at the resource root (it answers /* with a
    // 400), and runs up to 200 paths synchronously, keeping no job to poll.
    // forceAsync gives the same job and /details flow as admin.hlx.page.
    const body = hlx6 ? { paths: cleanPaths, forceAsync: true } : { paths: cleanPaths };

    const opts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    };
    // Sent at most once: the user's next click checks the requests again.
    const response = hlx6
      ? await pacedAemApiFetch(daFetch, bulkUrl, opts, { retry: false })
      : await daFetch(bulkUrl, opts);
    if (hlx6 && isRateLimited(response)) return { success: false, error: SITE_BUSY };

    if (!response.ok) {
      const errorText = await response.text();
      console.error('Bulk publish failed:', response.status, errorText);
      return {
        success: false,
        error: `Bulk publish failed: ${response.status} ${errorText}`,
      };
    }

    const result = await response.json();
    return {
      success: true,
      data: result,
      job: result.job,
      links: result.links,
    };
  } catch (error) {
    console.error('Error during bulk publish:', error);
    return {
      success: false,
      error: error.message || 'An error occurred during bulk publish',
    };
  }
}

/**
 * Watch a Helix 6 bulk job on api.aem.live (watchAemApiJob), as the v2 inbox
 * does. Every failed result says `partial: true` and keeps the last job read,
 * with its per-path outcomes, so Approve All records what it confirmed.
 */
async function pollHlx6Job(jobUrl, options) {
  const { state, job, error } = await watchAemApiJob(daFetch, jobUrl, options);
  return state === 'done' ? { success: true, job } : {
    success: false, partial: true, job, error,
  };
}

/**
 * Poll a bulk job until it completes or times out. A Helix 6 job (on
 * api.aem.live) is watched through transient errors (pollHlx6Job); a legacy
 * job as before: its first failed read ends the watch.
 * @param {string} jobSelfUrl - The links.self URL from the bulk publish response
 * @param {Object} [options]
 * @param {number} [options.maxWaitMs] - Maximum time to wait in milliseconds (default: 60s)
 * @param {number} [options.intervalMs] - Polling interval in milliseconds (default: 2s)
 * @param {(ms: number) => void} [options.onWait] - Helix 6: called before a wait for the
 *   site, and with 0 when the watch goes on
 * @returns {Promise<Object>} Final job status
 */
export async function pollJobStatus(jobSelfUrl, {
  maxWaitMs = 60000, intervalMs = 2000, onWait,
} = {}) {
  // Helix 6 job links point at api.aem.live, which needs no proxy.
  if (isAemApiUrl(jobSelfUrl)) return pollHlx6Job(`${jobSelfUrl}/details`, { maxWaitMs, intervalMs, onWait });
  const jobUrl = `${CORS_PROXY}?url=${encodeURIComponent(jobSelfUrl)}/details`;
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    try {
      const resp = await daFetch(jobUrl);

      if (!resp.ok) {
        console.warn('Job status check failed:', resp.status);
        break;
      }

      const job = await resp.json();
      const { state } = job;

      // Terminal states
      if (state === 'stopped' || state === 'completed') {
        return { success: true, job };
      }

      // Still running — wait before polling again
      await new Promise((resolve) => { setTimeout(resolve, intervalMs); });
    } catch (error) {
      console.warn('Job poll error:', error);
      break;
    }
  }

  return { success: false, error: 'Job polling timed out or encountered an error' };
}

// ===========================================================================
// DA version (admin.da.live or the Helix 6 source bus — snapshot of the source after publish)
// ===========================================================================

const PUBLISH_VERSION_LABEL = 'Approved & Published';

/**
 * DA source path for a page or sheet. Media files are not versioned.
 * @param {string} path - Site-relative content path
 * @returns {string|null} Source path without leading slash, or null for unsupported files
 */
export function versionSourcePath(path) {
  const cleanPath = path.replace(/^\/+/, '');
  const lastSegment = cleanPath.split('/').pop();
  if (!lastSegment) return `${cleanPath}index.html`;
  if (!lastSegment.includes('.')) return `${cleanPath}.html`;
  return /\.(html|json)$/.test(lastSegment) ? cleanPath : null;
}

/**
 * Create a labelled version of an existing DA page or sheet (on Helix 6, in
 * the source bus).
 * @param {string} org - Organization
 * @param {string} site - Site
 * @param {string} path - Content path (site-relative)
 * @param {string} [token] - The user's token, to ask the worker where the site is
 * @returns {Promise<{success: boolean, busy?: boolean, error?: string}>} `busy`: the
 *   API host still rate-limits the site
 */
export async function createVersion(org, site, path, token) {
  try {
    const sourcePath = versionSourcePath(path);
    if (!sourcePath) return { success: true };

    if (await siteBackend(org, site, token) === 'hlx6') {
      const resp = await createSourceVersion(daFetch, org, site, sourcePath, PUBLISH_VERSION_LABEL);
      if (isRateLimited(resp)) return { success: false, busy: true, error: SITE_BUSY };
      if (!resp.ok) return { success: false, error: `Version failed: ${resp.status}` };
      return { success: true };
    }

    const key = `${org}/${site}/${sourcePath}`;
    const source = await daFetch(`${DA_ADMIN}/source/${key}`, { method: 'HEAD', cache: 'no-store' });
    if (!source.ok) return { success: false, error: `Source check failed: ${source.status}` };

    const response = await daFetch(`${DA_ADMIN}/versionsource/${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: PUBLISH_VERSION_LABEL }),
    });
    if (!response.ok) return { success: false, error: `Version failed: ${response.status}` };
    return { success: true };
  } catch (error) {
    console.warn('Error creating version:', error);
    return { success: false, error: error.message || 'Version failed' };
  }
}

// ===========================================================================
// Workflow bookkeeping — thin REST client over publish-requests-worker.
// Identity is derived server-side from the user's IMS token; the worker does
// approver resolution, sheet I/O, and email. Publish/preview stay client-side.
// ===========================================================================

// The worker's retryable 503s for a Helix 6 requests sheet or workflow config
// read it couldn't do right now. Legacy sites never get them.
const UNAVAILABLE_CODES = ['requests-unavailable', 'config-unavailable'];
const UNAVAILABLE = "The site can't be read right now. Please try again.";

async function readWorkerUnavailable(resp) {
  if (resp.status !== 503) return null;
  const body = await resp.clone().json().catch(() => null);
  return UNAVAILABLE_CODES.includes(body?.code) ? body.error || UNAVAILABLE : null;
}

// A worker 503 `rate-limited` (the API host limited it on a Helix 6 site), or
// one of UNAVAILABLE_CODES, as an error with the worker's message (`busy`).
// Any other failure keeps its handling.
async function throwIfBusy(resp) {
  const message = await readWorkerBusy(resp) ?? await readWorkerUnavailable(resp);
  if (message) throw Object.assign(new Error(message), { busy: true });
}

/**
 * Resolved approvers (incl. CC, when cc.can-approve) for a path.
 * @returns {Promise<string[]>} Deduplicated authorized emails (empty if none or the
 *   worker refused). Throws the worker's message when the site is busy, or when
 *   the worker can't read its config right now (see throwIfBusy).
 */
export async function getApproversForPath(org, site, path, token) {
  const url = `${getWorkerUrl()}/api/approvers?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}&path=${encodeURIComponent(path)}`;
  const resp = await fetch(url, getOpts(token, 'GET'));
  if (!resp.ok) {
    await throwIfBusy(resp);
    return [];
  }
  const { approvers = [], cc = [] } = await resp.json();
  return [...approvers, ...cc];
}

/**
 * All pending requests the caller is authorized to approve. Throws the worker's
 * message when the site is busy, or when it can't read the requests right now.
 * @param {string} userEmail - Unused; the worker derives identity from the token.
 */
export async function getAllPendingRequestsForUser(org, site, userEmail, token) {
  const url = `${getWorkerUrl()}/api/requests?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`;
  const resp = await fetch(url, getOpts(token, 'GET'));
  if (!resp.ok) {
    await throwIfBusy(resp);
    return [];
  }
  const { requests = [] } = await resp.json();
  return requests;
}

/**
 * All pending requests the caller submitted (their own queue). Throws as
 * getAllPendingRequestsForUser does.
 * @param {string} userEmail - Unused; the worker scopes by the token identity.
 */
export async function getAllPendingRequestsByRequester(org, site, userEmail, token) {
  const url = `${getWorkerUrl()}/api/requests?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}&role=requester`;
  const resp = await fetch(url, getOpts(token, 'GET'));
  if (!resp.ok) {
    await throwIfBusy(resp);
    return [];
  }
  const { requests = [] } = await resp.json();
  return requests;
}

/**
 * The pending request at `path` if the caller can approve it, else null.
 * Throws the worker's message when the site is busy, or when the worker can't
 * read its requests right now (see throwIfBusy).
 * @returns {Promise<Object|null>}
 */
export async function checkPublishRequest(org, site, path, token) {
  try {
    const pending = await getAllPendingRequestsForUser(org, site, null, token);
    return pending.find((r) => r.path === path && r.status === 'pending') || null;
  } catch (error) {
    if (error.busy) throw error;
    console.error('Error checking publish request:', error);
    return null;
  }
}

/**
 * Record approval for already-published paths (sheet removal + author email).
 * The publish itself is done client-side via publishContent/bulkPublishContent.
 * @param {string[]} paths - Paths that were successfully published.
 * @returns {Promise<Object>} { success, approved, notFound, unauthorized }
 */
export async function approveRequests(org, site, paths, token) {
  try {
    const resp = await fetch(`${getWorkerUrl()}/api/requests/approve`, getOpts(token, 'POST', { org, site, paths }));
    const result = await resp.json();
    if (!resp.ok) return { success: false, error: result.error || 'Failed to record approval' };
    return { success: true, ...result };
  } catch (error) {
    console.error('Error recording approval:', error);
    return { success: false, error: error.message || 'An error occurred' };
  }
}

/**
 * Reject a pending request (sheet removal + author notification).
 * @returns {Promise<Object>} { success, error? }
 */
export async function rejectRequest(org, site, path, reason, token) {
  try {
    const resp = await fetch(`${getWorkerUrl()}/api/requests/reject`, getOpts(token, 'POST', {
      org, site, path, reason,
    }));
    const result = await resp.json();
    if (!resp.ok) return { success: false, error: result.error || 'Failed to reject request' };
    return { success: true };
  } catch (error) {
    console.error('Error rejecting request:', error);
    return { success: false, error: error.message || 'An error occurred' };
  }
}

/**
 * Withdraw the caller's own pending request.
 * @returns {Promise<Object>} { success, error? }
 */
export async function withdrawRequest(org, site, path, token) {
  try {
    const resp = await fetch(`${getWorkerUrl()}/api/requests/withdraw`, getOpts(token, 'POST', { org, site, path }));
    const result = await resp.json();
    if (!resp.ok) return { success: false, error: result.error || 'Failed to withdraw request' };
    return { success: true };
  } catch (error) {
    console.error('Error withdrawing request:', error);
    return { success: false, error: error.message || 'An error occurred' };
  }
}

// Request errors: a resend refuses approver or CC domains the site doesn't allow.
const DOMAIN_HINT = 'A config admin can allow them under Registration in the Request Publish setup app.';

/**
 * The message for the worker's 403 "One or more approver or CC email domains are not allowed for
 * this org" on `POST /api/requests`, naming the domains when the worker sends them. A
 * recipient-domain problem, never a registration or setup one. null for other errors.
 */
function recipientDomainError(status, result) {
  if (status !== 403) return null;
  const refused = result?.code === 'recipient-domain-not-allowed'
    || /email domains are not allowed/i.test(result?.error || '');
  if (!refused) return null;
  const domains = Array.isArray(result.domains) ? result.domains.filter((d) => typeof d === 'string' && d) : [];
  return domains.length
    ? `These approver or CC email domains aren't allowed for this site: ${domains.join(', ')}. ${DOMAIN_HINT}`
    : `Some approver or CC email domains aren't allowed for this site. ${DOMAIN_HINT}`;
}

/**
 * Re-send the approval email for an existing request (no sheet change).
 * @param {string} requesterEmail - Unused; the worker resolves approvers itself.
 * @returns {Promise<Object>} { success, message, approvers? }
 */
export async function resendPublishRequest(org, site, path, requesterEmail, token) {
  try {
    const resp = await fetch(`${getWorkerUrl()}/api/requests`, getOpts(token, 'POST', {
      org, site, path, resend: true,
    }));
    const result = await resp.json();
    if (!resp.ok) {
      return {
        success: false,
        error: recipientDomainError(resp.status, result) || result.error || 'Failed to resend publish request',
      };
    }
    return { success: true };
  } catch (error) {
    console.error('Error resending publish request:', error);
    return { success: false, error: error.message || 'An error occurred' };
  }
}

/**
 * Fetch the current user's email from Adobe IMS profile (for display).
 * @param {string} token - The authorization token
 * @returns {Promise<string>} User email or empty string if unavailable
 */
export async function getUserEmail(token) {
  try {
    const resp = await fetch('https://ims-na1.adobelogin.com/ims/profile/v1', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return '';
    const profile = await resp.json();
    return profile?.email || '';
  } catch {
    console.warn('Could not fetch user profile');
    return '';
  }
}
