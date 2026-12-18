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
 * The linked records a reference resolves to (core/model/references.js): each read as delivery
 * serves it on a tier (public, no sign-in), once per path. A Helix 6 (Source Bus) site keeps a
 * record as native JSON and serves it itself at `<path>.json`, which the da-sc worker doesn't
 * convert; any other site's records are read through da-sc.
 */
import { DA_SC } from '../core/routes.js';
import { isRecordPath } from '../core/model/references.js';

/** Where a record is delivered: the site's own `<path>.json` on Helix 6, else the da-sc worker. */
export function deliveryUrl({ org, site }, tier, path, sourceBus) {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return sourceBus
    ? `https://main--${site}--${org}.aem.${tier === 'live' ? 'live' : 'page'}${encoded}.json`
    : `${DA_SC}/${tier}/${org}/${site}${encoded}`;
}

/**
 * A reader of the site's delivered records for resolveReferences: `(path) => record | null`.
 * A record that isn't on the tier, or can't be read, is null (the resolve lists it as unresolved).
 * @param {{ org: string, site: string }} site
 * @param {'preview'|'live'} [tier]
 * @param {typeof fetch} [request] injected for tests
 * @param {boolean|Promise<boolean>} [sourceBus] whether the site is on Helix 6 (version-api.js)
 */
export function deliveredRecords({ org, site }, tier = 'live', request = fetch, sourceBus = false) {
  const cache = new Map();
  return (path) => {
    if (!isRecordPath(path)) return Promise.resolve(null);
    if (!cache.has(path)) {
      cache.set(path, Promise.resolve(sourceBus)
        .then((helix6) => request(deliveryUrl({ org, site }, tier, path, helix6), { cache: 'no-store' }))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null));
    }
    return cache.get(path);
  };
}
