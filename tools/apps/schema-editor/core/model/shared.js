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
// Shared schemas (an image, a file) belong to the SC SDK: a schema references one by its `$id`
// and the SDK fixes its shape. Everything about them is read from the SDK's `getSharedSchema`;
// the editor only chooses which ones its palette offers (see `ELEMENTS`).

import { getSharedSchema } from '../../../../deps/da-sc-sdk/dist/index.js';

const cache = new Map();

/** The SDK's shared schema `name` at `version`, or null when the SDK has none. */
function sharedSchema(name, version) {
  const id = `${name}@${version}`;
  if (!cache.has(id)) {
    let schema = null;
    try {
      schema = getSharedSchema({ name, version }).schema ?? null;
    } catch {
      // Not a shared schema the SDK knows.
    }
    cache.set(id, schema);
  }
  return cache.get(id);
}

export const sharedSchemaId = (name, version) => sharedSchema(name, version)?.$id;

const SHARED_PATH = /^\/schemas\/shared\/([^/]+)\/versions\/([^/]+)$/;

/**
 * `{ name, version }` of the shared schema whose `$id` is `ref`, or null when the SDK has none:
 * an element's (an image, a file), or one the editor places itself (a document's metadata).
 */
export function sharedSchemaRef(ref) {
  let match = null;
  try {
    match = SHARED_PATH.exec(new URL(ref).pathname);
  } catch {
    return null;
  }
  if (!match) return null;
  const [, name, version] = match;
  return sharedSchemaId(name, version) === ref ? { name, version } : null;
}

/** The SDK's shared schema of a `shared` node, or null. */
export function sharedSchemaOf(node) {
  return node?.kind === 'shared' ? sharedSchema(node.variant, node.sharedVersion) : null;
}

/** A shared node's properties, in schema order: `{ key, title, type, required }`. */
export function sharedProperties(node) {
  const schema = sharedSchemaOf(node);
  return Object.entries(schema?.properties ?? {}).map(([key, property]) => ({
    key,
    title: property.title ?? key,
    type: property.type,
    required: !!schema.required?.includes(key),
  }));
}

/** Properties a schema may additionally require: the ones the shared schema leaves optional. */
export const optionalProperties = (node) => sharedProperties(node).filter((p) => !p.required);
