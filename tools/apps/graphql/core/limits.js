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
import { Kind } from '../../../deps/graphql/dist/index.js';

// Content AI's limits on an endpoint's SDL and on what it derives from it.

const MAX_SDL_BYTES = 64 * 1024;
const MAX_INDEXED_FIELDS = 1000;
const MAX_GENERATED_TYPES = 1000;
const MAX_KEY_LEVEL = 10;

const namedTypeOf = (type) => (type.kind === Kind.NAMED_TYPE
  ? type.name.value
  : namedTypeOf(type.type));

const isListType = (type) => type.kind === Kind.LIST_TYPE
  || (type.kind === Kind.NON_NULL_TYPE && isListType(type.type));

const sourceKey = (field) => field.directives
  .find(({ name }) => name.value === 'source')?.arguments[0].value.value ?? field.name.value;

// Text keys sort only if the index enables their filter; these always sort.
const ALWAYS_SORTABLE = new Set(['Int', 'Float', 'Date', 'DateTime']);

const NONE = {
  keys: 0, filters: 0, sure: 0, any: 0, sureTypes: 0, anyTypes: 0,
};
const add = (a, b) => Object.fromEntries(Object.keys(NONE).map((key) => [key, a[key] + b[key]]));

// What Content AI derives from each document type. Keys: every scalar field
// except JSON, through objects and lists, down to MAX_KEY_LEVEL with the
// document's own fields at level 1. A filter type for each object with keys,
// and an orderBy type for each object with sortable keys: not Boolean, not in
// a list, no whitespace in the key. `sure` counts number and date keys only,
// `any` text keys too.
function measure({ definitions, roots }) {
  const objects = new Map(definitions
    .filter(({ kind }) => kind === Kind.OBJECT_TYPE_DEFINITION)
    .map((def) => [def.name.value, def]));
  const memo = new Map();
  const walk = (name, level, unsortable) => {
    if (level > MAX_KEY_LEVEL) return NONE;
    const memoKey = `${name}@${level}@${unsortable}`;
    if (!memo.has(memoKey)) {
      const sum = objects.get(name).fields.reduce((acc, field) => {
        const target = namedTypeOf(field.type);
        const blocked = unsortable || isListType(field.type) || /\s/.test(sourceKey(field));
        if (objects.has(target)) return add(acc, walk(target, level + 1, blocked));
        if (target === 'JSON') return acc;
        const sortable = !blocked && target !== 'Boolean';
        return add(acc, {
          ...NONE,
          keys: 1,
          sure: sortable && ALWAYS_SORTABLE.has(target) ? 1 : 0,
          any: sortable ? 1 : 0,
        });
      }, NONE);
      memo.set(memoKey, {
        ...sum,
        filters: sum.filters + (sum.keys ? 1 : 0),
        sureTypes: sum.sureTypes + (sum.sure ? 1 : 0),
        anyTypes: sum.anyTypes + (sum.any ? 1 : 0),
      });
    }
    return memo.get(memoKey);
  };
  return roots.map(({ id, root }) => ({ id, ...walk(root, 1, /\s/.test(id)) }));
}

const formatCount = (value) => value.toLocaleString('en-US');

export default function checkLimits({ sdl, definitions, roots }) {
  const errors = [];
  const warnings = [];
  const bytes = new TextEncoder().encode(sdl).length;
  if (bytes > MAX_SDL_BYTES) {
    errors.push(`The generated SDL has ${formatCount(bytes)} bytes; Content AI accepts at most 64 KiB (${formatCount(MAX_SDL_BYTES)} bytes).`);
  }
  const counts = measure({ definitions, roots });
  const total = (count) => counts.reduce((sum, item) => sum + count(item), 0);
  const detail = (count) => counts.map((item) => `"${item.id}": ${formatCount(count(item))}`).join(', ');
  const keys = ({ keys: value }) => value;
  if (total(keys) > MAX_INDEXED_FIELDS) {
    errors.push(`The generated SDL has ${formatCount(total(keys))} indexed fields (${detail(keys)}); Content AI accepts at most ${formatCount(MAX_INDEXED_FIELDS)}. Remove fields, or object types that refer to themselves more than once.`);
  }
  const fewest = ({ filters, sureTypes }) => filters + sureTypes;
  const most = ({ filters, anyTypes }) => filters + anyTypes;
  if (total(fewest) > MAX_GENERATED_TYPES) {
    errors.push(`The generated SDL needs ${formatCount(total(fewest))} generated filter and sort types (${detail(fewest)}); Content AI accepts at most ${formatCount(MAX_GENERATED_TYPES)}. Remove nested objects, or object types that refer to themselves.`);
  } else if (total(most) > MAX_GENERATED_TYPES) {
    warnings.push(`The generated SDL needs ${formatCount(total(fewest))} to ${formatCount(total(most))} generated filter and sort types, depending on which text keys have filtering enabled in the index; Content AI rejects the endpoint above ${formatCount(MAX_GENERATED_TYPES)}.`);
  }
  const toProblem = (message) => ({ schemaId: '', pointer: '', message });
  return { errors: errors.map(toProblem), warnings: warnings.map(toProblem) };
}
