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
 * Pure helpers for record mode's Versions and References views (no DOM, no network), so they can be
 * unit tested: ui/versions/controller.js and ui/references/references.js import the SDK from
 * da.live, and version-api.js reads from the network.
 */

import { AEM_ADMIN, AEM_API, DA_ADMIN } from '../routes.js';

/** DA's version list as rows, newest first: saved versions (with a copy) and plain edits. */
export function versionRows(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .filter((v) => Number.isFinite(v?.timestamp))
    .filter((v) => !v.url || (!seen.has(v.url) && seen.add(v.url)))
    .sort((a, b) => b.timestamp - a.timestamp)
    .map((v) => {
      const users = (v.users ?? []).filter((u) => u?.email);
      return {
        at: v.timestamp,
        // as Experience Workspace shows them: an agent's edits are marked (da-live `formatUser`)
        by: users.map((u) => (u.isAgentic ? `${u.email} (agent)` : u.email)).join(', '),
        emails: users.map((u) => u.email),
        label: v.label ?? '',
        url: v.url ?? '',
      };
    });
}

/**
 * The Source Bus's versions (`.versions`, snapshots by ULID) and history (`.history` entries,
 * which name the snapshot they made, if any) as DA's version list, so the same rows and counts
 * apply to both backends. Snapshots without a history entry are listed on their own.
 * @param {object[]} snapshots `{ version, 'version-date', 'version-by', 'version-comment' }`
 * @param {object[]} entries `{ timestamp, users: string[], snapshot? }`
 * @param {string} base the `.versions` URL a snapshot's copy is read from
 */
export function sourceBusVersions(snapshots, entries, base) {
  const snaps = (Array.isArray(snapshots) ? snapshots : []).filter((v) => v?.version);
  const byId = new Map(snaps.map((v) => [v.version, v]));
  const asEntry = (v, extra = {}) => ({
    timestamp: Date.parse(v['version-date'] ?? v['doc-last-modified']),
    users: [v['version-by'] ?? v['doc-last-modified-by']].filter(Boolean).map((email) => ({ email })),
    label: v['version-comment'] ?? '',
    url: `${base}/${v.version}`,
    ...extra,
  });
  const used = new Set();
  const history = (Array.isArray(entries) ? entries : []).map((e) => {
    const users = (e.users ?? []).map((email) => ({ email }));
    const snap = byId.get(e.snapshot);
    if (!snap) return { timestamp: e.timestamp, users };
    used.add(snap.version);
    return asEntry(snap, {
      timestamp: e.timestamp,
      users: users.length ? users : asEntry(snap).users,
    });
  });
  return [...history, ...snaps.filter((v) => !used.has(v.version)).map((v) => asEntry(v))];
}

/**
 * AEM's admin URL for a record's status, preview or live. Source Bus (Helix 6) sites take
 * these on api.aem.live: admin.hlx.page answers their preview and live with a 404.
 * @param {'status'|'preview'|'live'} route
 * @param {{ org: string, site: string, path: string }} doc path without .html
 * @param {boolean} sourceBus
 */
export function aemAdminUrl(route, { org, site, path }, sourceBus) {
  return sourceBus
    ? `${AEM_API}/${org}/sites/${site}/${route}${path}`
    : `${AEM_ADMIN}/${route}/${org}/${site}/main${path}`;
}

/**
 * The URL of a folder's listing: DA's list, or the Source Bus's own for a Helix 6 site.
 * @param {{ org: string, site: string }} site
 * @param {string} folder `/offers`, or '' for the site's root
 * @param {boolean} sourceBus
 */
export function listUrl({ org, site }, folder, sourceBus) {
  return sourceBus
    ? `${AEM_API}/${org}/sites/${site}/source${folder}/`
    : `${DA_ADMIN}/list/${org}/${site}${folder}`;
}

/**
 * The URL of a file's source: DA's, or the Source Bus's for a Helix 6 site.
 * @param {{ org: string, site: string }} site
 * @param {string} file the site path with its extension, `/offers/spring.html`
 * @param {boolean} sourceBus
 */
export function sourceUrl({ org, site }, file, sourceBus) {
  return sourceBus
    ? `${AEM_API}/${org}/sites/${site}/source${file}`
    : `${DA_ADMIN}/source/${org}/${site}${file}`;
}

/**
 * When Experience Workspace last saved a record (ms), from DA's listing of its folder:
 * undefined if the listing doesn't have it.
 * @param {object[]} listing DA's list of the record's folder
 * @param {string} path the record's path, without its extension
 * @param {string} [ext] the record's file extension (record-json.js `recordExt`)
 */
export function lastModifiedOf(listing, path, ext = 'html') {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return (Array.isArray(listing) ? listing : [])
    .find((i) => i.name === name && i.ext === ext)?.lastModified;
}

/** The top-level fields that differ between two records' data: key, then, now. */
export function changedFields(then, now) {
  const keys = [...new Set([...Object.keys(then ?? {}), ...Object.keys(now ?? {})])];
  const show = (v) => {
    if (v === undefined) return '';
    return typeof v === 'string' ? v : JSON.stringify(v);
  };
  return keys
    .filter((k) => JSON.stringify(then?.[k]) !== JSON.stringify(now?.[k]))
    .map((k) => ({ key: k, then: show(then?.[k]), now: show(now?.[k]) }));
}

/** Every string in a value (a record's data), however deep. */
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => strings(v, out));
  return out;
}

/**
 * A record's name to show: its document title, unless DA left that as the file name (as it does
 * for a record created without one); else its title, name, headline, heading or label field;
 * else the file name.
 */
export function recordTitle(json, fileName = '') {
  const { metadata = {}, data = {} } = json ?? {};
  const own = typeof metadata.title === 'string' ? metadata.title.trim() : '';
  if (own && own.toLowerCase() !== String(fileName).toLowerCase()) return own;
  return ['title', 'name', 'headline', 'heading', 'label'].map((k) => data[k])
    .find((v) => typeof v === 'string' && v.trim())?.trim() || own || fileName;
}

const nameOf = (r) => recordTitle(r, String(r?.path ?? '').split('/').pop());

/**
 * Records that use `path` and records `data` uses, from index entries (records only: each
 * has metadata.schemaName). One entry per path, the first tier's copy winning.
 */
export function references(entries, path, data) {
  const records = new Map();
  entries.filter((e) => e?.metadata?.schemaName && typeof e.path === 'string' && !e.path.startsWith('/.'))
    .forEach((e) => { if (!records.has(e.path)) records.set(e.path, e); });
  const usedBy = [...records.values()]
    .filter((r) => r.path !== path && strings(r.data).includes(path));
  const mine = new Set(strings(data));
  const uses = [...records.values()].filter((r) => r.path !== path && mine.has(r.path));
  const row = (r) => ({ path: r.path, name: nameOf(r), model: r.metadata.schemaName });
  return { usedBy: usedBy.map(row), uses: uses.map(row) };
}

/**
 * A file name from what the author typed, as Experience Workspace's New makes one (da-live
 * blocks/shared/utils.js `sanitizeName`): letters and digits, a hyphen for anything else, lower
 * case; here without hyphens at either end.
 */
export const fileName = (text) => String(text ?? '').replaceAll(/[^a-zA-Z0-9]/g, '-')
  .replaceAll(/-+/g, '-').toLowerCase()
  .replace(/^-|-$/g, '');

/**
 * The other records in a folder listing: files of the records' extension only (record-json.js
 * `recordExt`), by name.
 */
export function siblings(listing, folder, ext = 'html') {
  return (Array.isArray(listing) ? listing : [])
    .filter((item) => item?.ext === ext && typeof item.name === 'string')
    .map((item) => ({ name: item.name, path: `${folder}/${item.name}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
