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
const escapeKey = (key) => key.replaceAll('~', '~0').replaceAll('/', '~1').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The annotated fields of a schema, each with a pattern for its form pointers. */
export function annotatedFields(schema) {
  const lookup = (ref) => ref.replace(/^#\//, '').split('/')
    .map((k) => k.replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce((n, k) => n?.[k], schema);
  const out = [];
  const walk = (raw, pointer, seen) => {
    let node = raw;
    if (raw?.$ref) {
      if (seen.has(raw.$ref)) return; // a component inside itself: forms can't draw it anyway
      node = { ...lookup(raw.$ref), ...raw };
      seen = new Set([...seen, raw.$ref]); // eslint-disable-line no-param-reassign
    }
    if (!node || typeof node !== 'object') return;
    const semantic = node['x-semantic-type'];
    // Prefer x-reference / x-taxonomy annotations; fall back to legacy x-semantic-type
    let kind = ['reference', 'tags', 'asset'].includes(semantic) ? semantic : null;
    if (node['x-reference']) kind = 'reference';
    if (node['x-taxonomy'] && node.type === 'array') kind = 'tags';
    const field = {
      pattern: new RegExp(`^${pointer}$`),
      kind,
      schemas: node['x-reference']?.schemas ?? [],
      taxonomy: node['x-taxonomy']?.path ?? '/taxonomy',
      category: node['x-taxonomy']?.category ?? null,
      unique: node['x-unique'] === true,
      translatable: node['x-translatable'] === true,
      key: pointer.split('/').pop(),
    };
    if (field.kind || field.unique || field.translatable) out.push(field);
    if (kind === 'tags') return;
    Object.entries(node.properties ?? {}).forEach(([k, child]) => walk(child, `${pointer}/${escapeKey(k)}`, seen));
    if (node.items) walk(node.items, `${pointer}/\\d+`, seen);
    // a list entry that is one of several models (page sections): each model's fields
    (node.oneOf ?? []).forEach((variant) => walk(variant, pointer, seen));
  };
  walk(schema, '/data', new Set());
  return out;
}

/**
 * A tag field's choices: the taxonomy sheet's tags in the field's category ({ value, label }),
 * then any tag the record holds that the sheet doesn't list, so it can still be removed.
 */
export function tagChoices(rows, field, selected = []) {
  const listed = rows
    .filter((row) => typeof row?.tag === 'string' && row.tag
      && (!field.category || row.category === field.category))
    .map((row) => ({ value: row.tag, label: row.title || row.tag }));
  const extra = selected
    .filter((tag) => typeof tag === 'string' && tag && !listed.some((c) => c.value === tag))
    .map((tag) => ({ value: tag, label: `${tag} (not in the taxonomy)` }));
  return [...listed, ...extra];
}

/**
 * The published record of the same model that already holds this value in this field
 * (x-unique), by path; null when the value is free or empty.
 * `records`: [{ path, schemaName, data }], the site's live index.
 */
export function uniqueClash(records, {
  schemaName, path, key, value,
}) {
  const wanted = typeof value === 'string' ? value.trim() : '';
  if (!wanted) return null;
  return records.find((r) => r.schemaName === schemaName && r.path !== path
    && r.data?.[key] === wanted)?.path ?? null;
}
