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
// Authoring model → JSON Schema. Deterministic, so the string form doubles as the dirty check.

import { FORMAT_VARIANTS, SEMANTIC_VARIANTS } from './elements.js';
import { encodePointerToken } from './pointer.js';
import { sharedSchemaId } from './shared.js';
import { DEFS_KEYWORD, defsKeywordOf } from './query.js';

function defRef(name, keyword) {
  return `#/${keyword}/${encodePointerToken(name)}`;
}

const hasText = (value) => typeof value === 'string' && value !== '';

function put(out, key, value) {
  if (value !== undefined) out[key] = value;
}

function putText(out, node) {
  if (hasText(node.title)) out.title = node.title;
  if (hasText(node.description)) out.description = node.description;
}

function putValueKeywords(out, node) {
  put(out, 'default', node.default);
  if (typeof node.readOnly === 'boolean') out.readOnly = node.readOnly;
}

function serializeStringKeywords(out, node) {
  const { variant } = node;
  if (FORMAT_VARIANTS.includes(variant)) out.format = variant;
  if (SEMANTIC_VARIANTS.includes(variant)) out['x-semantic-type'] = variant;
  if (variant === 'choice') put(out, 'enum', Array.isArray(node.enum) ? [...node.enum] : node.enum);
  put(out, 'minLength', node.minLength);
  put(out, 'maxLength', node.maxLength);
  put(out, 'pattern', node.pattern);
}

function appendExtras(out, extras) {
  if (!extras) return out;
  Object.entries(extras).forEach(([key, value]) => {
    // Own keys only, set as data: `__proto__` or `toString` are keywords too.
    if (!Object.hasOwn(out, key)) {
      Object.defineProperty(out, key, {
        value, enumerable: true, writable: true, configurable: true,
      });
    }
  });
  return out;
}

/**
 * `defName(id)` resolves component ids to names; `keyword` is where they are saved
 * (`defsKeywordOf`).
 */
export function serializeNode(node, defName, keyword = DEFS_KEYWORD) {
  if (!node) return undefined;
  if (node.kind === 'unsupported') return node.raw;

  const out = {};
  if (node.kind === 'ref') {
    out.$ref = defRef(defName(node.refDefId) ?? '', keyword);
    putText(out, node);
    if (typeof node.readOnly === 'boolean') out.readOnly = node.readOnly;
    return appendExtras(out, node.extras);
  }
  if (node.kind === 'shared') {
    out.$ref = sharedSchemaId(node.variant, node.sharedVersion);
    putText(out, node);
    if (Array.isArray(node.requiredProperties)) out.required = [...node.requiredProperties];
    putValueKeywords(out, node);
    return appendExtras(out, node.extras);
  }

  if (!node.missingType) out.type = node.kind;
  putText(out, node);
  if (node.kind === 'string') serializeStringKeywords(out, node);
  if (node.kind === 'number' || node.kind === 'integer') {
    put(out, 'minimum', node.minimum);
    put(out, 'maximum', node.maximum);
  }
  if (node.kind === 'array') {
    put(out, 'minItems', node.minItems);
    put(out, 'maxItems', node.maxItems);
  }
  putValueKeywords(out, node);

  if (node.kind === 'object') {
    const children = node.children ?? [];
    const properties = Object.fromEntries(
      children.map((child) => [child.key, serializeNode(child, defName, keyword)]),
    );
    // In property order, once: siblings can share a key while a duplicate-key error is open.
    const required = Object.keys(properties)
      .filter((key) => children.some((child) => child.key === key && child.required));
    if (required.length) out.required = required;
    out.properties = properties;
  }
  if (node.kind === 'array' && node.item) out.items = serializeNode(node.item, defName, keyword);

  return appendExtras(out, node.extras);
}

export function defNameResolver(model) {
  const names = new Map(model.defs.map((def) => [def.id, def.name]));
  return (id) => names.get(id);
}

export function serializeSchema(model) {
  const defName = defNameResolver(model);
  const keyword = defsKeywordOf(model);
  const out = {};
  const { $schema, ...otherRootExtras } = model.rootExtras ?? {};
  if ($schema !== undefined) out.$schema = $schema;
  Object.assign(out, otherRootExtras);
  if (model.defs.length) {
    out[keyword] = Object.fromEntries(
      model.defs.map((def) => [def.name, serializeNode(def.node, defName, keyword)]),
    );
  }
  const root = serializeNode(model.root, defName, keyword);
  return { ...out, ...(root && typeof root === 'object' && !Array.isArray(root) ? root : {}) };
}

export function stringifySchema(model) {
  return JSON.stringify(serializeSchema(model), null, 2);
}
