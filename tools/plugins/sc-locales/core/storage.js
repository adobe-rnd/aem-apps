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
 * Where a site's records live, and how they are read and written: pure, no I/O. A record is
 * `<path>.html` in DA (the SC SDK's HTML), or `<path>.json` on a Helix 6 site (the Source Bus,
 * api.aem.live). Ported from SC Studio (AEMXSC/sc-studio core/model/record-helpers.js,
 * record-json.js, metadata-schema.js, schema-html.js and versions.js), as far as Locales uses them.
 */

export const DA_ADMIN = 'https://admin.da.live';
export const AEM_ADMIN = 'https://admin.hlx.page';
export const AEM_API = 'https://api.aem.live';
export const DA_TRANSLATE = 'https://translate.da.live';

/** Multi-site Management, which rolls out and translates whole folders. */
export const msmAppUrl = (org, site) => `https://da.live/app/adobe-rnd/aem-apps/tools/apps/msm-next/msm-next?ref=msm-next#/${org}/${site}`;

/** A record's source file: `json` on Helix 6, `html` elsewhere. */
export const recordExt = (sourceBus) => (sourceBus ? 'json' : 'html');

/** A file's source URL; `file` is a site path with its extension. */
export function sourceUrl({ org, site }, file, sourceBus) {
  return sourceBus
    ? `${AEM_API}/${org}/sites/${site}/source${file}`
    : `${DA_ADMIN}/source/${org}/${site}${file}`;
}

/** A folder's listing URL; `folder` is `/offers`, or '' for the site's root. */
export function listUrl({ org, site }, folder, sourceBus) {
  return sourceBus
    ? `${AEM_API}/${org}/sites/${site}/source${folder}/`
    : `${DA_ADMIN}/list/${org}/${site}${folder}`;
}

/**
 * AEM's admin URL for a route on a document (`path` without extension). On Helix 6 a record is
 * addressed with its `.json`; a normal `page` (and a DA site's documents) without one.
 */
export function aemAdminUrl(route, { org, site, path }, sourceBus, page = false) {
  if (!sourceBus) return `${AEM_ADMIN}/${route}/${org}/${site}/main${path}`;
  return `${AEM_API}/${org}/sites/${site}/${route}${path}${page ? '' : '.json'}`;
}

/** The URL that saves a version of a document before it is replaced. */
export function versionUrl({ org, site }, path, sourceBus, label, page = false) {
  if (!sourceBus) return `${DA_ADMIN}/versionsource/${org}/${site}${path}.html`;
  const url = new URL(`${AEM_API}/${org}/sites/${site}/source${path}.${page ? 'html' : 'json'}/.versions`);
  if (label) url.searchParams.set('comment', label);
  return url.toString();
}

/** When a record was last saved (ms), from its folder's listing; undefined if not listed. */
export function lastModifiedOf(listing, path, ext = 'html') {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const items = Array.isArray(listing) ? listing : [];
  return items.find((i) => i.name === name && i.ext === ext)?.lastModified;
}

const LOCALE_COLUMNS = ['path', 'language', 'label', 'source', 'actions', 'missingPages'];

const sheetJson = (data) => JSON.stringify({
  total: data.length, limit: data.length, offset: 0, data, ':type': 'sheet',
});

/**
 * The `locations` sheet's rows as a published sheet (`/locations.json`), for clients that can't
 * read the site config. Rows without a language are left out, as they aren't locations.
 */
export function localesSheetJson(rows) {
  const data = (Array.isArray(rows) ? rows : [])
    .filter((r) => typeof r?.language === 'string' && r.language.trim())
    .map((r) => Object.fromEntries(LOCALE_COLUMNS.map((c) => [c, String(r[c] ?? '').trim()])));
  return sheetJson(data);
}

/**
 * The copies of the root page `page` that are previewed or published, one row each: a copy that
 * is neither, or whose AEM status can't be read, is left out, so a reader never offers it.
 * @param {string} page the root location's path of the record (`/en/a`)
 * @param {object[]} rows readLocales rows
 */
export function localeStatusRows(page, rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r.state === 'own' && r.publish?.some((s) => !s.label.startsWith('Not ')))
    .map((r) => ({
      page,
      language: r.language,
      label: r.label,
      copy: r.path,
      preview: r.publish[0].label,
      publish: r.publish[1].label,
    }));
}

/**
 * The site-wide locale status sheet (`/locale-status.json`): the rows `existing` already has,
 * with those of `page` replaced by its current ones (localeStatusRows).
 */
export function localeStatusSheetJson(existing, page, rows) {
  const kept = (Array.isArray(existing) ? existing : []).filter((r) => r && r.page !== page);
  return sheetJson([...kept, ...localeStatusRows(page, rows)]);
}

/** Independent preview and publication badges, including copies older than the latest changes. */
export function publishStates(status, edited) {
  const time = (s) => Date.parse(s?.lastModified ?? '') || 0;
  const [previewed, published] = [time(status?.preview), time(status?.live)];
  return [
    [previewed, edited, 'Previewed', 'Not previewed'],
    [published, Math.max(edited || 0, previewed), 'Published', 'Not published'],
  ].map(([timestamp, latest, label, missing]) => {
    if (!timestamp) return { label: missing, tone: 'muted' };
    if (latest && timestamp < latest) return { label: `${label} (out of date)`, tone: 'warn' };
    return { label, tone: 'ok' };
  });
}

/**
 * What clicking a delivery badge does. `kind` is `preview` or `publish`; `label` the badge's. A
 * badge that isn't current (not done, or out of date) does it; a current one undoes it
 * (`unpreview`, `unpublish`), which the panel asks about first.
 * @returns {{ action: string, undo: boolean }}
 */
export function deliveryAction(kind, label) {
  const current = label === (kind === 'preview' ? 'Previewed' : 'Published');
  return current ? { action: `un${kind}`, undo: true } : { action: kind, undo: false };
}

/* Records as JSON (Helix 6) */

function pruneEmpty(value) {
  if (Array.isArray(value)) {
    const items = value.map(pruneEmpty).filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .map(([key, entry]) => [key, pruneEmpty(entry)])
      .filter(([, entry]) => entry !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}

/** A record's `.json` text, as the structured content editor writes it: no empty data values. */
export function recordJson({ metadata, data }) {
  return JSON.stringify({ metadata, data: pruneEmpty(data) ?? {} });
}

/** A record from its `.json` text; throws when it isn't one. */
export function parseRecordJson(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('This record isn\'t valid JSON.');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error('This file isn\'t a structured content record.');
  }
  return json;
}

/* Models */

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
};

const decodeEntities = (text) => text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
  if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? match;
  const code = entity[1].toLowerCase() === 'x'
    ? parseInt(entity.slice(2), 16)
    : parseInt(entity.slice(1), 10);
  return Number.isNaN(code) || code > 0x10ffff ? match : String.fromCodePoint(code);
});

/** The JSON text of a model kept as an `.html` document: its first `<code>` block. */
export function codeBlockText(html) {
  const match = /<code\b[^>]*>([\s\S]*?)<\/code>/i.exec(html ?? '');
  return match ? decodeEntities(match[1].replace(/<[^>]+>/g, '')) : '';
}

const METADATA_REF = 'https://headless.adobe.net/schemas/shared/metadata/versions/';
const defName = (ref) => (typeof ref === 'string' && ref.startsWith('#/$defs/') ? ref.slice('#/$defs/'.length) : null);
const annotationsOf = (schema) => Object.fromEntries(Object.entries(schema).filter(([k]) => k.startsWith('x-')));

/**
 * A model as its data schema: a document schema (the Structured Content standard, with
 * `metadata` and `data`) is unwrapped to its data's fields, keeping `$defs` and x- annotations.
 */
export function dataSchemaOf(schema) {
  const ref = schema?.properties?.metadata?.$ref;
  if (typeof ref !== 'string' || !ref.startsWith(METADATA_REF)) return schema;
  const { properties: { data }, $defs, title } = schema;
  const target = defName(data?.$ref) && $defs?.[defName(data.$ref)];
  const body = target ? { ...target, ...(data.title && { title: data.title }) } : data;
  return {
    ...(schema.$schema && { $schema: schema.$schema }),
    ...body,
    title: title ?? body?.title,
    ...($defs && { $defs }),
    ...annotationsOf(schema),
  };
}
