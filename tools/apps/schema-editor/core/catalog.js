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
//   list({ org, site }) → { items?: [{ name, lastModified? }], siteMissing?, error?, status? }
//   read({ org, site, name }) → { json?, raw?, document?, error?, status? }
//   save({ org, site, name, json }) → { ok, error? }
//   remove({ org, site, name }) → { ok, error? }
//   layout({ org, site }) → { document?, error? }
// `document`: the site stores document schemas, `{ metadata, data }` (core/model/document.js);
// the model is then the whole file. A Helix 5 site can still hold older data schemas, which
// are upgraded when opened (core/session/store.js).

import { parseSchema } from './model/parse.js';
import { serializeSchema } from './model/serialize.js';
import { lint, countIssues } from './model/lint.js';
import { walk } from './model/query.js';
import { isPlainObject } from './model/json.js';
import {
  createSchemaModel, dataSchemaOf, documentRoles, isBrokenDocument, repairDocument, schemaKind,
  toDocument,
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
    upgrade: document && !asDocument,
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

const OBJECT_ROOT_ERROR = 'This site\'s schemas describe documents, so the fields need an '
  + 'object or array root: { "type": "object", "properties": { … } } or '
  + '{ "type": "array", "items": { … } }.';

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
      error: 'This file has "metadata" or "data" at its top, but its "data" is not the schema '
        + 'of the fields. Paste a schema file, or the schema of the fields alone. (A "metadata" '
        + 'field at the top makes the file look like a document schema.)',
    };
  }
  if (!looksLikeSchema(dataSchemaOf(json))) {
    return {
      error: 'This looks like content, not a JSON Schema. Paste the schema that describes '
        + 'the fields, e.g. { "type": "object", "properties": { … } }.',
    };
  }
  if (document && !toDocument(json)) return { error: OBJECT_ROOT_ERROR };
  return { json };
}

/**
 * How `create` changes imported schema `json` to fit the site's layout (`document` on Helix 6):
 * `{ message, confirm, done }`: what changes, what the author accepts to create it, and what
 * changed; null when it is kept as is.
 */
export function importNotice(json, { document = false } = {}) {
  const kind = schemaKind(json);
  const upgrade = (problem) => ({
    message: `The provided schema does not follow the specification: ${problem} Select the `
      + 'upgrade option to proceed.',
    confirm: 'Auto upgrade the schema to match the specifications',
    done: 'Schema upgraded and created.',
  });
  if (document && kind === 'data') {
    return upgrade('the mandatory "metadata" and "data" root properties are missing. Upgrading '
      + 'moves its fields into "data" and adds the shared "metadata".');
  }
  if (document && kind === 'broken') {
    return upgrade('the "metadata" root property must reference the shared metadata. Upgrading '
      + 'replaces it and keeps the "data" properties.');
  }
  if (!document && kind !== 'data') {
    return {
      message: 'This site does not support the "metadata" and "data" root properties. '
        + 'Converting keeps the "data" properties and removes "metadata". Select the convert '
        + 'option to proceed.',
      confirm: 'Convert the schema',
      done: 'Schema converted and created.',
    };
  }
  return null;
}

export class SchemaCatalog {
  constructor({ org, site, repository }) {
    this.org = org;
    this.site = site;
    this.repository = repository;
  }

  read(name) {
    return this.repository.read({ org: this.org, site: this.site, name });
  }

  list() {
    return this.repository.list({ org: this.org, site: this.site });
  }

  async summary({ name }) {
    const { json, document, error } = await this.read(name);
    if (error) return { error };
    return { summary: summarize(json, name, { document }) };
  }

  /** Whether the site stores document schemas; a repository without `layout` doesn't. */
  async layout() {
    if (!this.repository.layout) return { document: false };
    const result = await this.repository.layout({ org: this.org, site: this.site });
    return result?.error ? { error: result.error } : { document: Boolean(result?.document) };
  }

  /**
   * Creates a schema: blank (titled `title`), or from `json` (see `parseImport`). On a site
   * that stores document schemas (`layout`) it is one; elsewhere a data schema.
   */
  async create({ name, title, json }) {
    const { document, error } = await this.layout();
    if (error) return { ok: false, error };
    let model;
    if (json) {
      const schema = document ? toDocument(json) : dataSchemaOf(json);
      if (!schema) return { ok: false, error: OBJECT_ROOT_ERROR };
      model = parseSchema(schema, { name, document });
    } else {
      model = createSchemaModel({ name, title, document });
    }
    return this.write(name, serializeSchema(model));
  }

  /** Copies a schema; a document schema gets its fixed parts (if it can't, it's copied as is). */
  async duplicate({ from, name }) {
    const { json, document, error } = await this.read(from);
    if (error) return { ok: false, error };
    return this.write(name, (document && toDocument(json)) || json);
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
