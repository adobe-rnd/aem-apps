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

// Helix 6 sites keep their content in the AEM source bus and run the admin
// API on api.aem.live. admin.hlx.page still answers for them, but its preview
// can't read the source bus, so apps and plugins preview and publish them on
// api.aem.live (which sends CORS headers itself), like da.live's nx2 `aem`
// helpers. Same detection as da-nx nx2 isHlx6.
// Shared by the request-for-publish plugins, the publish-requests inboxes, the
// fragments plugin and FindReplace Pro.

const HLX_ADMIN = 'https://admin.hlx.page';
const AEM_API = 'https://api.aem.live';

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * One admin ping, not cached: whether the site runs on Helix 6. The admin
 * ping adds the X-API-Upgrade-Available header for Helix 6 sites. Without
 * it, a 2xx or a 404 means legacy; any other answer throws, with the
 * response as `error.response`.
 * @param {string} org
 * @param {string} site
 * @param {Function} [fetchFn]
 * @param {RequestInit} [init]
 * @returns {Promise<boolean>}
 */
export async function pingHlx6(org, site, fetchFn = fetch, init = undefined) {
  const resp = await fetchFn(`${HLX_ADMIN}/ping/${org}/${site}`, init);
  if (resp.headers.get('x-api-upgrade-available') !== null) return true;
  if (resp.ok || resp.status === 404) return false;
  throw Object.assign(new Error(`admin ping ${resp.status}`), { response: resp });
}

const PING_TIMEOUT_MS = 5000;

// The ping's answer, or null when it failed or timed out.
async function pingWithTimeout(org, site, fetchFn) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
  try {
    return await pingHlx6(org, site, fetchFn, { signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const answers = new Map();

/**
 * The site's backend from the admin ping (see pingHlx6): `hlx6`, `legacy`, or
 * null when the ping fails, times out or answers with an error. Each site is
 * pinged once per page load; a null answer isn't cached, so the next call
 * pings again.
 * @param {string} org
 * @param {string} site
 * @param {Function} [fetchFn]
 * @returns {Promise<'hlx6'|'legacy'|null>}
 */
export async function pingBackend(org, site, fetchFn = fetch) {
  const key = `${org}/${site}`;
  if (!answers.has(key)) {
    const answer = pingWithTimeout(org, site, fetchFn);
    answers.set(key, answer);
    answer.then((value) => { if (value === null) answers.delete(key); });
  }
  const hlx6 = await answers.get(key);
  if (hlx6 === null) return null;
  return hlx6 ? 'hlx6' : 'legacy';
}

/**
 * Whether the site runs on Helix 6, from the admin ping (see pingBackend). A
 * ping without an answer counts as legacy, which is what the apps did before
 * they knew Helix 6. Where a client previews and publishes, use writeBackend.
 * @param {string} org
 * @param {string} site
 * @param {Function} [fetchFn]
 * @returns {Promise<boolean>}
 */
export async function isHlx6(org, site, fetchFn = fetch) {
  return (await pingBackend(org, site, fetchFn)) === 'hlx6';
}

/**
 * Where a browser previews, publishes and versions a site. The worker's
 * `backend` (publish-requests-worker#42 names it on its v2 answers) wins when
 * it is `hlx6` or `legacy`: it honours the site's pin and an operator's `da`
 * override, which the admin ping knows nothing of. Without one (`unknown`, or
 * an older worker), the page's own admin ping decides when it answers. Else
 * legacy, which is what the clients did before Helix 6.
 * @param {string} org
 * @param {string} site
 * @param {string} [workerBackend] - the `backend` of the worker's latest answer
 * @param {Function} [fetchFn]
 * @returns {Promise<'hlx6'|'legacy'>}
 */
export async function writeBackend(org, site, workerBackend, fetchFn = fetch) {
  if (workerBackend === 'hlx6' || workerBackend === 'legacy') return workerBackend;
  return (await pingBackend(org, site, fetchFn)) ?? 'legacy';
}

// The worker's answers for the v1 clients, per worker and org/site (askWorkerBackend).
const workerAnswers = new Map();
const WORKER_TIMEOUT_MS = 5000;

async function askWorker(workerUrl, org, site, token, fetchFn) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WORKER_TIMEOUT_MS);
  try {
    const query = new URLSearchParams({ org, site });
    const resp = await fetchFn(`${workerUrl}/api/v2/backend?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const { backend } = await resp.json();
    return backend === 'hlx6' || backend === 'legacy' ? backend : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Where the publish-requests worker says org/site keeps its documents, for the
 * v1 plugin and inbox, whose v1 worker answers don't name it: `GET
 * {workerUrl}/api/v2/backend` (publish-requests-worker#42), which honours the
 * site's Helix 6 pin and an operator's `da` pin. `hlx6` or `legacy`, else null:
 * `unknown`, an error, no answer within 5 s, or a worker without the route.
 * Asked once per worker, site and page load (CI and production answers never
 * mix); a null answer isn't kept, so the next call asks again.
 * @param {string} workerUrl
 * @param {string} org
 * @param {string} site
 * @param {string} token - the user's IMS token
 * @param {Function} [fetchFn]
 * @returns {Promise<'hlx6'|'legacy'|null>}
 */
export function askWorkerBackend(workerUrl, org, site, token, fetchFn = fetch) {
  const key = `${workerUrl} ${org}/${site}`;
  if (!workerAnswers.has(key)) {
    const answer = askWorker(workerUrl, org, site, token, fetchFn);
    workerAnswers.set(key, answer);
    answer.then((value) => { if (value === null) workerAnswers.delete(key); });
  }
  return workerAnswers.get(key);
}

/**
 * Where the v1 plugin and inbox preview, publish and read a site: the worker's
 * backend when it names one (askWorkerBackend), else the admin ping, else
 * legacy, which is what v1 did before Helix 6. So a site the worker pinned to
 * Helix 6 never goes to the legacy admin when the page's ping fails, a `da`
 * pin keeps a site on legacy, and a legacy site stays where it was. The ping
 * runs while the worker is asked, so it adds no wait.
 * @param {string} org
 * @param {string} site
 * @param {Promise<string|null>|string|null} [workerBackend] - the worker's answer
 * @param {Function} [fetchFn] - for the ping
 * @returns {Promise<'hlx6'|'legacy'>}
 */
export async function v1Backend(org, site, workerBackend, fetchFn = fetch) {
  const ping = pingBackend(org, site, fetchFn);
  const worker = await Promise.resolve(workerBackend).catch(() => null);
  if (worker === 'hlx6' || worker === 'legacy') return worker;
  return (await ping) ?? 'legacy';
}

// The API host allows 10 requests per second per site and topic (`source`,
// `preview` and `live` count apart), averaged over 10 s. A site that goes over
// gets 429 (`retry-after: 60`) on every call of that topic for 60 s. Preflights
// count and get the 429 too, so a call that needs a new preflight fails as a
// network error instead (fetch throws a TypeError, daFetch answers its own 500).
//
// pacedAemApiFetch paces each site on its own at 5 counted requests per second,
// half the limit, which leaves room for the editor and others on the site: a
// method and URL this page hasn't sent yet counts twice, for its preflight.
// Starts are measured from the last real start, so late timers (a background
// tab) don't send a burst. When an answer says the site is at 70% of its limit
// (`x-ratelimit-rate` against `x-ratelimit-limit`), the site's next call waits
// at least 1 s. A 429, 503 or network error pauses the site: for
// Retry-After (at most 60 s; a 429 without one 60 s) and 60 s after a network
// error, plus up to 10% (at most 1 s) at random so that pages paused together
// don't all come back at once. After a pause one call goes first and the others
// wait for its answer.
// A 429 is retried, a network error too when the request may run twice; a 503
// never. A call gives up without sending when the pause would outlast its 2
// minutes.
const API_REQUEST_MS = 200;
const API_NEAR_LIMIT = 0.7;
const API_SLOW_DOWN_MS = 1000;
const API_PAUSE_MS = 60000;
const API_MAX_WAIT_MS = 120000;
const API_RETRIES = 3;
const API_JITTER = 0.1;
const API_MAX_JITTER_MS = 1000;

export const SITE_BUSY = 'The site is busy right now. Try again in about a minute.';
export const SITE_BUSY_WAITING = 'The site is busy right now. Waiting about a minute before trying again…';

/**
 * The pacer's clock and state: per org/site `{ lastStart, lastCost,
 * slowUntil, pausedUntil, probe, probing }` in the clock's time, and the
 * `METHOD url`s sent with a readable answer (the browser has their preflight).
 * Tests swap in their own.
 */
export const apiClock = {
  now: () => performance.now(),
  sleep,
  random: Math.random,
  sites: new Map(),
  preflighted: new Set(),
};

function apiSite(url) {
  const key = /^[a-z]+:\/\/[^/]+\/([^/]+)\/sites\/([^/?#]+)/.exec(url)?.slice(1).join('/') ?? '';
  const { sites } = apiClock;
  if (!sites.has(key)) {
    sites.set(key, {
      lastStart: 0, lastCost: 0, slowUntil: 0, pausedUntil: 0, probe: false, probing: null,
    });
  }
  return sites.get(key);
}

// The answer's Retry-After in ms, at most 60 s, or null without one.
function retryAfterMs(resp) {
  const seconds = Number.parseFloat(resp.headers.get('retry-after') ?? resp.headers.get('x-retry-after'));
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, API_PAUSE_MS) : null;
}

/**
 * Waits for the call's turn: the site's pace, its pause, and the call that goes
 * first after a pause. Null when the site's pause ends at or after `deadline`
 * (without waiting), or when the first call hasn't answered by then. Else a
 * function to run once the call has its answer.
 * @param {Object} state - the site's (apiSite)
 * @param {() => number} cost - the call's counted requests, asked when it starts
 * @param {(ms: number) => void} [onWait]
 * @param {number} deadline
 * @returns {Promise<(() => void)|null>}
 */
async function apiSlot(state, cost, onWait, deadline) {
  let waited = false;
  for (;;) {
    if (state.probing) {
      const left = deadline - apiClock.now();
      if (left <= 0) return null;
      // At most a second at a time, so no long timer outlives the first call's answer.
      // eslint-disable-next-line no-await-in-loop
      await Promise.race([state.probing, apiClock.sleep(Math.min(left, 1000))]);
    } else {
      const now = apiClock.now();
      if (state.pausedUntil > now && state.pausedUntil >= deadline) return null;
      const paced = Math.max(state.lastStart + state.lastCost * API_REQUEST_MS, state.slowUntil);
      const turn = Math.max(state.pausedUntil, paced);
      if (turn <= now) {
        state.lastStart = now;
        state.lastCost = cost();
        if (waited) onWait?.(0);
        if (!state.probe) return () => {};
        // The first call after a pause: the others wait for its answer.
        state.probe = false;
        let release;
        state.probing = new Promise((resolve) => { release = resolve; });
        return () => {
          state.probing = null;
          release();
        };
      }
      if (state.pausedUntil > paced) {
        waited = true;
        onWait?.(turn - now);
      }
      // eslint-disable-next-line no-await-in-loop
      await apiClock.sleep(turn - now);
    }
  }
}

// daFetch answers a failed fetch with a 500 it makes itself (type 'default');
// a real answer from the server has type 'cors' or 'basic'.
const isNetworkError = (resp) => resp.status === 500 && resp.type === 'default';

/**
 * Whether an answer of pacedAemApiFetch is the rate limit: a 429, or (in the
 * browser) daFetch's network error for a refused preflight.
 * @param {Response} resp
 * @returns {boolean}
 */
export const isRateLimited = (resp) => resp.status === 429 || isNetworkError(resp);

// Whether the answer puts the site's rate at 70% of its limit or more. The rate
// is the site's requests so far in the current 10 s window, per second, on the
// CDN node that answered: it starts again at 0 in each window.
function nearsLimit(response) {
  const rate = Number(response.headers?.get('x-ratelimit-rate'));
  const limit = Number(response.headers?.get('x-ratelimit-limit'));
  return limit > 0 && rate >= API_NEAR_LIMIT * limit;
}

// fetchFn's answer; a thrown network error as daFetch answers it.
async function send(fetchFn, url, opts) {
  try {
    return await fetchFn(url, opts);
  } catch (error) {
    if (error instanceof TypeError) return new Response(null, { status: 500 });
    throw error;
  }
}

// How long the site pauses after an answer: 60 s after a network error, else
// Retry-After (without one, 60 s for a 429 and 1 s, 2 s, 4 s... for a 503).
function pauseMs(resp, attempt) {
  if (isNetworkError(resp)) return API_PAUSE_MS;
  if (resp.status === 429) return retryAfterMs(resp) ?? API_PAUSE_MS;
  if (resp.status === 503) return retryAfterMs(resp) ?? 1000 * 2 ** attempt;
  return 0;
}

// A pause with its random spread (see above).
const spread = (pause) => pause
  && pause + Math.round(apiClock.random() * Math.min(pause * API_JITTER, API_MAX_JITTER_MS));

/**
 * Sends a request to the API host at the site's pace (see above).
 * @param {Function} fetchFn - e.g. daFetch
 * @param {string} url
 * @param {RequestInit} [opts]
 * @param {Object} [options]
 * @param {boolean} [options.idempotent] - may run twice: retried after a
 *   network error (default: GET and HEAD)
 * @param {boolean} [options.retry] - false: sent at most once, and not while
 *   the site is paused
 * @param {(ms: number) => void} [options.onWait] - called with the wait before
 *   each wait for the site, and with 0 when the call goes on
 * @returns {Promise<Response>} the answer; a thrown network error as daFetch
 *   answers it (a 500 of type 'default'); a 429 with the time left as
 *   Retry-After when it gave up without sending
 */
export async function pacedAemApiFetch(fetchFn, url, opts = {}, {
  idempotent, retry = true, onWait,
} = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const twice = idempotent ?? ['GET', 'HEAD'].includes(method);
  const request = `${method} ${url}`;
  const { preflighted } = apiClock;
  const state = apiSite(url);
  const cost = () => (preflighted.has(request) ? 1 : 2);
  const deadline = apiClock.now() + (retry ? API_MAX_WAIT_MS : 0);
  for (let attempt = 0; ; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const release = await apiSlot(state, cost, onWait, deadline);
    if (!release) {
      const seconds = Math.max(1, Math.ceil((state.pausedUntil - apiClock.now()) / 1000));
      return new Response(null, { status: 429, headers: { 'retry-after': String(seconds) } });
    }
    let resp;
    let pause;
    try {
      // eslint-disable-next-line no-await-in-loop
      resp = await send(fetchFn, url, opts);
      pause = spread(pauseMs(resp, attempt));
      if (!isNetworkError(resp)) preflighted.add(request);
      if (nearsLimit(resp)) {
        state.slowUntil = Math.max(state.slowUntil, apiClock.now() + API_SLOW_DOWN_MS);
      }
      if (pause) {
        state.pausedUntil = Math.max(state.pausedUntil, apiClock.now() + pause);
        state.probe = true;
      }
    } finally {
      release();
    }
    const blocked = isNetworkError(resp);
    const again = retry && attempt < API_RETRIES && (blocked ? twice : resp.status === 429)
      && apiClock.now() + pause < deadline;
    if (!again) return resp;
  }
}

const API_MAX_WATCH_MS = 180000;
// A job that is done, and one that ended early (Helix 6 cancels or expires jobs).
export const JOB_DONE = ['stopped', 'completed'];
export const JOB_ENDED = ['cancelled', 'expired'];
const JOB_BUSY = 'The site is busy right now, so the publish job could not be checked.';

/**
 * One read of the job at the site's pace, its body included, given until
 * `deadline` (the pacer's clock). A read still running then is aborted and
 * answers null. It fails with the abort, not as a network error, so the pacer
 * doesn't pause the site for it.
 * @returns {Promise<{resp: Response, job?: Object}|null>}
 */
async function readJob(fetchFn, jobUrl, deadline) {
  const controller = new AbortController();
  const { signal } = controller;
  const late = new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve(null), { once: true });
  });
  // A read given up while it waited for its turn is never sent.
  const abortable = (url, opts) => new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    fetchFn(url, { ...opts, signal }).then(resolve, reject);
  });
  const reading = (async () => {
    const resp = await pacedAemApiFetch(abortable, jobUrl, {}, { retry: false });
    return { resp, job: resp.ok ? await resp.json() : undefined };
  })();
  // A read given up at the deadline fails later, with nobody waiting for it.
  reading.catch(() => {});
  const timer = setTimeout(() => {
    controller.abort(new DOMException('The publish job read took too long.', 'TimeoutError'));
  }, Math.max(0, deadline - apiClock.now()));
  try {
    return await Promise.race([reading, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Watches a bulk job on the API host until it ends or the time is up, reading
 * `jobUrl` (its `/details`) at the site's pace. A 5xx is read again after the
 * interval, a 429 after its Retry-After and a network error after 60 s; those
 * two waits add to the time, up to 3 minutes in all. Any other refusal ends the
 * watch, and a read still running at the deadline is aborted (readJob). It
 * only reads the job.
 * @param {Function} fetchFn - e.g. daFetch
 * @param {string} jobUrl
 * @param {Object} [options]
 * @param {number} [options.maxWaitMs]
 * @param {number} [options.intervalMs]
 * @param {(ms: number) => void} [options.onWait] - called with the wait before
 *   a wait for the site, and with 0 when the watch goes on
 * @returns {Promise<{state: 'done'|'ended'|'refused'|'timeout', job?: Object,
 *   status?: number, busy?: boolean, error?: string}>} `job` is the last job
 *   read; `busy`, that the last read was rate-limited; `error`, why it isn't done
 */
export async function watchAemApiJob(fetchFn, jobUrl, {
  maxWaitMs = 60000, intervalMs = 2000, onWait,
} = {}) {
  const began = apiClock.now();
  let deadline = began + maxWaitMs;
  let job;
  let busy = false;
  while (apiClock.now() < deadline) {
    let wait = intervalMs;
    busy = false;
    try {
      // eslint-disable-next-line no-await-in-loop
      const read = await readJob(fetchFn, jobUrl, deadline);
      // Still running at the deadline: the time is up.
      if (!read) break;
      const { resp } = read;
      busy = isRateLimited(resp);
      if (resp.ok) {
        ({ job } = read);
        if (JOB_DONE.includes(job.state)) return { state: 'done', job };
        if (JOB_ENDED.includes(job.state)) {
          return { state: 'ended', job, error: `The publish job was ${job.state}.` };
        }
      } else if (busy) {
        wait = retryAfterMs(resp) ?? API_PAUSE_MS;
      } else if (resp.status < 500) {
        return {
          state: 'refused', status: resp.status, job, error: `Job status check failed: ${resp.status}`,
        };
      }
    } catch { /* an unreadable job: read again after the interval */ }
    if (busy) {
      deadline = Math.min(began + API_MAX_WATCH_MS, deadline + wait);
      onWait?.(wait);
    }
    // eslint-disable-next-line no-await-in-loop
    await apiClock.sleep(wait);
    if (busy) onWait?.(0);
  }
  const error = busy ? JOB_BUSY : 'Job polling timed out or encountered an error';
  return {
    state: 'timeout', job, busy, error,
  };
}

/**
 * The publish-requests worker's message when the API host rate-limited it on a
 * Helix 6 site (503, code `rate-limited`), else null.
 * @param {number} status
 * @param {Object} [body] - the worker's JSON
 * @returns {string|null}
 */
export function workerBusyMessage(status, body) {
  if (status !== 503 || body?.code !== 'rate-limited') return null;
  return body.error || SITE_BUSY;
}

/**
 * URL of a site resource on api.aem.live, e.g. `source/drafts/page.html` or
 * `config/editor/da.json`. Helix 6 sites only.
 * @param {string} org
 * @param {string} site
 * @param {string} resource - path below the site, without a leading slash
 * @returns {string}
 */
export function aemApiUrl(org, site, resource) {
  return `${AEM_API}/${org}/sites/${site}/${resource}`;
}

/**
 * Creates a version of a source in the source bus, at the page's pace, with
 * the label as its comment (in the query, as da.live does). The server answers
 * 404 and creates nothing when the source is missing, so no source check is
 * needed first. The inboxes' "Approved & Published" version is a post-publish
 * backup of the source as it is then, not a record of the preview that went live.
 * @param {Function} fetchFn - e.g. daFetch
 * @param {string} org
 * @param {string} site
 * @param {string} sourcePath - e.g. `drafts/page.html`
 * @param {string} label
 * @returns {Promise<Response>}
 */
export function createSourceVersion(fetchFn, org, site, sourcePath, label) {
  const url = `${aemApiUrl(org, site, `source/${sourcePath}`)}/.versions?comment=${encodeURIComponent(label)}`;
  return pacedAemApiFetch(fetchFn, url, { method: 'POST' });
}

/**
 * Admin API URL for a preview or live operation on a page. Bulk operations
 * use path `/*` on admin.hlx.page but `/` (the resource root) on
 * api.aem.live, which rejects `/*`. api.aem.live paths have no ref (it works
 * on main), so for Helix 6 the ref only picks the aem.page / aem.live host.
 * @param {'preview'|'live'} operation
 * @param {{org: string, site: string, path: string, ref?: string}} page
 * @param {boolean} hlx6
 * @returns {string}
 */
export function adminUrl(operation, {
  org, site, path, ref = 'main',
}, hlx6) {
  const pathForUrl = path.startsWith('/') ? path : `/${path}`;
  return hlx6
    ? aemApiUrl(org, site, `${operation}${pathForUrl}`)
    : `${HLX_ADMIN}/${operation}/${org}/${site}/${ref}${pathForUrl}`;
}

/**
 * Whether a URL (e.g. a job link from a bulk response) points at api.aem.live,
 * which answers browsers directly, unlike admin.hlx.page.
 * @param {string} url
 * @returns {boolean}
 */
export function isAemApiUrl(url) {
  try {
    return new URL(url).origin === AEM_API;
  } catch {
    return false;
  }
}

/**
 * The worker's busy message (workerBusyMessage) from its answer. Reads a copy of
 * the body, and only on a 503.
 * @param {Response} resp
 * @returns {Promise<string|null>}
 */
export async function readWorkerBusy(resp) {
  if (resp.status !== 503) return null;
  return workerBusyMessage(503, await resp.clone().json().catch(() => null));
}
