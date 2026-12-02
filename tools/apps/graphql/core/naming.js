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
// GraphQL names for schema ids and keys, and the names Content AI reserves.

// Built-in names and the fixed names of the API that Content AI generates.
export const RESERVED_TYPE_NAMES = new Set([
  'Query', 'Mutation', 'Subscription',
  'String', 'Int', 'Float', 'Boolean', 'ID',
  'JSON', 'Date', 'Time', 'DateTime',
  'PageInfo', 'SortDirection',
  'StringCondition', 'IntCondition', 'FloatCondition',
  'DateCondition', 'BooleanCondition', 'ExistsCondition',
]);

const words = (value) => String(value ?? '')
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .split(/[^A-Za-z0-9]+/)
  .filter(Boolean);

export function pascal(value) {
  const result = words(value)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join('');
  if (!result) return 'Type';
  return /^[A-Za-z]/.test(result) ? result : `T${result}`;
}

export function singular(value) {
  if (/ies$/.test(value)) return `${value.slice(0, -3)}y`;
  if (/(ss|us)$/.test(value)) return value;
  if (/s$/.test(value)) return value.slice(0, -1);
  return value;
}

export function toTypeName(value) {
  const name = pascal(value);
  return RESERVED_TYPE_NAMES.has(name) ? `${name}Type` : name;
}

export function toFieldName(key) {
  const name = String(key).replace(/[^_A-Za-z0-9]/g, '_');
  if (/^__/.test(name)) return `f${name}`;
  return /^[_A-Za-z]/.test(name) ? name : `_${name}`;
}

export const firstFree = ({ isTaken, make, i = 2 }) => (isTaken(make(i))
  ? firstFree({ isTaken, make, i: i + 1 })
  : make(i));

// Content AI generates <Type>Page, <Type>Filter… and <Type>OrderBy… types.
const isGeneratedFor = (name, type) => name === `${type}Page`
  || name.startsWith(`${type}Filter`)
  || name.startsWith(`${type}OrderBy`);

export const collides = (a, b) => a === b || isGeneratedFor(a, b) || isGeneratedFor(b, a);

// A name that is neither used nor generated for another type. A name generated
// for a type gets an underscore after it (ProductFilter → Product_Filter), as
// generated names never contain one; other clashes get a number.
export function freeName(name, types) {
  const owner = [...types].find((type) => isGeneratedFor(name, type));
  if (owner) return freeName(`${owner}_${name.slice(owner.length)}`, types);
  const isTaken = (candidate) => RESERVED_TYPE_NAMES.has(candidate)
    || [...types].some((type) => collides(candidate, type));
  return isTaken(name) ? firstFree({ isTaken, make: (i) => `${name}${i}` }) : name;
}

export function describeCollision(name, other) {
  if (name === other) return `both produce the GraphQL type "${name}"`;
  const [type, generated] = isGeneratedFor(name, other) ? [other, name] : [name, other];
  return `produce the GraphQL types "${other}" and "${name}", but Content AI reserves names like "${generated}" for the generated types of "${type}"`;
}
