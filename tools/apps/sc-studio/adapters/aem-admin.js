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
 * AEM's admin API for a record: its status, and Preview and Publish. A Helix 6 (Source Bus) site
 * takes these on api.aem.live; the content source token goes along as AEM asks.
 */
import { aemAdminUrl } from '../core/model/record-helpers.js';
import { isSourceBus } from './version-api.js';

/**
 * One admin call on a record.
 * @param {(url: string, opts?: object) => Promise<Response>} daFetch
 * @param {string} token the author's, sent as the content source authorization
 * @param {'status'|'preview'|'live'} route
 * @param {{ org: string, site: string, path: string }} doc path without .html
 * @param {{ method?: string, sourceBus?: boolean }} [options] `sourceBus` is asked of the site
 *   unless the caller already knows it
 * @returns {Promise<Response>}
 */
export async function aemAdminRequest(daFetch, token, route, doc, { method = 'GET', sourceBus } = {}) {
  const bus = sourceBus ?? await isSourceBus(daFetch, doc.org, doc.site);
  // on Helix 6 a record is its `.json`: AEM takes a path without one for a page's `.md`
  const at = bus ? { ...doc, path: `${doc.path}.json` } : doc;
  return daFetch(aemAdminUrl(route, at, bus), {
    method, headers: { 'x-content-source-authorization': `Bearer ${token}` },
  });
}

/**
 * A record's status in AEM: `{ preview, live }` as AEM answers, `{ unauthorized: true }` when the
 * author may not see it (401, 403), `{ unauthorized: false }` for any other refusal, null when
 * the request failed.
 */
export async function aemStatus(daFetch, token, doc, options) {
  try {
    const resp = await aemAdminRequest(daFetch, token, 'status', doc, options);
    if (resp.ok) return await resp.json();
    return { unauthorized: resp.status === 401 || resp.status === 403 };
  } catch {
    return null;
  }
}
