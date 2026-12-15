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
/* eslint-disable import/no-unresolved, no-console */

import {
  adminUrl, askWorkerBackend, isRateLimited, pacedAemApiFetch, SITE_BUSY, v1Backend,
  readWorkerBusy,
} from '../../shared/hlx6.js';
import { DA_FOLDER_REFUSAL, isDaFolderPath } from '../../shared/da-folder.js';
import notificationsDisabled from '../../shared/notifications.js';

const WORKER_URL = 'https://publish-requests.aem-poc-lab.workers.dev';
const CI_WORKER_URL = 'https://publish-requests-ci.aem-poc-lab.workers.dev';
const LOCAL_WORKER_URL = 'http://localhost:8787';

const CORS_PROXY = 'https://da-etc.adobeaem.workers.dev/cors';

// daFetch ensures a fresh IMS token is used on every request (handles expiry).
const { daFetch } = await import('https://da.live/nx/utils/daFetch.js');

/**
 * Extract a setting value from the publish-workflow-settings tab. Display-only
 * (the worker enforces the authoritative rules); a wrong hint is cosmetic.
 * @param {Object} config - The workflow config returned by GET /api/config
 * @param {string} key - The setting key to look up
 * @returns {string|null} The setting value or null if not found
 */
function extractSetting(config, key) {
  const settings = config?.['publish-workflow-settings']?.data || [];
  const entry = settings.find((r) => (r.key || r.Key) === key);
  return entry?.value || entry?.Value || null;
}

/**
 * Get the publish-requests Worker URL. Falls back to localhost for local dev;
 * `?env=ci` targets the CI worker.
 * @returns {string} Worker base URL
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
 * caller's identity from this token (via the IMS profile) — the client never
 * sends an email/approver list.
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

// True only when the worker says so (GET /api/site-config lists providers for unregistered sites).
async function isSiteUnregistered(org, site, token) {
  try {
    const url = `${getWorkerUrl()}/api/site-config?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`;
    const resp = await fetch(url, getOpts(token));
    if (resp.ok) return false;
    const { availableProviders } = await resp.json().catch(() => ({}));
    return Array.isArray(availableProviders);
  } catch {
    return false;
  }
}

/**
 * Resolve the publish-workflow configuration for a content path.
 *
 * Approver/CC resolution (specificity matching + DL-group expansion) is done by
 * the worker (`GET /api/approvers`) — the single source of truth. Display-only
 * settings (comment requirements, accent, support contact) are read from the
 * raw config (`GET /api/config`); the worker still enforces the comment rule.
 * @param {string} path - The content path
 * @param {string} org - Organization
 * @param {string} site - Site
 * @param {string} token - Authorization token
 * @returns {Promise<Object>} Workflow config including approvers, cc, settings.
 */
export async function resolveWorkflowConfig(path, org, site, token) {
  const base = getWorkerUrl();
  const opts = getOpts(token, 'GET');

  // Display settings come from the raw config.
  const configResp = await fetch(`${base}/api/config?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`, opts);
  if (!configResp.ok) {
    const unregistered = configResp.status === 403 && await isSiteUnregistered(org, site, token);
    const busy = await readWorkerBusy(configResp);
    let error = `Could not load the publish workflow configuration (${configResp.status}).`;
    if (configResp.status === 403) error = 'You do not have access to this site, or it is not set up for the publish workflow.';
    return {
      approvers: [],
      cc: [],
      source: unregistered ? 'unregistered' : 'error',
      commentsRequired: false,
      commentsMinLength: 10,
      error: busy || error,
    };
  }
  const { config } = await configResp.json();
  if (!config) {
    return {
      approvers: [],
      cc: [],
      source: 'no-config',
      commentsRequired: false,
      commentsMinLength: 10,
      error: 'Publish workflow configuration not found for this site or org.',
    };
  }

  const commentsRequired = extractSetting(config, 'request.comments.required')?.toLowerCase() === 'true';
  const commentsMinLength = parseInt(extractSetting(config, 'request.comments.length'), 10) || 10;
  const accentColor = extractSetting(config, 'theme.accent-color');
  const accentColorHover = extractSetting(config, 'theme.accent-color-hover');
  const supportContact = extractSetting(config, 'request.support.contact') || '';

  // Approvers/CC are resolved server-side (matching + DL-group expansion).
  const approversResp = await fetch(`${base}/api/approvers?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}&path=${encodeURIComponent(path)}`, opts);
  if (!approversResp.ok) {
    const busy = await readWorkerBusy(approversResp);
    return {
      approvers: [],
      cc: [],
      source: 'error',
      commentsRequired,
      commentsMinLength,
      accentColor,
      accentColorHover,
      supportContact,
      error: busy || `Could not resolve approvers (${approversResp.status}).`,
    };
  }
  const { approvers = [], cc = [] } = await approversResp.json();

  if (approvers.length === 0) {
    return {
      approvers: [],
      cc: [],
      source: 'no-match',
      commentsRequired,
      commentsMinLength,
      accentColor,
      accentColorHover,
      supportContact,
      error: `No approver rule found matching path "${path}". Please add a matching pattern to the "publish-workflow-config" tab.`,
    };
  }

  return {
    approvers,
    cc,
    source: 'config',
    commentsRequired,
    commentsMinLength,
    accentColor,
    accentColorHover,
    supportContact,
    notificationsDisabled: notificationsDisabled(config),
  };
}

/**
 * Preview content via the AEM Admin API so the .aem.page preview is up to date
 * before the publish request notification is sent. Runs client-side under the
 * user's session (the worker never calls Helix). With the user's token, the
 * worker says where the site is (GET /api/v2/backend), else the admin ping,
 * else legacy as before (v1Backend). A page in a .da folder is never previewed.
 * On Helix 6 the preview goes at the site's pace and waits while the site is
 * rate-limited (pacedAemApiFetch); `busy` says it gave up on that.
 * @param {string} org - Organization
 * @param {string} site - Site
 * @param {string} path - Content path
 * @param {string} [token] - The user's token, to ask the worker
 * @param {Object} [options]
 * @param {(ms: number) => void} [options.onWait] - called before a wait for the site
 * @returns {Promise<{success: boolean, error?: string, busy?: boolean,
 *   backend?: 'hlx6'|'legacy'}>} `backend` is where it previewed
 */
export async function previewContent(org, site, path, token, { onWait } = {}) {
  if (isDaFolderPath(path)) return { success: false, error: DA_FOLDER_REFUSAL };
  let backend;
  try {
    const workerBackend = token && askWorkerBackend(getWorkerUrl(), org, site, token);
    backend = await v1Backend(org, site, workerBackend);
    const hlx6 = backend === 'hlx6';
    const target = adminUrl('preview', { org, site, path }, hlx6);
    // api.aem.live sends CORS headers itself; admin.hlx.page needs the proxy.
    const resp = hlx6
      ? await pacedAemApiFetch(daFetch, target, { method: 'POST' }, { idempotent: true, onWait })
      : await daFetch(`${CORS_PROXY}?url=${encodeURIComponent(target)}`, { method: 'POST' });
    if (hlx6 && isRateLimited(resp)) {
      return {
        success: false, busy: true, error: SITE_BUSY, backend,
      };
    }
    if (!resp.ok) {
      return { success: false, error: `Preview failed (${resp.status})`, backend };
    }
    return { success: true, backend };
  } catch (error) {
    console.error('Error previewing content:', error);
    return { success: false, error: error.message || 'Preview failed', backend };
  }
}

// Request errors: create and resend refuse approver or CC domains the site doesn't allow.
const DOMAIN_HINT = 'A config admin can allow them under Registration in the Request Publish setup app.';

/**
 * The message for the worker's 403 "One or more approver or CC email domains are not allowed for
 * this org" on `POST /api/requests` (create or resend), naming the domains when the worker sends
 * them. A recipient-domain problem, never a registration or setup one. null for other errors.
 * @param {number} status - HTTP status
 * @param {Object} result - The worker's error body
 * @returns {string|null}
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
 * Submit a publish request. The worker resolves approvers, records the pending
 * row, and emails approvers — all under the caller's token.
 * @param {Object} requestData - { org, site, path, comment }
 * @param {string} token - Authorization token
 * @returns {Promise<Object>} Result
 */
export async function submitPublishRequest(requestData, token) {
  try {
    const {
      org, site, path, comment,
    } = requestData;
    if (isDaFolderPath(path)) return { success: false, message: DA_FOLDER_REFUSAL };
    const opts = getOpts(token, 'POST', {
      org, site, path, comment,
    });
    const response = await fetch(`${getWorkerUrl()}/api/requests`, opts);
    const result = await response.json();

    if (!response.ok) {
      return {
        success: false,
        message: recipientDomainError(response.status, result) || result.error || 'Failed to submit publish request',
      };
    }
    return {
      success: true,
      message: 'Publish request sent to approvers',
      approvers: result.notifiedApprovers,
    };
  } catch (error) {
    console.error('Error submitting publish request:', error);
    return { success: false, message: error.message || 'An error occurred' };
  }
}

/**
 * Re-send the approval email for an existing request. Does not write a new row
 * or reject the existing one (worker handles via the `resend` flag).
 * @param {Object} requestData - { org, site, path }
 * @param {string} token - Authorization token
 * @returns {Promise<Object>} Result
 */
export async function resendPublishRequest(requestData, token) {
  try {
    const { org, site, path } = requestData;
    const opts = getOpts(token, 'POST', {
      org, site, path, resend: true,
    });
    const response = await fetch(`${getWorkerUrl()}/api/requests`, opts);
    const result = await response.json();

    if (!response.ok) {
      return {
        success: false,
        message: recipientDomainError(response.status, result) || result.error || 'Failed to resend publish request',
      };
    }
    return {
      success: true,
      message: 'Publish request re-sent to approvers',
      approvers: result.notifiedApprovers,
    };
  } catch (error) {
    console.error('Error resending publish request:', error);
    return { success: false, message: error.message || 'An error occurred' };
  }
}

/**
 * Withdraw (cancel) the caller's own pending publish request.
 * @param {string} org - Organization
 * @param {string} site - Site
 * @param {string} path - Content path
 * @param {string} _requesterEmail - Unused; the worker derives identity from the token.
 * @param {string} token - Authorization token
 * @returns {Promise<Object>} Result
 */
export async function withdrawPublishRequest(org, site, path, _requesterEmail, token) {
  try {
    const opts = getOpts(token, 'POST', { org, site, path });
    const response = await fetch(`${getWorkerUrl()}/api/requests/withdraw`, opts);
    const result = await response.json();
    if (!response.ok) {
      return { success: false, error: result.error || 'Failed to withdraw request' };
    }
    return { success: true };
  } catch (error) {
    console.error('Error withdrawing publish request:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Check whether the caller already has a pending request for the given path.
 * @param {string} org - Organization
 * @param {string} site - Site
 * @param {string} path - Content path
 * @param {string} _requesterEmail - Unused; the worker scopes by the token identity.
 * @param {string} token - Authorization token
 * @returns {Promise<Object|null>} The existing pending request row, or null. Throws the
 *   worker's message when the site is busy (readWorkerBusy).
 */
export async function checkExistingRequest(org, site, path, _requesterEmail, token) {
  let resp;
  try {
    const url = `${getWorkerUrl()}/api/requests?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}&role=requester`;
    resp = await fetch(url, getOpts(token, 'GET'));
  } catch (error) {
    console.error('Error checking existing request:', error);
    return null;
  }
  const busy = await readWorkerBusy(resp);
  if (busy) throw new Error(busy);
  if (!resp.ok) return null;
  try {
    const { requests = [] } = await resp.json();
    return requests.find((r) => r.path === path && r.status === 'pending') || null;
  } catch (error) {
    console.error('Error checking existing request:', error);
    return null;
  }
}

/**
 * Fetch the current user's email from the Adobe IMS profile (for display).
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
