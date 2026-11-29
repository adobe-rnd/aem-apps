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
// Document schemas: on Helix 6 a schema file describes the whole document, `{ metadata, data }`.
// The model is that file as is (`model.document`); its root and `metadata` are fixed, the author
// designs `data`. The SDK builds the metadata definition, so the editor never writes it by hand.

import {
  isDocumentSchema, toDocumentSchema, fromDocumentSchema,
} from '../../../../deps/da-sc-sdk/dist/index.js';
import { createModel } from './elements.js';
import { parseSchema } from './parse.js';
import { serializeSchema, serializeNode } from './serialize.js';
import { walk } from './query.js';
import { isPlainObject } from './json.js';

export const METADATA_KEY = 'metadata';
export const DATA_KEY = 'data';

const METADATA_POINTER = `/properties/${METADATA_KEY}`;
const DATA_POINTER = `/properties/${DATA_KEY}`;

/**
 * Whether `json` has the root of a document schema but isn't one (e.g. `metadata` not required,
 * or no `data`): `metadata` at the root, which no data schema has (it is reserved), or only a
 * required `data`.
 */
export function isBrokenDocument(json) {
  if (!isPlainObject(json?.properties) || isDocumentSchema(json)) return false;
  const keys = Object.keys(json.properties);
  if (keys.includes(METADATA_KEY)) return true;
  return keys.length === 1 && keys[0] === DATA_KEY
    && Array.isArray(json.required) && json.required.includes(DATA_KEY);
}

/**
 * The data schema of `json`: a document schema unwrapped (the SDK's `fromDocumentSchema`), a
 * broken one (`isBrokenDocument`) the same way when its `data` is an object, else null; anything
 * else as is.
 */
export function dataSchemaOf(json) {
  if (isDocumentSchema(json)) return fromDocumentSchema(json)?.schema ?? json;
  if (!isBrokenDocument(json)) return json;
  const data = json.properties[DATA_KEY];
  if (!isPlainObject(data)) return null;
  return fromDocumentSchema({
    ...json,
    type: 'object',
    required: [METADATA_KEY, DATA_KEY],
    properties: { [METADATA_KEY]: {}, [DATA_KEY]: data },
  })?.schema ?? null;
}

/** The SDK's metadata definition of the documents of schema `name`. */
export function metadataSchemaOf(name) {
  return toDocumentSchema({ name, schema: {} })?.properties[METADATA_KEY] ?? null;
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

/**
 * A document schema with the fixed parts the SDK gives it (`toDocumentSchema`): the metadata
 * naming `name`, and the data title as its title. `data`, `$defs` and the other root keys stay.
 * Returns `json` itself when nothing changes, and anything but a document schema as is.
 */
export function repairDocument(json, name) {
  if (!isDocumentSchema(json)) return json;
  const { title } = isPlainObject(json.properties[DATA_KEY]) ? json.properties[DATA_KEY] : {};
  const { title: previous, ...rest } = json;
  let repaired = { ...json, title };
  if (title === undefined) repaired = rest;
  else if (previous === undefined) repaired = { title, ...rest };
  repaired.properties = { ...json.properties, [METADATA_KEY]: metadataSchemaOf(name) };
  return sameJson(repaired, json) ? json : repaired;
}

/**
 * `json` as the document schema of `name`: a document schema gets its fixed parts
 * (`repairDocument`); a data schema (`dataSchemaOf`) is wrapped by the SDK.
 */
export function toDocument(json, name) {
  if (!isDocumentSchema(json)) return toDocumentSchema({ name, schema: dataSchemaOf(json) });
  return repairDocument(json, name);
}

/** The model of a new schema: on Helix 6 (`document`) the whole file, with an empty `data`. */
export function createSchemaModel({ name, title, document = false }) {
  const model = createModel({ name, title });
  if (!document) return model;
  return parseSchema(toDocumentSchema({ name, schema: serializeSchema(model) }), {
    name, document: true,
  });
}

/**
 * The fixed nodes of a document model, by id: `document` (the root), `metadata`,
 * `metadata-field` (anything in it) and `data`. Empty for other models.
 */
export function documentRoles(model) {
  const roles = new Map();
  if (!model?.document) return roles;
  [...walk(model)].forEach(({ node, def, pointer }) => {
    if (def) return;
    if (pointer === '') roles.set(node.id, 'document');
    else if (pointer === METADATA_POINTER) roles.set(node.id, 'metadata');
    else if (pointer.startsWith(`${METADATA_POINTER}/`)) roles.set(node.id, 'metadata-field');
    else if (pointer === DATA_POINTER) roles.set(node.id, 'data');
  });
  return roles;
}

export const documentRole = (model, nodeId) => documentRoles(model).get(nodeId) ?? null;

/** Roles of the nodes the author can't change at all. */
export const isReadOnlyRole = (role) => role === 'metadata' || role === 'metadata-field';

/** Whether fields can be added to `role`'s node: not at the root or in the metadata. */
export const takesFields = (role) => role === null || role === 'data';

/** The `data` node of a document model, or null. */
export function dataNode(model) {
  if (!model?.document) return null;
  return model.root.children?.find((child) => child.key === DATA_KEY) ?? null;
}

/**
 * The editor's own checks of a document model's fixed parts (the SDK checks the document
 * shape): the metadata must be the SDK's, naming this schema, and the document's title must be
 * the data title. The editor keeps both so (`repairDocument` on read, `updateNode` on edits);
 * only edits on the Code page can change them. The errors block saving.
 */
export function documentIssues(model) {
  if (!model?.document) return [];
  const metadata = model.root.children?.find((child) => child.key === METADATA_KEY);
  const json = serializeSchema(model);
  if (!metadata || !isDocumentSchema(json)) {
    return [{
      code: 'document-shape',
      severity: 'error',
      message: 'The schema file must have exactly two fields, "metadata" and "data". '
        + 'Restore them on the Code page.',
      nodeId: model.root.id,
      schemaPath: '',
    }];
  }
  const issues = [];
  if (!sameJson(serializeNode(metadata, () => undefined), metadataSchemaOf(model.name))) {
    issues.push({
      code: 'document-metadata',
      severity: 'error',
      message: `The metadata is defined by Adobe and must name this schema "${model.name}". `
        + 'Restore it on the Code page.',
      nodeId: metadata.id,
      schemaPath: METADATA_POINTER,
    });
  }
  const data = dataNode(model);
  if (data && model.root.title !== data.title) {
    issues.push({
      code: 'document-title',
      severity: 'error',
      message: 'The schema title must be the same as the title of "data". '
        + 'Edit either title to set both.',
      nodeId: model.root.id,
      schemaPath: '',
      field: 'title',
    });
  }
  return issues;
}
