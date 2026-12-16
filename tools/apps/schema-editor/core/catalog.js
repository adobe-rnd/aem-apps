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
// Schema catalog of a site: what the browse screen lists, creates, duplicates and deletes.
// Storage goes through the injected repository (adapters/storage.js, the switch over the
// adapters/schemas.js of each backend):
//   list({ org, site }) → { items?: [{ name, lastModified? }], siteMissing?, error?, denied? }
//   read({ org, site, name }) → { json?, raw?, document?, error?, missing?, denied? }
//   save({ org, site, name, json }) → { ok, error? }
//   remove({ org, site, name }) → { ok, error? }
//   layout({ org, site }) → { document?, error? }
// `document`: the site stores document schemas, `{ metadata, data }` (core/model/document.js);
// the model is then the whole file. A Helix 5 site can still hold older data schemas, which
// are upgraded when opened (core/session/store.js), unless the site opts out
// (`sc.disableSchemaUpgrade`, adapters/storage.js): its repository then gives `document` only
// for document schemas.

import { parseSchema } from './model/parse.js';
import { serializeSchema } from './model/serialize.js';
import { lint, countIssues } from './model/lint.js';
import { walk } from './model/query.js';
import { isPlainObject } from './model/json.js';
import {
  createSchemaModel, dataSchemaOf, documentRoles, isBrokenDocument, repairDocument, schemaKind,
  toDocument, upgradeOutline,
} from './model/document.js';
import { parseSchemaText } from './json-text.js';

/** A sort is `{ property, direction }`: title, name or modified; ascending or descending. */
export const DEFAULT_SORT = Object.freeze({ property: 'modified', direction: 'descending' });

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Summarises a schema for its browse row; `document` as in `read`. Fixed parts aren't fields. An
 * older data schema on a document site is summarised as is, and needs an `upgrade`.
 */
export function summarize(json, name, { document = false } = {}) {
  const asDocument = document && schemaKind(json) === 'document';
  const model = parseSchema(asDocument ? repairDocument(json) : json, {
    name, document: asDocument,
  });
  const roles = documentRoles(model);
  const fields = [...walk(model)]
    .filter(({ node, def }) => !def && node.key !== undefined && !roles.has(node.id)).length;
  const counts = countIssues(lint(model));
  return {
    title: model.root?.title || name,
    fields,
    components: model.defs.length,
    errors: counts.error,
    warnings: counts.warning,
    // As the store opens it: one `toDocument` can't wrap opens as is.
    upgrade: document && !asDocument && Boolean(toDocument(json)),
  };
}

/** `summaries` maps schema names to their `summarize` result. */
export function filterItems(items, query, summaries = new Map()) {
  const needle = query.trim().toLowerCase();
  if (!needle) return items;
  return items.filter(({ name }) => {
    const title = summaries.get(name)?.title ?? '';
    return name.toLowerCase().includes(needle) || title.toLowerCase().includes(needle);
  });
}

/** `sort` as in `DEFAULT_SORT`; `summaries` as in `filterItems`. Ties fall back to name, A-Z. */
export function sortItems(items, sort = DEFAULT_SORT, summaries = new Map()) {
  const titleOf = ({ name }) => summaries.get(name)?.title || name;
  const compare = {
    modified: (a, b) => (a.lastModified ?? 0) - (b.lastModified ?? 0),
    title: (a, b) => collator.compare(titleOf(a), titleOf(b)),
    name: (a, b) => collator.compare(a.name, b.name),
  }[sort?.property];
  if (!compare) return [...items];
  const factor = sort.direction === 'descending' ? -1 : 1;
  return [...items].sort((a, b) => factor * compare(a, b) || collator.compare(a.name, b.name));
}

/** The sort a column heading applies, as on da.live browse: descending first, then flipping. */
export function toggleSort(sort, property) {
  const descending = sort?.property === property && sort.direction === 'descending';
  return { property, direction: descending ? 'ascending' : 'descending' };
}

const SCHEMA_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);

/** Content can have a `type` or `properties` key too, but not with schema values. */
function looksLikeSchema(json) {
  if (!isPlainObject(json)) return false;
  if (['$schema', '$defs', '$ref'].some((keyword) => keyword in json)) return true;
  if (isPlainObject(json.properties) && Object.values(json.properties).every(isPlainObject)) {
    return true;
  }
  const types = [json.type].flat();
  return types.every((type) => SCHEMA_TYPES.has(type));
}

const OBJECT_ROOT_ERROR = 'The top level of this schema isn\'t a Group or a List. On this site, '
  + 'a schema\'s fields must be inside one.';

/**
 * Parses a pasted / uploaded JSON Schema for "New schema › From JSON Schema": a data schema or
 * a document schema (a stored Helix 6 file, even one with a broken root, from its `data`).
 * `create` fits it to the site's layout; on Helix 6 (`document`) its fields need an object or
 * array root.
 */
export function parseImport(text, { document = false } = {}) {
  const parsed = parseSchemaText(text);
  if (parsed.error) return { error: parsed.error };
  const { json } = parsed;
  if (isBrokenDocument(json) && !looksLikeSchema(dataSchemaOf(json))) {
    return {
      error: 'This file has Metadata or Data at its top level, but its Data doesn\'t describe '
        + 'any fields. Paste a complete schema, or only the schema of the fields.',
    };
  }
  if (!looksLikeSchema(dataSchemaOf(json))) {
    return {
      error: 'This looks like content, not a schema. Paste the JSON Schema that describes '
        + 'the fields.',
    };
  }
  if (document && !toDocument(json)) return { error: OBJECT_ROOT_ERROR };
  return { json };
}

/**
 * What the author is told about importing schema `json` on the site (`document` where it
 * stores document schemas), or null when there is nothing to tell:
 * `{ variant, title, message, outline?, done? }`. Where upgrades are on, an older schema is
 * always upgraded: `outline` is what the upgrade changes (`upgradeOutline`, for a data schema)
 * and `done` the toast once created. Where they are turned off, a schema with "metadata" and
 * "data" is created as it is, with a warning.
 */
export function importNotice(json, { document = false } = {}) {
  const kind = schemaKind(json);
  if (document && kind !== 'document') {
    const upgraded = kind === 'data' && toDocument(json);
    return {
      variant: 'info',
      title: 'This schema will be upgraded to the latest specification',
      message: kind === 'data'
        ? 'The schema specification now requires the Metadata and Data root properties, which '
          + 'align the schema with the structure of the delivered content. They are added '
          + 'automatically, and all existing fields are preserved unchanged in Data.'
        : 'The schema specification requires the Metadata root property to use the shared '
          + 'metadata. It is replaced automatically, and all fields in Data are preserved '
          + 'unchanged.',
      outline: upgraded ? upgradeOutline(parseSchema(upgraded, { document: true })) : null,
      done: 'Schema upgraded to the latest specification and created.',
    };
  }
  if (!document && kind !== 'data') {
    return {
      variant: 'warning',
      title: 'Schema upgrades are turned off for this site',
      message: kind === 'document'
        ? 'This schema already follows the latest specification, with the Metadata and Data '
          + 'root properties. It is created as it is.'
        : 'This schema has Metadata and Data root properties that don\'t follow the latest '
          + 'specification. It is created as it is, with Metadata and Data as regular fields.',
    };
  }
  return null;
}

export class SchemaCatalog {
  /**
   * `titles` (optional) remembers titles across visits, `get(item)` / `set(item, title)` with
   * `item` as `{ org, site, name, lastModified }` (adapters/title-cache.js).
   */
  constructor({
    org, site, repository, titles,
  }) {
    this.org = org;
    this.site = site;
    this.repository = repository;
    this.titles = titles;
  }

  /** The title remembered for this version of a listed schema, or undefined. */
  cachedTitle({ name, lastModified }) {
    return this.titles?.get({
      org: this.org, site: this.site, name, lastModified,
    });
  }

  /** Forgets remembered titles of schemas the site no longer lists. */
  forgetTitlesExcept(items) {
    this.titles?.keepOnly({ org: this.org, site: this.site }, items.map(({ name }) => name));
  }

  read(name) {
    return this.repository.read({ org: this.org, site: this.site, name });
  }

  list() {
    return this.repository.list({ org: this.org, site: this.site });
  }

  async summary({ name, lastModified }) {
    const { json, document, error } = await this.read(name);
    if (error) return { error };
    const summary = summarize(json, name, { document });
    this.titles?.set({
      org: this.org, site: this.site, name, lastModified,
    }, summary.title);
    return { summary };
  }

  /** Whether the site stores document schemas. */
  async layout() {
    const result = await this.repository.layout({ org: this.org, site: this.site });
    return result.error ? { error: result.error } : { document: Boolean(result.document) };
  }

  /**
   * Creates a schema: blank (titled `title`), or from `json` (see `parseImport`). On a site
   * that stores document schemas (`layout`) it is one; elsewhere a new schema is a data schema,
   * and an import is kept as it is (`importNotice`).
   */
  async create({ name, title, json }) {
    const taken = await this.taken(name);
    if (taken) return taken;
    const { document, error } = await this.layout();
    if (error) return { ok: false, error };
    let model;
    if (json) {
      const asDocument = document || schemaKind(json) === 'document';
      const schema = asDocument ? toDocument(json) : json;
      if (!schema) return { ok: false, error: OBJECT_ROOT_ERROR };
      model = parseSchema(schema, { name, document: asDocument });
    } else {
      model = createSchemaModel({ name, title, document });
    }
    return this.write(name, serializeSchema(model));
  }

  /** Copies a schema; a document schema gets its fixed parts (if it can't, it's copied as is). */
  async duplicate({ from, name }) {
    const taken = await this.taken(name);
    if (taken) return taken;
    const { json, document, error } = await this.read(from);
    if (error) return { ok: false, error };
    return this.write(name, (document && toDocument(json)) || json);
  }

  /**
   * The failed result when `name` can't be a new schema's, or undefined. A save replaces a stored
   * schema without asking, so one stored (maybe unlisted yet) is `nameTaken`.
   */
  async taken(name) {
    const result = await this.repository.exists({ org: this.org, site: this.site, name });
    if (result.error) return { ok: false, error: result.error };
    if (!result.exists) return undefined;
    return { ok: false, nameTaken: true, error: `A schema named "${name}" already exists.` };
  }

  async remove({ name }) {
    const result = await this.repository.remove({ org: this.org, site: this.site, name });
    return result.ok ? { ok: true } : { ok: false, error: result.error ?? 'Delete failed.' };
  }

  async write(name, json) {
    const result = await this.repository.save({
      org: this.org, site: this.site, name, json,
    });
    return result.ok ? { ok: true } : { ok: false, error: result.error ?? 'Save failed.' };
  }
}
