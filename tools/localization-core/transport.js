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
const MAX_RETRIES = 3;
const MAX_WAIT_S = 60;
const SPACING_MS = 125;
const MAX_IN_FLIGHT = 4;

const defaultSleep = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

function retryAfterMs(resp, attempt) {
  const header = resp?.headers?.get('retry-after');
  const seconds = Number(header);
  if (header && Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds, MAX_WAIT_S) * 1000;
  }
  return 1000 * 2 ** attempt;
}

/**
 * Creates a transport that throttles and retries requests per org/site: one start every
 * 125 ms, at most 4 in flight, and up to 3 retries of a 429 or a thrown network error
 * (waiting Retry-After seconds, capped at 60, or 1 s, 2 s, 4 s). A 429 pauses the whole
 * queue of its site. Returns the last response, or throws the last network error.
 * @param {object} [options]
 * @param {{ now: Function }} [options.clock] Defaults to Date.now.
 * @param {Function} [options.sleep] (ms) => Promise. Defaults to setTimeout.
 * @returns {{ request: Function }} `request(org, site, fetch, url, init)`
 */
export default function createTransport({ clock, sleep } = {}) {
  const now = () => (clock ? clock.now() : Date.now());
  const wait = sleep ?? defaultSleep;
  const sites = new Map();

  function siteState(key) {
    if (!sites.has(key)) {
      sites.set(key, {
        nextAt: 0, pausedUntil: 0, inflight: 0, gate: Promise.resolve(), idle: [],
      });
    }
    return sites.get(key);
  }

  async function takeSlot(state) {
    while (state.inflight >= MAX_IN_FLIGHT) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        state.idle.push(resolve);
      });
    }
    let start = Math.max(now(), state.nextAt, state.pausedUntil);
    for (;;) {
      if (start > now()) {
        // eslint-disable-next-line no-await-in-loop
        await wait(start - now());
      }
      if (state.pausedUntil <= start) break;
      start = state.pausedUntil;
    }
    state.nextAt = Math.max(start, now()) + SPACING_MS;
    state.inflight += 1;
  }

  function acquire(state) {
    const slot = state.gate.then(() => takeSlot(state));
    state.gate = slot.catch(() => {});
    return slot;
  }

  function release(state) {
    state.inflight -= 1;
    const next = state.idle.shift();
    if (next) next();
  }

  async function attempt(state, fetchFn, url, init, tries) {
    await acquire(state);
    try {
      const resp = await fetchFn(url, init);
      if (resp.status === 429) {
        state.pausedUntil = Math.max(state.pausedUntil, now() + retryAfterMs(resp, tries));
      }
      return { resp };
    } catch (failure) {
      return { failure };
    } finally {
      release(state);
    }
  }

  async function request(org, site, fetchFn, url, init, tries = 0) {
    const state = siteState(`${org}/${site}`);
    const { resp, failure } = await attempt(state, fetchFn, url, init, tries);
    if (resp && resp.status !== 429) return resp;
    if (tries >= MAX_RETRIES) {
      if (failure) throw failure;
      return resp;
    }
    if (!resp) await wait(retryAfterMs(resp, tries));
    return request(org, site, fetchFn, url, init, tries + 1);
  }

  return { request };
}
