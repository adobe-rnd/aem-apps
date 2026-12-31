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
 * The record's copies in the site's locations, and translating one into another, over a site
 * API (site/api.js). Ported from SC Studio (AEMXSC/sc-studio adapters/locales.js and
 * adapters/translate.js, by Courtney Remekie).
 */
import {
  counterparts, localeStates, locationOf, parseLocations, sourceChain,
} from '../core/locations.js';
import { googleLang, textId, translationBatches } from '../core/translation-request.js';
import { translatableTexts, withTranslations } from '../core/translation-rules.js';
import { createLimiter } from '../core/rate-limit.js';
import { parsePage } from '../core/page-rules.js';
import {
  localeStatusRows, localeStatusSheetJson, localesSheetJson, publishStates,
} from '../core/storage.js';

/** The site's locations; [] when it has none or its config can't be read. */
export const siteLocations = (api) => api.locationRows().then(parseLocations).catch(() => []);

/**
 * One row per location for the record at `path` (localeStates), with its delivery states where
 * AEM's status can be read; null when the record is in no location.
 */
export async function readLocales(api, path, { limit = createLimiter() } = {}) {
  const located = counterparts(path, await siteLocations(api));
  if (!located.length) return null;
  const copies = await Promise.all(located.map(async ({ location, path: at }) => {
    const own = at === path || await api.exists(at).catch(() => false);
    const edited = own ? await api.lastEdited(at) : null;
    // paced, as AEM counts a site's requests (a preflight and the call)
    const status = own ? await limit(() => api.status(at), { cost: 2 }) : null;
    return {
      location, path: at, own, edited, status,
    };
  }));
  return localeStates(copies, path).map((row) => {
    const { own, edited, status } = copies.find((c) => c.path === row.path);
    // A status that can't be read is left out, not shown as unpreviewed or unpublished.
    return own && status ? { ...row, publish: publishStates(status, edited ?? 0) } : row;
  });
}

/**
 * Publishes the site's locations as `/locations.json`, so apps that can't read the site config
 * (such as the Structured Content app) know which languages exist, and the previewed or
 * published copies of the record at `path` as rows of `/locale-status.json`, keyed by the page
 * in the root location (`/en/a`) and replacing that page's earlier rows.
 * `{ ok, count, page, shown }` or `{ ok: false, error }`.
 */
export async function publishLocales(api, path, { limit = createLimiter() } = {}) {
  try {
    const rows = await api.locationRows();
    const json = localesSheetJson(rows);
    const count = JSON.parse(json).data.length;
    if (!count) return { ok: false, error: 'The site has no locations to publish.' };
    const copies = await readLocales(api, path, { limit });
    if (!copies) return { ok: false, error: 'This record isn\'t in any of the site\'s locations.' };
    const locations = parseLocations(rows);
    const root = sourceChain(locationOf(path, locations), locations).at(-1);
    const page = counterparts(path, locations).find((c) => c.location === root).path;
    // read just before writing, so another author's rows are kept
    const existing = await api.readSheet('/locale-status');
    const list = await api.publishSheet('/locations', json);
    if (!list.ok) return list;
    const out = await api.publishSheet('/locale-status', localeStatusSheetJson(existing, page, copies));
    return out.ok ? {
      ok: true, count, page, shown: localeStatusRows(page, copies).length,
    } : out;
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

// the service may add spaces around a text: keep the source's own at each end instead
const edges = (source, text) => `${source.match(/^\s*/)[0]}${text.trim()}${source.match(/\s*$/)[0]}`;

async function translateTexts(api, texts, { from, to, parseHtml }) {
  const translated = await translationBatches(texts).reduce(async (done, html) => (
    (await done) + await api.translateHtml(html, googleLang(from), googleLang(to))
  ), Promise.resolve(''));
  const page = parseHtml(`<body>${translated}</body>`);
  return texts.map((t, i) => {
    const el = page.getElementById(textId(i));
    if (!el) throw new Error('The translation service didn\'t return every field.');
    if (t.rich) return { ...t, text: edges(t.text, el.innerHTML) };
    el.querySelectorAll('br').forEach((br) => br.replaceWith(page.createTextNode('\n')));
    return { ...t, text: edges(t.text, el.textContent) };
  });
}

/**
 * Translates the record at `from.path` into the copy at `to.path`. A new copy is only made
 * where there is none; with `overwrite`, the copy's current version is saved first, and nothing
 * is replaced if that fails. The result is `{ ok, path, invalid }` (fields that break the
 * model's rules once translated) or `{ ok: false, error }`.
 */
export async function translateRecord(api, {
  from, to, overwrite = false, parseHtml = (html) => new DOMParser().parseFromString(html, 'text/html'),
}) {
  try {
    if (overwrite) {
      if (!await api.createVersion(to.path, `Before translating from ${from.path}`)) {
        return { ok: false, error: `Couldn't save a version of ${to.path} first, so it wasn't replaced.` };
      }
    } else if (await api.exists(to.path)) {
      return { ok: false, error: `${to.path} already has its own copy.` };
    }
    const original = await api.loadRecord(from.path);
    const schema = await api.loadSchema(original?.metadata?.schemaName);
    const texts = translatableTexts(original, schema);
    const translated = texts.length
      ? await translateTexts(api, texts, { from: from.language, to: to.language, parseHtml })
      : [];
    const normalized = await api.normalize(schema, withTranslations(original, translated));
    const { document, model, validation } = normalized;
    const saved = await api.saveRecord(to.path, document, model);
    if (!saved.ok) return { ok: false, error: `Couldn't save ${to.path} (${saved.status}).` };
    return { ok: true, path: to.path, invalid: Object.keys(validation?.errors ?? {}) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/**
 * Translates the normal page at `from.path` into the page at `to.path`, text by text (see
 * core/page-rules.js), over the pages API (`api.pages`). Like translateRecord: a new page is only
 * made where there is none; with `overwrite`, the page's current version is saved first. The
 * result is `{ ok, path, invalid: [] }` or `{ ok: false, error }`.
 */
export async function translatePage(api, {
  from, to, overwrite = false, parse = parsePage,
  parseHtml = (html) => new DOMParser().parseFromString(html, 'text/html'),
}) {
  try {
    if (overwrite) {
      if (!await api.createVersion(to.path, `Before translating from ${from.path}`)) {
        return { ok: false, error: `Couldn't save a version of ${to.path} first, so it wasn't replaced.` };
      }
    } else if (await api.exists(to.path)) {
      return { ok: false, error: `${to.path} already has its own copy.` };
    }
    const { texts, apply } = parse(await api.loadPage(from.path));
    const translated = texts.length
      ? await translateTexts(api, texts, { from: from.language, to: to.language, parseHtml })
      : [];
    const saved = await api.savePage(to.path, apply(translated));
    if (!saved.ok) return { ok: false, error: `Couldn't save ${to.path} (${saved.status}).` };
    return { ok: true, path: to.path, invalid: [] };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/**
 * Rolls the document at `from.path` out to `to.path`: its source file, copied as it is (a record
 * or a normal page, over `api` or `api.pages`). Like the translations, a new copy is only made
 * where there is none; with `overwrite` it replaces the copy, after saving a version of it, and
 * nothing is replaced if that fails. Local edits to the copy are lost: this is Multi-site
 * Management's Replace, not its Merge. `{ ok, path, invalid: [] }` or `{ ok: false, error }`.
 */
export async function rollOut(api, { from, to, overwrite = false }) {
  try {
    if (overwrite) {
      if (!await api.createVersion(to.path, `Before rolling out from ${from.path}`)) {
        return { ok: false, error: `Couldn't save a version of ${to.path} first, so it wasn't replaced.` };
      }
    } else if (await api.exists(to.path)) {
      return { ok: false, error: `${to.path} already has its own copy.` };
    }
    const saved = await api.copy(from.path, to.path);
    if (!saved.ok) return { ok: false, error: `Couldn't save ${to.path} (${saved.status}).` };
    return { ok: true, path: to.path, invalid: [] };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
