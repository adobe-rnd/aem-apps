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
/**
 * The fields the schema marks "format": "fragment", as patterns for the form's field
 * pointers (/data/announcement, /data/tabs/0/opens…). Read from the schema itself:
 * the structured content SDK drops formats it doesn't know.
 */
// eslint-disable-next-line import/prefer-default-export
export function fragmentFields(schema) {
  const escape = (key) => key.replaceAll('~', '~0').replaceAll('/', '~1')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lookup = (ref) => ref.replace(/^#\//, '').split('/')
    .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce((n, key) => n?.[key], schema);
  // Follows a chain of local $refs; a ref already followed on this branch isn't followed again.
  const resolve = (node, refs) => {
    if (!node || typeof node !== 'object') return null;
    const own = { ...node };
    delete own.$ref;
    let field = node;
    const seen = new Set(refs);
    while (field.$ref) {
      const { $ref, ...rest } = field;
      const target = seen.has($ref) ? null : lookup($ref);
      seen.add($ref);
      if (!target || typeof target !== 'object') {
        field = rest;
        break;
      }
      field = { ...target, ...rest, properties: { ...target.properties, ...rest.properties } };
    }
    return { field, seen, own };
  };
  const patterns = [];
  const walk = (node, pointer, refs) => {
    const resolved = resolve(node, refs);
    if (!resolved) return;
    const { field, seen, own } = resolved;
    const refsFor = (isOwn) => (isOwn ? refs : seen);
    if (field.format === 'fragment') patterns.push(new RegExp(`^${pointer}$`));
    Object.entries(field.properties ?? {})
      .forEach(([key, child]) => walk(child, `${pointer}/${escape(key)}`, refsFor(own.properties?.[key])));
    if (field.items) walk(field.items, `${pointer}/\\d+`, refsFor(own.items));
    ['oneOf', 'anyOf', 'allOf'].forEach((keyword) => (field[keyword] ?? [])
      .forEach((option) => walk(option, pointer, refsFor(own[keyword]))));
  };
  walk(schema, '/data', new Set());
  return patterns;
}
