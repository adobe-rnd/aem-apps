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
import { aemApiUrl, pacedAemApiFetch, pingBackend } from '../../shared/hlx6.js';

const DA_ORIGIN = 'https://admin.da.live';
const MIME = { html: 'text/html', json: 'application/json' };

const daError = (what, path, detail, status) => ({
  error: {
    code: 'da-error',
    message: `could not ${what} ${path} (${detail})`,
    ...(status === undefined ? {} : { status }),
  },
});

function writeInit(backend, content, fileType) {
  if (backend === 'helix6') {
    return { method: 'POST', headers: { 'Content-Type': MIME[fileType] }, body: content };
  }
  const body = new FormData();
  body.append('data', new Blob([content], { type: MIME[fileType] }));
  return { method: 'PUT', body };
}

export default function createSource({
  fetch, publicFetch = (url, init) => window.fetch(url, init),
}) {
  async function backend(org, site) {
    const found = await pingBackend(org, site, publicFetch);
    if (!found) {
      return { error: { code: 'backend-unknown', message: `could not detect the backend of ${org}/${site} (admin ping failed)` } };
    }
    return { backend: found === 'hlx6' ? 'helix6' : 'helix5' };
  }

  async function send(org, site, path, what, init) {
    const found = await backend(org, site);
    if (found.error) return found;
    try {
      if (found.backend === 'helix6') {
        const url = aemApiUrl(org, site, `source${path}`);
        return { resp: await pacedAemApiFetch(fetch, url, init?.(found.backend)) };
      }
      const url = `${DA_ORIGIN}/source/${org}/${site}${path}`;
      return { resp: await fetch(url, init?.(found.backend)) };
    } catch (e) {
      return daError(what, path, e.message);
    }
  }

  return {
    backend,
    async read(org, site, path) {
      const { resp, error } = await send(org, site, path, 'read');
      if (error) return { error };
      if (resp.status === 404) return { text: null };
      if (!resp.ok) return daError('read', path, resp.status, resp.status);
      return { text: await resp.text() };
    },
    async write(org, site, path, content, fileType) {
      const init = (found) => writeInit(found, content, fileType);
      const { resp, error } = await send(org, site, path, 'save', init);
      if (error) return { error };
      if (!resp.ok) return daError('save', path, resp.status, resp.status);
      return { ok: true, status: resp.status };
    },
  };
}
