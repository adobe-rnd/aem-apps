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
// Document schemas: a schema file describes the whole document, `{ metadata, data }`.
// The model is that file as is (`model.document`); its root and `metadata` are fixed, the author
// designs `data`. `metadata` references the SDK's shared metadata schema, so the editor never
// defines it by hand.

import { toDocumentSchema } from '../../../../deps/da-sc-sdk/dist/index.js';
import { isDocumentSchema as isDocument } from './sdk.js';
import { createModel } from './elements.js';
import { parseSchema } from './parse.js';
import { serializeSchema, serializeNode } from './serialize.js';
import { walk, labelOf, getDef } from './query.js';
import { sharedProperties } from './shared.js';
import { isPlainObject } from './json.js';

export const METADATA_KEY = 'metadata';
export const DATA_KEY = 'data';

const METADATA_POINTER = `/properties/${METADATA_KEY}`;
const DATA_POINTER = `/properties/${DATA_KEY}`;
const METADATA_TITLE = 'Metadata';
const DATA_TITLE = 'Data';

/** The fixed `metadata` of document schema `json`: its metadata schema, titled "Metadata". */
const metadataOf = (json) => ({ title: METADATA_TITLE, $ref: json.properties[METADATA_KEY].$ref });

/**
 * Whether `json` has the root of a document schema but isn't one (e.g. `metadata` defined
 * inline, or no `data`): `metadata` at the root, where only a document schema has it, or
 * only a required `data`.
 */
export function isBrokenDocument(json) {
  if (!isPlainObject(json?.properties) || isDocument(json)) return false;
  const keys = Object.keys(json.properties);
  if (keys.includes(METADATA_KEY)) return true;
  return keys.length === 1 && keys[0] === DATA_KEY
    && Array.isArray(json.required) && json.required.includes(DATA_KEY);
}

/** `node` with every `$ref` that `move` returns a new pointer for rewritten. */
function mapRefs(node, move) {
  if (Array.isArray(node)) return node.map((item) => mapRefs(item, move));
  if (!isPlainObject(node)) return node;
  return Object.fromEntries(Object.entries(node).map(([key, value]) => {
    if (key === '$ref' && typeof value === 'string') return [key, move(value) ?? value];
    return [key, mapRefs(value, move)];
  }));
}

// `definitions` is the draft-07 `$defs` of older schemas; both stay at a document schema's root.
const DEFS_KEYWORDS = ['$defs', 'definitions'];

const isDefsRef = (ref) => DEFS_KEYWORDS
  .some((key) => ref === `#/${key}` || ref.startsWith(`#/${key}/`));

/**
 * Same-document refs into the data schema's root (`#`, `#/properties/…`) where it lives in a
 * document schema (`#/properties/data…`); `$defs` and `definitions` stay at the root, so their
 * refs don't move.
 */
const intoData = (ref) => {
  if (ref !== '#' && !ref.startsWith('#/')) return null;
  return isDefsRef(ref) ? null : `#${DATA_POINTER}${ref.slice(1)}`;
};

/** The reverse of `intoData`: `#/properties/data…` back to the data schema's root. */
const outOfData = (ref) => {
  const prefix = `#${DATA_POINTER}`;
  if (ref !== prefix && !ref.startsWith(`${prefix}/`)) return null;
  return `#${ref.slice(prefix.length)}`;
};

/**
 * `data` without a `type` next to its `$ref` when the component it references (in the root's
 * `$defs` or `definitions`) has that type (a data schema's root often says both); a different
 * `type` stays, for the author to see.
 */
function withoutRedundantType(data, root) {
  const ref = typeof data.$ref === 'string' ? data.$ref.match(/^#\/([^/]+)\/([^/]+)$/) : null;
  const target = ref && DEFS_KEYWORDS.includes(ref[1]) ? root[ref[1]]?.[ref[2]] : undefined;
  if (data.type === undefined || target?.type !== data.type) return data;
  const { type, ...rest } = data;
  return rest;
}

/**
 * Data schema `schema` wrapped by the SDK: the schema keeps its title, its `data` is titled
 * "Data" (the author can rename it), and refs to its root follow it into `data` (`intoData`).
 * A List `data` keeps the schema's title too: forms label its entries with it.
 */
function wrap(schema) {
  const json = toDocumentSchema({ schema });
  if (!json) return json;
  const { title, ...data } = withoutRedundantType(json.properties[DATA_KEY], json);
  const list = data.type === 'array' && typeof title === 'string' && title.trim();
  json.properties[DATA_KEY] = mapRefs({ title: list ? title : DATA_TITLE, ...data }, intoData);
  DEFS_KEYWORDS.forEach((key) => {
    if (json[key]) json[key] = mapRefs(json[key], intoData);
  });
  return json;
}

function sameJson(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((item, i) => sameJson(item, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length
      && keys.every((key) => key in b && sameJson(a[key], b[key]));
  }
  return a === b;
}

const ROOT_REQUIRED = [METADATA_KEY, DATA_KEY];

/**
 * A document schema with the fixed parts the SDK gives it: its metadata schema titled
 * "Metadata", a root that requires `metadata` and `data` and, when it says, allows no other
 * properties. `data`, `$defs` and the other root keys stay. Returns `json` itself when nothing
 * changes, and anything but a document schema as is.
 */
export function repairDocument(json) {
  if (!isDocument(json)) return json;
  const properties = { ...json.properties, [METADATA_KEY]: metadataOf(json) };
  const listed = Array.isArray(json.required) ? json.required : [];
  const required = [...listed, ...ROOT_REQUIRED.filter((key) => !listed.includes(key))];
  const repaired = { ...json, properties, required };
  if (json.additionalProperties !== undefined) repaired.additionalProperties = false;
  return sameJson(repaired, json) ? json : repaired;
}

/**
 * What `json` is as a schema file: a `'document'` schema, a `'broken'` one (`isBrokenDocument`)
 * or a `'data'` schema.
 */
export function schemaKind(json) {
  if (isDocument(json)) return 'document';
  return isBrokenDocument(json) ? 'broken' : 'data';
}

const ROOT_KEYWORDS = ['$schema', '$id', '$defs'];

/**
 * The data schema of `json`: the `data` of a document schema or a broken one
 * (`isBrokenDocument`), with the root's `$schema`, `$id`, `$defs`, `definitions` and title, and
 * its refs into `data` back at its root (`outOfData`). Null when that `data` isn't an object.
 * Anything else as is.
 */
export function dataSchemaOf(json) {
  if (!isDocument(json) && !isBrokenDocument(json)) return json;
  const data = json.properties[DATA_KEY];
  if (!isPlainObject(data)) return null;
  const schema = Object.fromEntries(Object.entries(data)
    .filter(([key]) => !ROOT_KEYWORDS.includes(key)));
  [...ROOT_KEYWORDS, 'definitions', 'title'].forEach((key) => {
    if (json[key] !== undefined) schema[key] = json[key];
  });
  return mapRefs(schema, outOfData);
}

/**
 * `json` as a document schema: a document schema gets its fixed part (`repairDocument`); a
 * data schema (`dataSchemaOf`) is wrapped (`wrap`). Null when the fields have no object or
 * array root.
 */
export function toDocument(json) {
  if (isDocument(json)) return repairDocument(json);
  const schema = dataSchemaOf(json);
  return schema && wrap(schema);
}

/**
 * The model of a new schema: on Helix 6 (`document`) the whole file, titled `title`, with an
 * empty `data` titled "Data".
 */
export function createSchemaModel({ name, title, document = false }) {
  const model = createModel({ name, title });
  if (!document) return model;
  return parseSchema(wrap(serializeSchema(model)), { name, document: true });
}

/**
 * The fixed nodes of a document model, by id: `document` (the root), `metadata` (a reference
 * to the SDK's metadata schema) and `data`. Empty for other models.
 */
export function documentRoles(model) {
  const roles = new Map();
  if (!model?.document) return roles;
  [...walk(model)].forEach(({ node, def, pointer }) => {
    if (def) return;
    if (pointer === '') roles.set(node.id, 'document');
    else if (pointer === METADATA_POINTER) roles.set(node.id, 'metadata');
    else if (pointer === DATA_POINTER) roles.set(node.id, 'data');
  });
  return roles;
}

export const documentRole = (model, nodeId) => documentRoles(model).get(nodeId) ?? null;

/** Roles of the nodes the author can't change at all. */
export const isReadOnlyRole = (role) => role === 'metadata';

/** Whether fields can be added to `role`'s node: not at the root or in the metadata. */
export const takesFields = (role) => role === null || role === 'data';

/** The `data` node of a document model, or null. */
export function dataNode(model) {
  if (!model?.document) return null;
  return model.root.children?.find((child) => child.key === DATA_KEY) ?? null;
}

/**
 * What an upgrade (`toDocument`) did, for its notice, as labels: the schema's root, the metadata
 * it added with its fields, and the data it added holding the fields moved from the root (for a
 * List, its entry).
 */
export function upgradeOutline(model) {
  const metadata = model.root.children?.find((child) => child.key === METADATA_KEY);
  const data = dataNode(model);
  // A data that references a component shows the component's fields.
  const shape = data?.kind === 'ref' ? getDef(model, data.refDefId)?.node : data;
  const list = shape?.kind === 'array';
  const fields = (list ? [shape.item] : shape?.children ?? []).filter(Boolean);
  return {
    root: labelOf(model, model.root),
    metadata: {
      label: labelOf(model, metadata),
      fields: sharedProperties(metadata).map(({ key, title }) => title || key),
    },
    data: {
      label: labelOf(model, data),
      fields: fields.map((child) => labelOf(model, child)),
    },
  };
}

/**
 * The editor's own checks of a document model's fixed parts (the SDK checks the document
 * shape): the metadata must be the SDK's metadata schema titled "Metadata". The editor keeps it
 * so (`repairDocument` on read) and no command changes it; the errors guard saving.
 */
export function documentIssues(model) {
  if (!model?.document) return [];
  const metadata = model.root.children?.find((child) => child.key === METADATA_KEY);
  const json = serializeSchema(model);
  if (!metadata || !isDocument(json)) {
    return [{
      code: 'document-shape',
      severity: 'error',
      message: 'The schema must have only Metadata and Data at its top level.',
      nodeId: model.root.id,
      schemaPath: '',
    }];
  }
  const issues = [];
  if (!sameJson(serializeNode(metadata, () => undefined), metadataOf(json))) {
    issues.push({
      code: 'document-metadata',
      severity: 'error',
      message: 'The metadata is defined by the specification and must only reference its schema, titled '
        + `"${METADATA_TITLE}".`,
      nodeId: metadata.id,
      schemaPath: METADATA_POINTER,
    });
  }
  return issues;
}
