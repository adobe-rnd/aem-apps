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
import { AEM_API } from './hosts.js';
import { NOT_FOUND, TOO_MANY_REQUESTS } from './http-status.js';
import { memoRetry } from './memo.js';
import { isRateLimited, pacedAemApiFetch } from '../../../shared/hlx6.js';

const HLX_ADMIN = 'https://admin.hlx.page';

// eslint-disable-next-line import/prefer-default-export
export function createDaApi(sdk, { onPause } = {}) {
  const connection = Promise.resolve(sdk).then(({ actions }) => ({ daFetch: actions.daFetch }));
  const waiting = new Set();

  // Resolves to the response, or undefined when the request fails before one. On Helix 6 a
  // failed read is the site refusing its preflight (busy, 429), unless the browser is offline.
  // A failed write may still have been saved, so it stays a failure without a response.
  async function request(url, opts = {}) {
    const { daFetch } = await connection;
    // As nx2 does, the AEM admin APIs get the full referrer.
    const { origin, pathname } = new URL(url);
    const privileged = [HLX_ADMIN, AEM_API].includes(origin);
    const options = privileged ? { ...opts, referrerPolicy: 'unsafe-url' } : opts;
    const sourceBus = origin === AEM_API && /^\/[^/]+\/sites\/[^/]+\//.test(pathname);
    const pending = {};
    const onWait = (ms) => {
      if (!ms) {
        waiting.delete(pending);
      } else {
        const notify = waiting.size === 0;
        waiting.add(pending);
        if (notify) onPause?.();
      }
    };
    try {
      if (!sourceBus) return await daFetch(url, options);
      const response = await pacedAemApiFetch(daFetch, url, options, { onWait });
      // daFetch hides failed fetches (refused preflights included) in synthetic 500s.
      if (!isRateLimited(response) || response.status === TOO_MANY_REQUESTS) return response;
      const read = ['GET', 'HEAD'].includes((options.method || 'GET').toUpperCase());
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      return read && !offline ? new Response(null, { status: TOO_MANY_REQUESTS }) : undefined;
    } catch {
      return undefined;
    } finally {
      waiting.delete(pending);
    }
  }

  // The AEM admin's ping announces a Helix 6 site. A failed ping is forgotten and sent again.
  const ping = memoRetry(async ({ org, site }) => {
    const resp = await request(`${HLX_ADMIN}/ping/${encodeURIComponent(org)}/${encodeURIComponent(site)}`);
    if (!resp?.ok) throw Object.assign(new Error('The AEM admin ping failed.'), { status: resp?.status });
    return resp.headers.has('x-api-upgrade-available');
  }, ({ org, site }) => `/${org}/${site}`);

  // A site the AEM admin doesn't know (404) is a legacy (DA) one. Any other failure leaves the
  // backend unknown, so this rejects rather than guess where to read and write. Only the storage
  // switch (storage.js) calls it.
  async function isHlx6(site) {
    try {
      return await ping(site);
    } catch (error) {
      if (error.status === NOT_FOUND) return false;
      throw error;
    }
  }

  return { request, isHlx6 };
}
