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
import { memoRetry } from './memo.js';

const AEM_API = 'https://api.aem.live';
const HLX_ADMIN = 'https://admin.hlx.page'; // LEGACY(step 1): the ping — see compatibility-and-retirement.md

// eslint-disable-next-line import/prefer-default-export
export function createDaApi(sdk) {
  const connection = Promise.resolve(sdk).then(({ actions }) => ({ daFetch: actions.daFetch }));

  // Resolves to the response, or undefined when the request fails before one.
  async function request(url, opts = {}) {
    const { daFetch } = await connection;
    // As nx2 does, the AEM admin APIs get the full referrer.
    // LEGACY(step 1): `HLX_ADMIN` goes with the ping — see compatibility-and-retirement.md
    const privileged = [HLX_ADMIN, AEM_API].includes(new URL(url).origin);
    try {
      return await daFetch(url, privileged ? { ...opts, referrerPolicy: 'unsafe-url' } : opts);
    } catch {
      return undefined;
    }
  }

  // LEGACY(step 1): the ping and `isHlx6`; after step 1 every site is Helix 6 — see
  // compatibility-and-retirement.md
  // The AEM admin's ping announces a Helix 6 site. A failed ping is forgotten and sent again.
  const ping = memoRetry(async ({ org, site }) => {
    const resp = await request(`${HLX_ADMIN}/ping/${org}/${site}`);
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
      if (error.status === 404) return false;
      throw error;
    }
  }

  return { request, isHlx6 }; // LEGACY(step 1): `isHlx6` — see compatibility-and-retirement.md
}
