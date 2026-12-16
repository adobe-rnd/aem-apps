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
// One record's storage, for core/session/store.js: its source in Experience Workspace (DA
// admin, through the SC SDK's HTML codec; on Helix 6 its `.json` on the Source Bus), its model,
// and AEM's admin API for its status, Preview and Publish. The only I/O the store does.

import {
  convertHtmlToJson, convertJsonToHtml, validateSchema,
} from '../../../deps/da-sc-sdk/dist/index.js';
import versionApi, { isSourceBus } from './version-api.js';
import { AEM_API, DA_ADMIN } from '../core/routes.js';
import { lastModifiedOf, sourceUrl } from '../core/model/record-helpers.js';
import { parseRecordJson, recordExt, recordJson } from '../core/model/record-json.js';
import { aemAdminRequest } from './aem-admin.js';
import { readListing } from './site-files.js';
import { dataSchemaOf } from '../core/model/metadata-schema.js';
import { codeBlockText } from '../core/model/schema-html.js';

// Models read in the last few seconds, so clicking from record to record on a page doesn't
// fetch the same model each time. Short, so a model just changed in the schema editor shows soon.
const SCHEMA_MS = 30000;
const schemas = new Map(); // org/site/name -> { at, load: Promise }
function cachedSchema(key, load) {
  const hit = schemas.get(key);
  if (hit && Date.now() - hit.at < SCHEMA_MS) return hit.load;
  const entry = { at: Date.now(), load: load() };
  entry.load.catch(() => schemas.delete(key)); // a failed read is retried next time
  schemas.set(key, entry);
  return entry.load;
}

/**
 * A model by name, as its data schema. Helix 6: the standard keeps the model as `{name}.json` on
 * the source bus (Schema Editor saves it there); an older model is a `.html` document.
 */
async function readSchema(daFetch, { org, site }, name) {
  if (await isSourceBus(daFetch, org, site)) {
    const json = await daFetch(`${AEM_API}/${org}/sites/${site}/source/.da/forms/schemas/${name}.json`, { cache: 'no-store' }).catch(() => null);
    if (json?.ok) return dataSchemaOf(await json.json());
  }
  const resp = await daFetch(`${DA_ADMIN}/source/${org}/${site}/.da/forms/schemas/${name}.html`, { cache: 'no-store' });
  if (!resp.ok) throw new Error(`Couldn't read the "${name}" schema (${resp.status}).`);
  const code = codeBlockText(await resp.text());
  if (!code.trim()) throw new Error(`The "${name}" schema is empty.`);
  // a model in the Structured Content standard (a document schema) is read as its data schema
  return dataSchemaOf(JSON.parse(code));
}

/** A document schema (metadata and data), as the SDK checks it: what a new record can use. */
const isDocumentSchema = (schema) => Boolean(schema) && typeof schema === 'object'
  && !validateSchema({ schema }).schemaIssues.some(({ reason }) => reason === 'missing-document-schema');

// eslint-disable-next-line import/prefer-default-export
export function createRecordRepository({
  org, site, path, daFetch, token,
}) {
  const admin = (route, method = 'POST') => aemAdminRequest(daFetch, token, route, { org, site, path }, { method });
  // the record's file: `.json` on the Source Bus (Helix 6), as Experience Workspace's form keeps it
  const onBus = () => isSourceBus(daFetch, org, site);
  const fileUrl = (bus) => sourceUrl({ org, site }, `${path}.${recordExt(bus)}`, bus);

  return {
    /**
     * The record ({ metadata, data }); throws, with a message for the author, if it can't. On
     * Helix 6 it is the `.json` as is, and null when there is none yet or it is empty: a new
     * record, whose model the author picks, as in Experience Workspace's form (da-live
     * blocks/form/utils/context.js `missingIsNew`). Elsewhere the SDK reads it from its HTML.
     */
    async loadRecord() {
      const bus = await onBus();
      const resp = await daFetch(fileUrl(bus), { cache: 'no-store' });
      if (resp.status === 404 && bus) return null;
      if (resp.status === 404) throw new Error(`${path} isn't in Experience Workspace yet. Create it in the form editor first.`);
      if (!resp.ok) throw new Error(`Couldn't load the record (${resp.status}).`);
      if (bus) {
        const text = await resp.text();
        const record = text.trim() ? parseRecordJson(text) : {};
        return Object.keys(record).length ? record : null;
      }
      const { json, error } = convertHtmlToJson({ html: await resp.text() });
      if (error) throw new Error(error);
      return json;
    },

    /**
     * The models a new Helix 6 record can use, `[{ name, title }]` by title: the site's
     * `.da/forms/schemas/*.json` that the SDK takes for document schemas, as Experience
     * Workspace's form offers them (da-live blocks/form/utils/schemas.js).
     */
    async listModels() {
      const folder = '/.da/forms/schemas';
      const listing = await readListing(daFetch, { org, site }, folder);
      if (!listing.ok) throw new Error(`Couldn't list the models (${listing.status ?? 'network'}).`);
      const names = (listing.body ?? []).filter((i) => i.ext === 'json').map((i) => i.name);
      const models = await Promise.all(names.map(async (name) => {
        const resp = await daFetch(sourceUrl({ org, site }, `${folder}/${name}.json`, true), { cache: 'no-store' })
          .catch(() => null);
        const schema = resp?.ok ? await resp.json().catch(() => null) : null;
        if (!isDocumentSchema(schema)) return null;
        return { name, title: schema.title || name };
      }));
      return models.filter(Boolean).sort((a, b) => a.title.localeCompare(b.title));
    },

    /** The record's model, as its data schema; a copy, so the engine may keep it. */
    async loadSchema(name) {
      return structuredClone(await cachedSchema(`${org}/${site}/${name}`, () => readSchema(daFetch, { org, site }, name)));
    },

    /**
     * When Experience Workspace last saved the record (ms), from its list of the record's
     * folder: 0 if the list doesn't have it, null if the list couldn't be read.
     */
    async lastEdited() {
      const folder = path.slice(0, path.lastIndexOf('/'));
      // EW's list (admin.da.live) lists a Helix 6 site's files too, with their time
      const [listing, bus] = await Promise.all([
        readListing(daFetch, { org, site }, folder), onBus(),
      ]);
      return listing.ok ? lastModifiedOf(listing.body, path, recordExt(bus)) ?? 0 : null;
    },

    /**
     * Saves the record to its source; resolves `{ ok }`. On Helix 6 it is the record's JSON, as
     * Experience Workspace's form writes it; elsewhere the SDK's HTML.
     */
    async saveRecord(document, model) {
      if (await onBus()) {
        const resp = await daFetch(fileUrl(true), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: recordJson(document),
        });
        return { ok: resp.ok, status: resp.status };
      }
      const body = new FormData();
      body.append('data', new Blob([convertJsonToHtml({ json: document, model }).html], { type: 'text/html' }));
      const resp = await daFetch(fileUrl(false), { method: 'POST', body });
      return { ok: resp.ok, status: resp.status };
    },

    /** AEM's status of the record: `{ ok, status, preview?, live? }`. */
    async status() {
      const resp = await admin('status', 'GET');
      if (!resp.ok) return { ok: false, status: resp.status };
      const { preview, live } = await resp.json();
      return {
        ok: true, status: resp.status, preview, live,
      };
    },

    /** Runs one of AEM's admin routes on the record ('preview' or 'live'): `{ ok, status }`. */
    async run(route) {
      const resp = await admin(route);
      return { ok: resp.ok, status: resp.status };
    },

    /** Saves a version of the record (best effort; DA or the Source Bus). */
    createVersion(label) {
      return versionApi({
        org, site, path, daFetch,
      }).create(label);
    },
  };
}
