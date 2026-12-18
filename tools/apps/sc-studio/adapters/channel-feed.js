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
 * What a channel's preview follows: the record as the Structured Content delivery serves it
 * (so Studio can tell when a Preview or Publish landed), and the Structured Content API's index,
 * which Studio asks to reindex a path so brand-new records appear in channel queries.
 */
import { DA_SC, SC_API } from '../core/routes.js';
import { aemAdminUrl } from '../core/model/record-helpers.js';
import { isSourceBus } from './version-api.js';

/**
 * The record as served on a tier: its body, or `missing:<status>` when the delivery has none.
 * On Helix 6, when AEM last served it on the tier: its `.json` on aem.page sends no CORS headers,
 * so Studio reads the change from AEM's status, which a Preview or Publish updates. Throws if the
 * request itself fails (offline), for the caller to log.
 * @param {{ org: string, site: string, path: string }} doc
 * @param {'preview'|'live'} tier
 * @param {typeof fetch} [request] injected for tests
 * @param {string} [token] the author's, for AEM's status on Helix 6
 */
export async function readServed({ org, site, path }, tier, request = fetch, token = '') {
  if (await isSourceBus(request, org, site).catch(() => false)) {
    const url = aemAdminUrl('status', { org, site, path: `${path}.json` }, true);
    const resp = await request(url, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
    if (!resp.ok) return `missing:${resp.status}`;
    const served = (await resp.json())?.[tier];
    return `${served?.status ?? ''}:${served?.lastModified ?? ''}`;
  }
  const resp = await request(`${DA_SC}/${tier}/${org}/${site}${path}`, { cache: 'no-store' });
  return resp.ok ? resp.text() : `missing:${resp.status}`;
}

/**
 * Asks the index to take up a path again. Throws if it doesn't (`index <status>`).
 * @param {{ org: string, site: string }} site
 * @param {string} token the author's
 */
export async function reindexPath({ org, site }, token, tier, path, request = fetch) {
  const resp = await request(`${SC_API}/${tier}/${org}/${site}/query.json`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths: [path] }),
  });
  if (!resp.ok) throw new Error(`index ${resp.status}`);
}
