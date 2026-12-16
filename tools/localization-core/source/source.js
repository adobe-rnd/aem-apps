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
import { messageOf } from '../result.js';
import createBackendDetector from './backend.js';
import createTransport from './transport.js';

const DEFAULT_ORIGIN = 'https://admin.da.live';
const HELIX6_ORIGIN = 'https://api.aem.live';
const MIME = { html: 'text/html', json: 'application/json' };

function daError(what, path, detail, status) {
  const message = `could not ${what} ${path} (${detail})`;
  const error = { code: 'da-error', message };
  if (status !== undefined) error.status = status;
  return { error };
}

function target(deps, backend, org, site, path) {
  if (backend === 'helix6') {
    return `${HELIX6_ORIGIN}/${org}/sites/${site}/source${path}`;
  }
  return `${deps.daOrigin ?? DEFAULT_ORIGIN}/source/${org}/${site}${path}`;
}

function writeInit(backend, content, fileType) {
  if (backend === 'helix6') {
    return { method: 'POST', headers: { 'Content-Type': MIME[fileType] }, body: content };
  }
  const body = new FormData();
  body.append('data', new Blob([content], { type: MIME[fileType] }));
  return { method: 'PUT', body };
}

/**
 * Creates a backend-aware DA source client. Helix 5 sites use admin.da.live, Helix 6 sites
 * the api.aem.live Source Bus. The backend is detected with the admin ping unless
 * `deps.backend` is set to 'helix5' | 'helix6' or a function `(org, site) => backend`.
 * @param {object} deps
 * @param {Function} deps.fetch DA-authenticated fetch.
 * @param {Function} [deps.publicFetch] Unauthenticated fetch for the ping.
 * @param {string|Function} [deps.backend] Backend override.
 * @param {Function} [deps.sleep] Waits for a number of milliseconds. Defaults to setTimeout.
 * @param {{ now: Function }} [deps.clock] Defaults to Date.now.
 * @param {string} [deps.daOrigin] Helix 5 origin. Defaults to https://admin.da.live.
 */
export default function createSource(deps) {
  const transport = createTransport(deps);
  const detect = createBackendDetector(deps, transport);

  async function request(org, site, path, what, build) {
    const found = await detect(org, site);
    if (found.error) return found;
    const { backend } = found;
    const url = target(deps, backend, org, site, path);
    const init = build(backend);
    try {
      const resp = await transport.request(org, site, deps.fetch, url, init);
      return { resp };
    } catch (e) {
      return daError(what, path, messageOf(e));
    }
  }

  return {
    backend: async (org, site) => {
      const found = await detect(org, site);
      return found.error ? found : { backend: found.backend };
    },

    /**
     * Reads a file as text; `{ text: null }` when it does not exist.
     * @returns {Promise<{ text: string|null }|{ error: object }>}
     */
    async read(org, site, path) {
      const { resp, error } = await request(org, site, path, 'read', () => undefined);
      if (error) return { error };
      if (resp.status === 404) return { text: null };
      if (!resp.ok) return daError('read', path, resp.status, resp.status);
      return { text: await resp.text() };
    },

    /**
     * Saves a file.
     * @returns {Promise<{ ok: true, status: number }|{ error: object }>}
     */
    async write(org, site, path, content, fileType) {
      const { resp, error } = await request(
        org,
        site,
        path,
        'save',
        (backend) => writeInit(backend, content, fileType),
      );
      if (error) return { error };
      if (!resp.ok) return daError('save', path, resp.status, resp.status);
      return { ok: true, status: resp.status };
    },
  };
}
