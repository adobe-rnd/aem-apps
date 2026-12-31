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
 * The site's storage, signed in as the author: the only module that holds the IMS token from
 * the editor handshake. It goes into this closure and never reaches the UI.
 *
 * Records are read and written as the structured content editor does: through the editor's own
 * SC SDK (its HTML codec and engine, loaded from da.live), or as JSON on a Helix 6 site.
 */
import {
  AEM_ADMIN, AEM_API, DA_ADMIN, DA_TRANSLATE, aemAdminUrl, codeBlockText, dataSchemaOf,
  lastModifiedOf, listUrl, parseRecordJson, recordExt, recordJson, sourceUrl, versionUrl,
} from '../core/storage.js';

/** The structured content editor's SC SDK, so records are written exactly as it writes them. */
export const SC_SDK_URL = 'https://da.live/deps/da-sc-sdk/dist/index.js';

/**
 * @param {{ org: string, site: string }} context
 * @param {string} token the author's IMS token
 * @param {{ request?: typeof fetch, loadSdk?: () => Promise<object> }} [opts] injected for tests
 */
export function createSiteApi({ org, site }, token, {
  request = (...args) => fetch(...args),
  loadSdk = () => import(SC_SDK_URL),
} = {}) {
  const at = { org, site };
  const signed = (url, opts = {}) => request(url, {
    ...opts, headers: { ...opts.headers, Authorization: `Bearer ${token}` },
  });
  let sdk;
  const scSdk = () => {
    sdk ??= loadSdk().catch((error) => {
      sdk = undefined;
      throw new Error(`The structured content SDK didn't load: ${error.message}`);
    });
    return sdk;
  };

  // A Helix 6 site keeps its source on the Source Bus: AEM's ping says so with a header. Only
  // the ping's own answer is kept, so a failed request doesn't decide the store for good.
  let bus;
  const sourceBus = () => {
    bus ??= signed(`${AEM_ADMIN}/ping/${org}/${site}`)
      .then((r) => {
        if (r.ok) return r.headers.get('x-api-upgrade-available') != null;
        if (r.status !== 404) bus = undefined;
        return false;
      })
      .catch(() => {
        bus = undefined;
        return false;
      });
    return bus;
  };

  const file = async (path, page = false) => {
    const onBus = await sourceBus();
    return { onBus, url: sourceUrl(at, `${path}.${page ? 'html' : recordExt(onBus)}`, onBus) };
  };

  // A document's source, status, versions and delivery are addressed by its kind: structured
  // content (a record: `.json` on Helix 6) or a normal page (`.html`).
  const docMethods = (page) => ({
    /**
     * Previews, publishes (previews first, as the editor does, so the page published is the
     * latest), unpublishes (the preview stays) or unpreviews (a published page is unpublished
     * too) the document at `path`: `{ ok }` or `{ ok: false, error }`.
     */
    async deliver(path, action) {
      const steps = {
        preview: [['preview', 'POST']],
        publish: [['preview', 'POST'], ['live', 'POST']],
        unpublish: [['live', 'DELETE']],
        unpreview: [['preview', 'DELETE']],
      }[action];
      if (!steps) return { ok: false, error: `Unknown action ${action}.` };
      const onBus = await sourceBus();
      for (let i = 0; i < steps.length; i += 1) {
        const [route, method] = steps[i];
        // eslint-disable-next-line no-await-in-loop
        const resp = await signed(aemAdminUrl(route, { org, site, path }, onBus, page), {
          method, headers: { 'x-content-source-authorization': `Bearer ${token}` },
        });
        if (!resp.ok) {
          const why = resp.headers.get('x-error');
          return { ok: false, error: `Couldn't ${action} ${path} (${resp.status}${why ? `: ${why}` : ''}).` };
        }
      }
      return { ok: true };
    },

    /** Whether the document has its own source file. Throws when that can't be told. */
    async exists(path) {
      const { url } = await file(path, page);
      const resp = await signed(url, { method: 'HEAD' });
      if (resp.ok) return true;
      if (resp.status === 404) return false;
      throw new Error(`Couldn't check ${path} (${resp.status}).`);
    },

    /** When the document was last saved (ms): 0 if its folder doesn't list it, null if unknown. */
    async lastEdited(path) {
      const onBus = await sourceBus();
      const folder = path.slice(0, path.lastIndexOf('/'));
      // DA's list has a Helix 6 site's files too, with their time
      const resp = await signed(listUrl(at, folder, false), { cache: 'no-store' }).catch(() => null);
      if (!resp?.ok) return null;
      const listing = await resp.json().catch(() => null);
      return listing ? lastModifiedOf(listing, path, page ? 'html' : recordExt(onBus)) ?? 0 : null;
    },

    /** AEM's status of the document (`{ preview, live }`), or null when it can't be read. */
    async status(path) {
      const onBus = await sourceBus();
      const resp = await signed(aemAdminUrl('status', { org, site, path }, onBus, page), {
        headers: { 'x-content-source-authorization': `Bearer ${token}` },
      }).catch(() => null);
      return resp?.ok ? resp.json().catch(() => null) : null;
    },

    /**
     * Copies the document's source file to `toPath` as it is, with no translation:
     * `{ ok, status }`. Throws when the source can't be read.
     */
    async copy(fromPath, toPath) {
      const { onBus, url } = await file(fromPath, page);
      const source = await signed(url, { cache: 'no-store' });
      if (!source.ok) throw new Error(`Couldn't load ${fromPath} (${source.status}).`);
      const text = await source.text();
      const type = onBus && !page ? 'application/json' : 'text/html';
      const { url: target } = await file(toPath, page);
      let resp;
      if (onBus) {
        resp = await signed(target, { method: 'POST', headers: { 'Content-Type': type }, body: text });
      } else {
        const body = new FormData();
        body.append('data', new Blob([text], { type }));
        resp = await signed(target, { method: 'POST', body });
      }
      return { ok: resp.ok, status: resp.status };
    },

    /** Saves a version of the document as it is now. True when saved. */
    async createVersion(path, label) {
      const onBus = await sourceBus();
      const url = versionUrl(at, path, onBus, label, page);
      const opts = onBus ? { method: 'POST' } : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(label ? { label } : {}),
      };
      const resp = await signed(url, opts).catch(() => null);
      return Boolean(resp?.ok);
    },
  });

  const api = {
    hasToken: Boolean(token),

    /**
     * What the document at `path` is: `record` (structured content) or `page` (a normal page).
     * Helix 6 keeps a record as JSON and a page as HTML. DA keeps both as HTML, and a record is
     * the one with a model name.
     */
    async documentKind(path) {
      const onBus = await sourceBus();
      if (onBus) {
        const check = async (ext) => {
          const resp = await signed(sourceUrl(at, `${path}.${ext}`, true), { method: 'HEAD' });
          if (resp.ok) return true;
          if (resp.status === 404) return false;
          throw new Error(`Couldn't check ${path} (${resp.status}).`);
        };
        if (await check('json')) return 'record';
        return await check('html') ? 'page' : 'record';
      }
      try {
        const resp = await signed(sourceUrl(at, `${path}.html`, false), { cache: 'no-store' });
        if (!resp.ok) return 'record';
        const { convertHtmlToJson } = await scSdk();
        const { json, error } = convertHtmlToJson({ html: await resp.text() });
        return !error && json?.metadata?.schemaName ? 'record' : 'page';
      } catch {
        return 'record';
      }
    },

    ...docMethods(false),
    /** The `locations` sheet's rows; [] when the site has no config or no such sheet. */
    async locationRows() {
      const onBus = await sourceBus();
      const url = onBus ? `${AEM_API}/${org}/sites/${site}/config/editor/da.json` : `${DA_ADMIN}/config/${org}/${site}`;
      const resp = await signed(url);
      if (resp.status === 404) return [];
      if (!resp.ok) throw new Error(`The site config couldn't be read (${resp.status}).`);
      const config = (await resp.json()) ?? {};
      const rows = onBus ? config.locations : config.locations?.data;
      return Array.isArray(rows) ? rows : [];
    },

    /**
     * The rows of the sheet at `path` (without `.json`); [] when there is none. Throws when it
     * can't be read, so a failed read is never taken for an empty sheet and written over.
     */
    async readSheet(path) {
      const onBus = await sourceBus();
      const resp = await signed(sourceUrl(at, `${path}.json`, onBus), { cache: 'no-store' });
      if (resp.status === 404) return [];
      if (!resp.ok) throw new Error(`Couldn't read ${path}.json (${resp.status}).`);
      const sheet = await resp.json().catch(() => null);
      if (!Array.isArray(sheet?.data)) throw new Error(`${path}.json isn't a sheet.`);
      return sheet.data;
    },

    /**
     * Saves a sheet at `path` (without `.json`, such as `/locations`), then previews and
     * publishes it, so `<path>.json` serves it. `{ ok }` or `{ ok: false, error }`.
     */
    async publishSheet(path, json) {
      const onBus = await sourceBus();
      const url = sourceUrl(at, `${path}.json`, onBus);
      let saved;
      if (onBus) {
        saved = await signed(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json });
      } else {
        const body = new FormData();
        body.append('data', new Blob([json], { type: 'application/json' }));
        saved = await signed(url, { method: 'POST', body });
      }
      if (!saved.ok) return { ok: false, error: `Couldn't save ${path}.json (${saved.status}).` };
      // a sheet's address keeps its .json on DA; on Helix 6 the route adds it
      const routePath = onBus ? path : `${path}.json`;
      const routes = ['preview', 'live'];
      for (let i = 0; i < routes.length; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        const resp = await signed(aemAdminUrl(routes[i], { org, site, path: routePath }, onBus), {
          method: 'POST', headers: { 'x-content-source-authorization': `Bearer ${token}` },
        });
        if (!resp.ok) return { ok: false, error: `Couldn't ${routes[i] === 'live' ? 'publish' : 'preview'} ${path}.json (${resp.status}).` };
      }
      return { ok: true };
    },

    /** The record (`{ metadata, data }`). */
    async loadRecord(path) {
      const { onBus, url } = await file(path);
      const resp = await signed(url, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`Couldn't load ${path} (${resp.status}).`);
      if (onBus) return parseRecordJson(await resp.text());
      const { convertHtmlToJson } = await scSdk();
      const { json, error } = convertHtmlToJson({ html: await resp.text() });
      if (error) throw new Error(error);
      return json;
    },

    /** A model by name, as its data schema. */
    async loadSchema(name) {
      if (!name) throw new Error('The record has no model.');
      if (await sourceBus()) {
        const json = await signed(`${AEM_API}/${org}/sites/${site}/source/.da/forms/schemas/${name}.json`, { cache: 'no-store' }).catch(() => null);
        if (json?.ok) return dataSchemaOf(await json.json());
      }
      const resp = await signed(`${DA_ADMIN}/source/${org}/${site}/.da/forms/schemas/${name}.html`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`Couldn't read the "${name}" model (${resp.status}).`);
      const code = codeBlockText(await resp.text());
      if (!code.trim()) throw new Error(`The "${name}" model is empty.`);
      return dataSchemaOf(JSON.parse(code));
    },

    /** The record as the editor's engine has it: `{ document, model, validation }`. */
    async normalize(schema, document) {
      const { createEngine } = await scSdk();
      return createEngine({ schema, document, onChange() {} }).getState();
    },

    /** Saves a record: `{ ok, status }`. */
    async saveRecord(path, document, model) {
      const { onBus, url } = await file(path);
      if (onBus) {
        const resp = await signed(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: recordJson(document),
        });
        return { ok: resp.ok, status: resp.status };
      }
      const { convertJsonToHtml } = await scSdk();
      const body = new FormData();
      body.append('data', new Blob([convertJsonToHtml({ json: document, model }).html], { type: 'text/html' }));
      const resp = await signed(url, { method: 'POST', body });
      return { ok: resp.ok, status: resp.status };
    },

    /** One batch of HTML through Experience Workspace's translation service. */
    async translateHtml(html, fromLang, toLang) {
      const body = new FormData();
      body.append('data', html);
      body.append('fromlang', fromLang);
      body.append('tolang', toLang);
      const resp = await signed(`${DA_TRANSLATE}/translate/google/${org}/${site}`, { method: 'POST', body });
      if (!resp.ok) throw new Error(`The translation service answered ${resp.status}.`);
      const out = await resp.json();
      if (typeof out?.translated !== 'string') throw new Error('The translation service returned nothing.');
      return out.translated;
    },
  };

  // The same API for normal pages: their source is HTML, and AEM addresses them without `.json`.
  api.pages = {
    ...api,
    ...docMethods(true),

    /** The page's HTML. */
    async loadPage(path) {
      const { url } = await file(path, true);
      const resp = await signed(url, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`Couldn't load ${path} (${resp.status}).`);
      return resp.text();
    },

    /** Saves a page's HTML: `{ ok, status }`. */
    async savePage(path, html) {
      const { onBus, url } = await file(path, true);
      let resp;
      if (onBus) {
        resp = await signed(url, { method: 'POST', headers: { 'Content-Type': 'text/html' }, body: html });
      } else {
        const body = new FormData();
        body.append('data', new Blob([html], { type: 'text/html' }));
        resp = await signed(url, { method: 'POST', body });
      }
      return { ok: resp.ok, status: resp.status };
    },
  };

  return api;
}
