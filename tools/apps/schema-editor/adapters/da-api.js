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
const HLX_ADMIN = 'https://admin.hlx.page';

// The SDK's fetch adds the user's token to any URL, so only known DA admins are used.
const DA_ADMINS = [
  'https://admin.da.live',
  'https://stage-admin.da.live',
  'https://admin.da.page',
  'https://stage-admin.da.page',
  'http://localhost:8787',
];

/**
 * Requests and URLs for DA content over the shell's DA SDK. Legacy DA sites use DA's admin API
 * and admin.hlx.page; Helix 6 sites use the AEM source bus (api.aem.live) for both.
 */
// eslint-disable-next-line import/prefer-default-export
export function createDaApi(sdk) {
  const connection = Promise.resolve(sdk).then(({ context, actions }) => ({
    daFetch: actions.daFetch,
    daAdmin: DA_ADMINS.includes(context?.daOrigin) ? context.daOrigin : DA_ADMINS[0],
  }));

  // Resolves to the response, or undefined when the request fails before one.
  async function request(url, opts = {}) {
    const { daFetch } = await connection;
    // As nx2 does, the AEM admin APIs get the full referrer.
    const privileged = [HLX_ADMIN, AEM_API].includes(new URL(url).origin);
    try {
      return await daFetch(url, privileged ? { ...opts, referrerPolicy: 'unsafe-url' } : opts);
    } catch {
      return undefined;
    }
  }

  // The AEM admin's ping announces a Helix 6 site. A failed ping is forgotten and sent again.
  const ping = memoRetry(async ({ org, site }) => {
    const resp = await request(`${HLX_ADMIN}/ping/${org}/${site}`);
    if (!resp?.ok) throw Object.assign(new Error('The AEM admin ping failed.'), { status: resp?.status });
    return resp.headers.has('x-api-upgrade-available');
  }, ({ org, site }) => `/${org}/${site}`);

  // A site the AEM admin doesn't know (404) is a DA one. Any other failure leaves the backend
  // unknown, so this rejects rather than guess where to read and write.
  async function isHlx6(site) {
    try {
      return await ping(site);
    } catch (error) {
      if (error.status === 404) return false;
      throw error;
    }
  }

  // The URLs that read, write and list an absolute DA path, `/{org}/{site}/...`. Rejects when the
  // site's backend is unknown (see `isHlx6`).
  async function locate(path) {
    const [, org, site, ...parts] = path.split('/');
    const sitePath = parts.length ? `/${parts.join('/')}` : '';
    const [{ daAdmin }, hlx6] = await Promise.all([connection, isHlx6({ org, site })]);
    if (hlx6) {
      const base = `${AEM_API}/${org}/sites/${site}`;
      return { hlx6, source: `${base}/source${sitePath}`, list: `${base}/source${sitePath}/` };
    }
    return { hlx6, source: `${daAdmin}/source${path}`, list: `${daAdmin}/list${path}` };
  }

  // The DA config docs of a site, org first. Helix 6 sites keep theirs in the editor config.
  // Rejects when the site's backend is unknown.
  async function configUrls({ org, site }) {
    const [{ daAdmin }, hlx6] = await Promise.all([connection, isHlx6({ org, site })]);
    if (hlx6) return [`${AEM_API}/${org}/sites/${site}/config/editor/da.json`];
    return [`${daAdmin}/config/${org}/`, `${daAdmin}/config/${org}/${site}/`];
  }

  return { request, locate, configUrls };
}
