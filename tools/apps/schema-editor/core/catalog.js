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
//   read({ org, site, name }) → { json?, raw?, error?, status? }
//   save({ org, site, name, json }) → { ok, error? }
//   remove({ org, site, name }) → { ok, error? }

import { parseSchema } from './model/parse.js';
import { serializeSchema } from './model/serialize.js';
import { lint, countIssues } from './model/lint.js';
import { walk } from './model/query.js';
import { createModel } from './model/elements.js';
import { isPlainObject } from './model/json.js';
import { dataSchemaOf } from './model/sdk.js';
import { parseSchemaText } from './json-text.js';

/** A sort is `{ property, direction }`: title, name or modified; ascending or descending. */
export const DEFAULT_SORT = Object.freeze({ property: 'modified', direction: 'descending' });

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Summarises a schema for its browse row. */
export function summarize(json, name) {
  const model = parseSchema(json, { name });
  const fields = [...walk(model)].filter(({ node, def }) => !def && node.key !== undefined).length;
  const counts = countIssues(lint(model));
  return {
    title: model.root?.title || name,
    fields,
    components: model.defs.length,
    errors: counts.error,
    warnings: counts.warning,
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
  if (['$schema', '$defs', '$ref'].some((keyword) => keyword in json)) return true;
  if (isPlainObject(json.properties) && Object.values(json.properties).every(isPlainObject)) {
    return true;
  }
  const types = [json.type].flat();
  return types.every((type) => SCHEMA_TYPES.has(type));
}

/**
 * Parses a pasted / uploaded JSON Schema for "New schema › From JSON Schema". A document schema
 * (a stored Helix 6 file) gives its data schema; saving names it after the new schema.
 */
export function parseImport(text) {
  const parsed = parseSchemaText(text);
  if (parsed.error) return { error: parsed.error };
  const json = dataSchemaOf(parsed.json);
  if (!looksLikeSchema(json)) {
    return {
      error: 'This looks like content, not a JSON Schema. Paste the schema that describes '
        + 'the fields, e.g. { "type": "object", "properties": { … } }.',
    };
  }
  return { json };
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
    const { json, error } = await this.read(name);
    if (error) return { error };
    return { summary: summarize(json, name) };
  }

  /** Creates a schema: blank (root Group titled `title`), or from `json`. */
  async create({ name, title, json }) {
    const model = json ? parseSchema(json, { name }) : createModel({ name, title });
    return this.write(name, serializeSchema(model));
  }

  async duplicate({ from, name }) {
    const { json, error } = await this.read(from);
    if (error) return { ok: false, error };
    return this.write(name, json);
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
