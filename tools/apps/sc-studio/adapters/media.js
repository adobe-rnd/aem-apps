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
/*
 * Media for a record's image fields: the upload Experience Workspace's own uploader makes. A
 * Helix 6 (Source Bus) site keeps media on its media bus, and the record keeps a path relative to
 * the page (./media_…); any other site stores the file in DA beside the record.
 */
import { AEM_API, DA_ADMIN } from '../core/routes.js';
import { isSourceBus } from './version-api.js';

/**
 * @param {(url: string, opts?: object) => Promise<Response>} daFetch
 * @param {string} fullPath where EW's uploader puts it, a DA source path `/org/site/…`
 * @param {File} file
 * @returns {Promise<Response>} DA's answer, or for the media bus a 200 whose JSON is
 *   `{ source: { contentUrl } }` (EW's shape), or the media bus's own refusal
 */
// eslint-disable-next-line import/prefer-default-export
export async function uploadMedia(daFetch, fullPath, file) {
  const [, org, site, ...rest] = fullPath.split('/');
  if (await isSourceBus(daFetch, org, site)) {
    const resp = await daFetch(`${AEM_API}/${org}/sites/${site}/media/${rest.join('/')}`, {
      method: 'POST', body: file, headers: { 'content-type': file.type || 'application/octet-stream' },
    });
    if (!resp.ok) return resp;
    const { uri } = await resp.json();
    const page = `https://main--${site}--${org}.aem.page/`;
    const contentUrl = uri?.startsWith(page) ? `./${uri.slice(page.length)}` : uri;
    return new Response(JSON.stringify({ source: { contentUrl } }), { status: 200 });
  }
  const body = new FormData();
  body.append('data', file);
  return daFetch(`${DA_ADMIN}/source${fullPath}`, { method: 'POST', body });
}
