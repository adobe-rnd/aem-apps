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
 * A record in the site's locations (core/model/locations.js): the `locations` sheet Multi-site
 * Management keeps in the site config, and which locations have their own copy of the record.
 */
import { loadSiteConfig } from './site-config.js';
import { sourceExists } from './site-files.js';
import { createRecordRepository } from './record-repository.js';
import { isSourceBus } from './version-api.js';
import { aemStatus } from './aem-admin.js';
import {
  counterparts, localeStates, localizedPaths, parseLocations,
} from '../core/model/locations.js';
import { publishState } from '../core/model/versions.js';
import { recordExt } from '../core/model/record-json.js';
import { createLimiter } from '../core/rate-limit.js';

// one per site, as AEM counts a site's requests
const limiters = new Map();
const siteLimiter = ({ org, site }) => {
  const key = `${org}/${site}`;
  if (!limiters.has(key)) limiters.set(key, createLimiter());
  return limiters.get(key);
};

/** The site's locations, or [] when it has none (or its config can't be read). */
export const siteLocations = (doc, token, request = fetch) => loadSiteConfig(doc, token, request)
  .then((cfg) => parseLocations(cfg?.locations?.data))
  .catch(() => []);

/**
 * The record in each location, as core/model/locations.js `localeStates` describes it; null when
 * the site has no locations or the record is in none of them. With `publishing`, each own copy
 * also has `publish`: Published, Previewed or Draft, from AEM's status (one request per copy).
 */
export async function readLocales({
  doc, daFetch, token, request = fetch, publishing = false,
}) {
  const located = counterparts(doc.path, await siteLocations(doc, token, request));
  if (!located.length) return null;
  const bus = await isSourceBus(daFetch, doc.org, doc.site).catch(() => false);
  const limit = siteLimiter(doc);
  const copies = await Promise.all(located.map(async ({ location, path }) => {
    const own = path === doc.path || await sourceExists(daFetch, doc, `${path}.${recordExt(bus)}`, { sourceBus: bus });
    // when each copy was saved, from EW's listing
    const edited = own ? await createRecordRepository({
      org: doc.org, site: doc.site, path, daFetch, token,
    }).lastEdited() : null;
    // paced, as EW's localization asks AEM for each page's status (a preflight and the call)
    const at = { org: doc.org, site: doc.site, path };
    const status = own && publishing
      ? await limit(() => aemStatus(daFetch, token, at, { sourceBus: bus }), { cost: 2 }) : null;
    return {
      location, path, own, edited, status,
    };
  }));
  const rows = localeStates(copies, doc.path);
  if (!publishing) return rows;
  return rows.map((row) => {
    const { own, edited, status } = copies.find((c) => c.path === row.path);
    // a status that can't be read (a refusal, a 5xx: aemStatus's `{ unauthorized }`) is left
    // out, not shown as Draft
    const known = own && status && !('unauthorized' in status);
    return known ? { ...row, publish: publishState(status, edited ?? 0) } : row;
  });
}

/**
 * A reader for resolveReferences that finds each linked record in the open record's location first,
 * then up its sources, then at the path as stored: `(path) => record | null`, with `path` set on a
 * record found elsewhere than the stored path.
 * @param {(path: string) => Promise<object|null>} recordOf the delivered records (references.js)
 * @param {Promise<object[]>|object[]} locations the site's locations
 * @param {string} recordPath the open record's path
 */
export function localizedRecords(recordOf, locations, recordPath) {
  return async (path) => {
    const candidates = localizedPaths(path, recordPath, await locations);
    // the first that is there, in order: each read only if the one before it wasn't
    return candidates.reduce((found, candidate) => found.then(async (hit) => {
      if (hit) return hit;
      const record = await recordOf(candidate);
      if (!record) return null;
      return candidate === path ? record : { ...record, path: candidate };
    }), Promise.resolve(null));
  };
}
