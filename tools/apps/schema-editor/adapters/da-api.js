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
import { NOT_FOUND } from './http-status.js';
import { memoRetry } from './memo.js';

const HLX_ADMIN = 'https://admin.hlx.page';

// Every source bus request is preflighted, and a browser counts the preflight too.
const REQUEST_COST = 2;

// The site of a request to the Helix 6 API, `/{org}/{site}`: api.aem.live rate-limits per site.
function siteOf(url) {
  const { origin, pathname } = new URL(url);
  if (origin !== AEM_API) return undefined;
  const [, org, sites, site] = pathname.split('/');
  return sites === 'sites' && org && site ? `/${org}/${site}` : undefined;
}

/**
 * `rateLimit`: nx2's utils/rate-limit.js (`{ createLimiter, withRetry }`), or a promise of it.
 * It paces the requests of each Helix 6 site, waits out a 429 (or the TypeError of a rejected
 * preflight) and retries. Without it (or when it doesn't load), requests aren't paced.
 */
// eslint-disable-next-line import/prefer-default-export
export function createDaApi(sdk, { rateLimit } = {}) {
  const connection = Promise.resolve(sdk).then(({ actions }) => ({ daFetch: actions.daFetch }));
  const limits = Promise.resolve(rateLimit).catch(() => undefined);
  const limiters = new Map();

  async function paced(url, send) {
    const site = siteOf(url);
    const nx = site && await limits;
    if (!nx) return send();
    if (!limiters.has(site)) limiters.set(site, nx.createLimiter());
    return nx.withRetry(send, { limit: limiters.get(site), cost: REQUEST_COST });
  }

  // Resolves to the response, or undefined when the request fails before one.
  async function request(url, opts = {}) {
    const { daFetch } = await connection;
    // As nx2 does, the AEM admin APIs get the full referrer.
    const privileged = [HLX_ADMIN, AEM_API].includes(new URL(url).origin);
    const send = () => daFetch(url, privileged ? { ...opts, referrerPolicy: 'unsafe-url' } : opts);
    try {
      return await paced(url, send);
    } catch {
      return undefined;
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
