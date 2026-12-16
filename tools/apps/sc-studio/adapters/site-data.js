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
 * The data behind the model's annotations (core/model/annotations.js reads them; the form
 * draws them, ui/form/form-fields.js): the site's published records, for reference pickers,
 * x-unique and the Outline's names, and its taxonomy sheets, for tag fields.
 *
 * Records come from the Structured Content API's live index (public). The taxonomy sheet is
 * read from DA with the author's sign-in, like the record itself: EDS serves sheets without
 * CORS headers, so the published copy can't be read from Studio's page.
 */

import { DA_ADMIN, SC_API } from '../core/routes.js';

/**
 * The records the Structured Content API has indexed for a tier ('preview' or 'live'), as its
 * query answers them. An index that can't be read is empty, so a view shows no records, not an
 * error: the index only fills once records are previewed or published.
 * @param {{ org: string, site: string }} site
 * @param {'preview'|'live'} tier
 * @param {typeof fetch} [request] injected for tests
 * @returns {Promise<object[]>}
 */
export async function tierIndex({ org, site }, tier, request = fetch) {
  try {
    const resp = await request(`${SC_API}/${tier}/${org}/${site}/query.json?limit=1000`, { cache: 'no-store' });
    return resp.ok ? ((await resp.json()).data ?? []) : [];
  } catch {
    return [];
  }
}

/** Published records of the site, by schema, from the live query index. Cached per form. */
// one load per site, shared by the pickers and the Outline's names
const indexes = new Map();
function recordIndex({ org, site }) {
  const key = `${org}/${site}`;
  return () => {
    if (!indexes.has(key)) {
      indexes.set(key, tierIndex({ org, site }, 'live').then((entries) => entries.map((d) => ({
        path: d.path, schemaName: d.metadata?.schemaName, data: d.data ?? {},
      }))));
    }
    return indexes.get(key);
  };
}

/** The site's taxonomy sheets in DA, /taxonomy (or the path the field names), once per page. */
const sheets = new Map();
export function taxonomySheet({ org, site }, daFetch, path) {
  const key = `${org}/${site}${path}`;
  if (!sheets.has(key)) {
    sheets.set(key, daFetch(`${DA_ADMIN}/source/${org}/${site}${path}.json`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => j.data ?? [])
      .catch(() => []));
  }
  return sheets.get(key);
}
/** A record's name for a picker: its first short text field. */
const nameOf = (rec) => Object.values(rec.data).find((v) => typeof v === 'string' && v && v.length < 120 && !v.startsWith('/') && !v.startsWith('http')) ?? rec.path;

const TITLE_KEYS = ['title', 'headline', 'heading', 'name'];
/** A record's title: a title-like field, else its picker name. */
const titleOf = (rec) => TITLE_KEYS.map((k) => rec.data[k]).find((v) => typeof v === 'string' && v.trim())?.trim()
  ?? nameOf(rec);

/** The site's published records ([{ path, schemaName, data }]), from its live index. */
export const publishedRecords = (doc) => recordIndex(doc)();

/** The site's published records by path, each with its title. */
export const recordNames = (doc) => recordIndex(doc)()
  .then((records) => new Map(records.map((rec) => [rec.path, titleOf(rec)])));

/**
 * A reference field's choices: the site's published records of the schemas it allows, by name,
 * as its picker lists them ({ value: path, label: "Name  ·  /path" }).
 */
export const referenceChoices = (doc, field) => recordIndex(doc)().then((all) => all
  .filter((r) => !field.schemas.length || field.schemas.includes(r.schemaName))
  .sort((x, y) => nameOf(x).localeCompare(nameOf(y)))
  .map((r) => ({ value: r.path, label: `${nameOf(r)}  ·  ${r.path}` })));
