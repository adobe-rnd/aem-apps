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
// JSON Schema → authoring model. Never throws: it only records what it found (parts the editor
// can't edit keep a `reason` and are kept as-is, other keywords land in `extras`). Whether the
// schema is valid is the SDK's call (see sdk.js).

import { FORMAT_VARIANTS, SEMANTIC_VARIANTS, createId } from './elements.js';
import { sharedSchemaRef } from './shared.js';
import { decodePointerToken } from './pointer.js';
import { isPlainObject } from './json.js';
import { DEFS_KEYWORD, LEGACY_DEFS_KEYWORD } from './query.js';

const TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array'];
const COMPOSITION = ['allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else'];
const ROOT_ONLY_KEYWORDS = Object.freeze(['$schema', '$id', '$vocabulary']);
// Keywords next to a shared `$ref` that the inspector edits.
const SHARED_ANNOTATIONS = Object.freeze(['title', 'description', 'readOnly', 'default']);

function unsupported(json, reason, fields = {}) {
  return {
    id: createId(), kind: 'unsupported', reason, raw: json, title: '', ...fields,
  };
}

function inferType(json) {
  if ('properties' in json || 'required' in json) return 'object';
  if ('items' in json || 'minItems' in json || 'maxItems' in json) return 'array';
  const stringHints = ['enum', 'format', 'x-semantic-type', 'minLength', 'maxLength', 'pattern'];
  if (stringHints.some((k) => k in json)) return 'string';
  if ('minimum' in json || 'maximum' in json) return 'number';
  return null;
}

function stringVariant(json) {
  if ('enum' in json) return 'choice';
  if (FORMAT_VARIANTS.includes(json.format)) return json.format;
  if (SEMANTIC_VARIANTS.includes(json['x-semantic-type'])) return json['x-semantic-type'];
  return 'text';
}

function modelledKeywords(kind, variant) {
  const keys = ['type', 'title', 'description', 'default', 'readOnly'];
  if (kind === 'string') {
    keys.push('minLength', 'maxLength', 'pattern');
    if (variant === 'choice') keys.push('enum');
    if (FORMAT_VARIANTS.includes(variant)) keys.push('format');
    if (SEMANTIC_VARIANTS.includes(variant)) keys.push('x-semantic-type');
  }
  if (kind === 'number' || kind === 'integer') keys.push('minimum', 'maximum');
  if (kind === 'object') keys.push('properties', 'required');
  if (kind === 'array') keys.push('items', 'minItems', 'maxItems');
  return keys;
}

/** `node` keeping the keys of `json` the model doesn't (`modelled`) as its `extras`. */
function withExtras(node, json, modelled) {
  // `fromEntries` sets keys as data, so `__proto__` stays a keyword.
  const extras = Object.fromEntries(Object.entries(json)
    .filter(([key]) => !modelled.includes(key)));
  if (Object.keys(extras).length) node.extras = extras;
  return node;
}

function assign(target, json, keys) {
  keys.forEach((key) => {
    if (json[key] !== undefined) target[key] = json[key];
  });
}

/** A saved field without a label: lint lets it be, as forms already show a fallback for it. */
function markUntitled(node) {
  if (!String(node.title ?? '').trim()) node.savedUntitled = true;
}

/** A `$ref` to a shared schema (an image, a file): a field whose shape the SDK owns. */
function parseSharedRef(json, { name, version }) {
  const node = {
    id: createId(), kind: 'shared', variant: name, sharedVersion: version, title: '',
  };
  assign(node, json, SHARED_ANNOTATIONS);
  markUntitled(node);
  const modelled = ['$ref', ...SHARED_ANNOTATIONS];
  if (Array.isArray(json.required)) {
    node.requiredProperties = [...json.required];
    modelled.push('required');
  }
  return withExtras(node, json, modelled);
}

function parseRef(json, ctx) {
  const ref = json.$ref;
  const shared = sharedSchemaRef(ref);
  if (shared) return parseSharedRef(json, shared);
  if (typeof ref !== 'string' || !ref.startsWith('#')) {
    return unsupported(json, 'R8-external-ref');
  }
  const { defsPrefix } = ctx;
  if (!ref.startsWith(defsPrefix) || ref.slice(defsPrefix.length).includes('/')) {
    return unsupported(json, 'R8-non-defs-ref');
  }
  const name = decodePointerToken(ref.slice(defsPrefix.length));
  const defId = ctx.defIds.get(name);
  if (!defId) return unsupported(json, 'R8-unresolved-ref');
  const node = {
    id: createId(), kind: 'ref', refDefId: defId, title: '',
  };
  assign(node, json, ['title', 'description', 'readOnly']);
  return withExtras(node, json, ['$ref', 'title', 'description', 'readOnly']);
}

function parseNode(json, ctx) {
  if (!isPlainObject(json)) return unsupported(json, 'invalid-node');
  if ('$ref' in json) return parseRef(json, ctx);
  if (COMPOSITION.some((k) => k in json)) return unsupported(json, 'unsupported-composition');

  let kind = json.type;
  let missingType = false;
  if (kind === undefined) {
    kind = inferType(json);
    if (!kind) return unsupported(json, 'R1-missing-type');
    missingType = true;
  }
  if (Array.isArray(kind)) return unsupported(json, 'R3-type-array');
  if (!TYPES.includes(kind)) return unsupported(json, 'R2-unsupported-type');
  if (kind === 'array' && 'items' in json && !isPlainObject(json.items)) {
    return unsupported(json, Array.isArray(json.items) ? 'R6-tuple-items' : 'invalid-node');
  }
  if (kind === 'object' && 'properties' in json && !isPlainObject(json.properties)) {
    return unsupported(json, 'invalid-node');
  }

  const node = { id: createId(), kind, title: '' };
  if (missingType) node.missingType = true;
  const variant = kind === 'string' ? stringVariant(json) : undefined;
  if (variant) node.variant = variant;

  assign(node, json, ['title', 'description', 'default', 'readOnly']);
  markUntitled(node);
  if (kind === 'string') {
    assign(node, json, ['minLength', 'maxLength', 'pattern']);
    if (variant === 'choice') node.enum = Array.isArray(json.enum) ? [...json.enum] : json.enum;
  }
  if (kind === 'number' || kind === 'integer') assign(node, json, ['minimum', 'maximum']);
  if (kind === 'array') {
    assign(node, json, ['minItems', 'maxItems']);
    node.item = 'items' in json ? parseNode(json.items, ctx) : null;
  }

  const modelled = modelledKeywords(kind, variant);
  if (kind === 'object') {
    const properties = json.properties ?? {};
    const required = Array.isArray(json.required) ? json.required : [];
    if (!Array.isArray(json.required) && json.required !== undefined) {
      modelled.splice(modelled.indexOf('required'), 1);
    }
    node.children = Object.entries(properties).map(([key, child]) => ({
      ...parseNode(child, ctx),
      key,
      keyLocked: true,
      keyManual: true,
      savedKey: key,
      ...(required.includes(key) ? { required: true } : {}),
    }));
    const unknown = required.filter((key) => !Object.hasOwn(properties, key));
    if (unknown.length) node.requiredUnknown = unknown;
  }

  return withExtras(node, json, modelled);
}

/**
 * The authoring model of `json`; `name` is the schema's file name. `document`: `json` is a
 * Helix 6 document schema, whose root and metadata are fixed (see document.js).
 */
// eslint-disable-next-line import/prefer-default-export
export function parseSchema(json, { name = '', document = false } = {}) {
  const source = isPlainObject(json) ? json : {};
  // An older schema with only the draft-07 `definitions` keeps it until the author updates it.
  const defsKeyword = source.$defs === undefined && isPlainObject(source[LEGACY_DEFS_KEYWORD])
    ? LEGACY_DEFS_KEYWORD : DEFS_KEYWORD;
  const rawDefs = isPlainObject(source[defsKeyword]) ? source[defsKeyword] : {};
  const defIds = new Map(Object.keys(rawDefs).map((defName) => [defName, createId()]));
  const ctx = { defIds, defsPrefix: `#/${defsKeyword}/` };

  const defs = Object.entries(rawDefs).map(([defName, defJson]) => ({
    id: defIds.get(defName),
    name: defName,
    node: parseNode(defJson, ctx),
  }));

  const rootExtras = {};
  const rootJson = {};
  Object.entries(source).forEach(([key, value]) => {
    if (ROOT_ONLY_KEYWORDS.includes(key)) rootExtras[key] = value;
    // The components, when an object, are parsed above.
    else if (key !== defsKeyword || !isPlainObject(value)) rootJson[key] = value;
  });

  let root;
  if (!isPlainObject(json)) {
    root = unsupported(json, 'R11-root-type');
  } else {
    root = parseNode(rootJson, ctx);
    if (root.kind !== 'object' && root.kind !== 'array' && root.kind !== 'unsupported') {
      root = unsupported(rootJson, 'R11-root-type');
    }
  }

  const model = {
    version: 1, name, root, defs, rootExtras,
  };
  if (defsKeyword !== DEFS_KEYWORD) model.defsKeyword = defsKeyword;
  if (document) model.document = true;
  return model;
}
