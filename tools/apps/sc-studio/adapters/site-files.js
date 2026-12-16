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
 * A site's files in Experience Workspace (DA, or the Source Bus for a Helix 6 site): what the
 * views need to read of them. The views pass in `daFetch` (signed in) and never build these URLs.
 */
import { listUrl, sourceUrl } from '../core/model/record-helpers.js';

/**
 * A folder's listing. Never throws: a failure is `{ ok: false, status }`, with `status` null
 * when the request itself failed (offline).
 * @param {(url: string, opts?: object) => Promise<Response>} daFetch
 * @param {{ org: string, site: string }} site
 * @param {string} folder `/offers`, or '' for the site's root
 * @param {{ sourceBus?: boolean }} [options] the Source Bus's own listing, for a Helix 6 site
 * @returns {Promise<{ ok: boolean, status: number | null, body: any }>} `body` is the parsed
 *   listing when `ok`, else null
 */
export async function readListing(daFetch, site, folder, { sourceBus = false } = {}) {
  let resp;
  try {
    resp = await daFetch(listUrl(site, folder, sourceBus), { cache: 'no-store' });
  } catch {
    return { ok: false, status: null, body: null };
  }
  if (!resp.ok) return { ok: false, status: resp.status, body: null };
  try {
    return { ok: true, status: resp.status, body: await resp.json() };
  } catch {
    return { ok: false, status: resp.status, body: null }; // an answer that isn't a listing
  }
}

/**
 * A file's source, as text. Never throws: a failure is `{ ok: false, status }`, with `status`
 * null when the request itself failed (offline).
 * @param {string} file the site path with its extension, `/offers/spring.html`
 * @param {{ sourceBus?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, status: number | null, text: string | null }>}
 */
export async function readSource(daFetch, site, file, { sourceBus = false } = {}) {
  let resp;
  try {
    resp = await daFetch(sourceUrl(site, file, sourceBus), { cache: 'no-store' });
    if (!resp.ok) return { ok: false, status: resp.status, text: null };
    return { ok: true, status: resp.status, text: await resp.text() };
  } catch {
    return { ok: false, status: resp?.status ?? null, text: null };
  }
}

/** Whether the site has a source file at this path (a HEAD request, which reads no content). */
export async function sourceExists(daFetch, site, file, { sourceBus = false } = {}) {
  try {
    return (await daFetch(sourceUrl(site, file, sourceBus), { method: 'HEAD' })).ok;
  } catch {
    return false;
  }
}
