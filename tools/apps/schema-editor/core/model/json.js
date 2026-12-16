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
// Plain JSON values.

export const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Keywords holding values, not schemas: a `$ref` key in them is data.
const DATA_KEYWORDS = ['const', 'default', 'enum', 'examples'];
// Keywords whose keys are names (of properties, components…), each holding a schema.
const NAME_KEYWORDS = ['properties', 'patternProperties', 'dependentSchemas', '$defs', 'definitions'];

/**
 * Schema `json` with every `$ref` that `move` returns a new pointer for rewritten (`move` returns
 * null to keep one). Values in data keywords stay as they are. `names` reads the keys of `json`
 * as names (as in `properties`), not keywords. Unchanged subtrees are returned as they are.
 */
export function mapRefs(json, move, { names = false } = {}) {
  if (Array.isArray(json)) {
    const items = json.map((item) => mapRefs(item, move));
    return items.some((item, i) => item !== json[i]) ? items : json;
  }
  if (!isPlainObject(json)) return json;
  let changed = false;
  const entries = Object.entries(json).map(([key, value]) => {
    let next = value;
    if (names) next = mapRefs(value, move);
    else if (key === '$ref' && typeof value === 'string') next = move(value) ?? value;
    else if (!DATA_KEYWORDS.includes(key)) {
      next = mapRefs(value, move, { names: NAME_KEYWORDS.includes(key) });
    }
    if (next !== value) changed = true;
    return [key, next];
  });
  return changed ? Object.fromEntries(entries) : json;
}
