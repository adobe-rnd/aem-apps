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

// Rule keywords an element schema can carry on any property.
export const SELECT = 'x-msm-select';
export const ATTRIBUTE = 'x-msm-attr';

const SKIPPED_BLOCKS = ['metadata', 'section-metadata'];

const textOf = (node) => (node.textContent ?? '').replace(/\s+/g, ' ').trim();

export function readBlocks(doc) {
  const counts = new Map();
  return [...doc.querySelectorAll('main > div > div[class]')].flatMap((element) => {
    const [name] = element.className.trim().split(/\s+/);
    if (!name || SKIPPED_BLOCKS.includes(name)) return [];
    const index = counts.get(name) ?? 0;
    counts.set(name, index + 1);
    return [{ name, index, element }];
  });
}

export function readMetadata(doc) {
  const rows = doc.querySelectorAll('main div.metadata > div');
  return Object.fromEntries([...rows].flatMap((row) => {
    const [key, value] = row.children;
    if (!key || !value) return [];
    return [[textOf(key).toLowerCase(), textOf(value)]];
  }));
}

const resolve = (schema, root) => {
  const ref = schema?.$ref;
  if (!ref?.startsWith('#/')) return schema;
  const target = ref.slice(2).split('/').reduce((node, key) => node?.[key], root);
  return target ? resolve(target, root) : schema;
};

export function hasRules(schema, root = schema, seen = new Set()) {
  const node = resolve(schema, root);
  if (!node || seen.has(node)) return false;
  seen.add(node);
  if (node[SELECT]) return true;
  if (node.type === 'object') {
    return Object.values(node.properties ?? {}).some((child) => hasRules(child, root, seen));
  }
  if (node.type === 'array') return hasRules(node.items, root, seen);
  return false;
}

const matches = (scope, selector) => {
  if (!selector || selector === ':scope') return [scope];
  return [...scope.querySelectorAll(selector)];
};

function readValue(node, schema) {
  const attribute = schema[ATTRIBUTE];
  let raw;
  if (attribute) raw = node.getAttribute(attribute) ?? undefined;
  else if (node.tagName === 'IMG') raw = node.getAttribute('src') ?? undefined;
  else if (schema['x-semantic-type'] === 'rich-text') raw = node.innerHTML.trim();
  else raw = textOf(node);
  if (raw === undefined || raw === '') return undefined;
  if (schema.type === 'number' || schema.type === 'integer') {
    const number = Number(raw.replace(/[^0-9.+-]/g, ''));
    return Number.isFinite(number) ? number : undefined;
  }
  if (schema.type === 'boolean') return !['false', 'no', '0'].includes(raw.toLowerCase());
  return raw;
}

function mapNode(schema, scope, root) {
  const node = resolve(schema, root);
  if (!node) return undefined;
  if (node.type === 'array') {
    const items = resolve(node.items, root);
    if (!node[SELECT] || !items) return undefined;
    const values = matches(scope, node[SELECT])
      .map((match) => (items.type === 'object'
        ? mapNode({ ...items, [SELECT]: ':scope' }, match, root)
        : readValue(match, items)))
      .filter((value) => value !== undefined);
    return values.length ? values : undefined;
  }
  if (node.type === 'object') {
    const [inner] = matches(scope, node[SELECT]);
    if (!inner) return undefined;
    const entries = Object.entries(node.properties ?? {})
      .map(([key, child]) => [key, mapNode(child, inner, root)])
      .filter(([, value]) => value !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  if (!node[SELECT]) return undefined;
  const [match] = matches(scope, node[SELECT]);
  return match ? readValue(match, node) : undefined;
}

export function applyRules(schema, element) {
  return mapNode({ ...schema, [SELECT]: ':scope' }, element, schema) ?? {};
}
