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
/*
 * References for delivery. A reference field (`x-reference` on a string) stores the site path of
 * another record. The SC SDK has no reference type, so delivery returns that path as it is and
 * every app fetches the linked record itself. This resolves them in one place, in the pattern
 * headless CMSs use for linked entries: the record comes back unchanged, plus `references`, every
 * record it links to (by path), up to `depth` links away. An app that reads the path keeps working;
 * an app that wants the linked content reads it from `references`.
 *
 *   { metadata, data: { alert: '/alerts/torres' },
 *     references: { '/alerts/torres': { metadata, data } },
 *     unresolved: [{ from: '/adventures/w-trek', pointer: '/data/alert', path: '/alerts/gone' }] }
 *
 * Pure: the records and schemas are fetched by the caller (adapters/references.js).
 */
import { annotatedFields } from './annotations.js';

/** The furthest links away that are followed, and the most linked records one resolve reads. */
export const MAX_DEPTH = 3;
export const MAX_RECORDS = 50;

/** A site path a reference may hold: one leading slash, no scheme, no `..` segment. */
export const isRecordPath = (value) => typeof value === 'string'
  && /^\/[^/]/.test(value) && !value.includes('//') && !value.split('/').includes('..');

const escapeKey = (key) => key.replaceAll('~', '~0').replaceAll('/', '~1');

/** The reference fields of a data schema (each with a pattern for its pointers). */
export const referenceFields = (schema) => (schema ? annotatedFields(schema) : [])
  .filter((f) => f.kind === 'reference');

/** Every reference a record's data holds: [{ pointer, path }], in document order. */
export function referencesIn(data, fields) {
  if (!fields.length) return [];
  const out = [];
  const walk = (value, pointer) => {
    if (typeof value === 'string') {
      const isReference = isRecordPath(value) && fields.some((f) => f.pattern.test(pointer));
      if (isReference) out.push({ pointer, path: value });
    } else if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${pointer}/${i}`));
    } else if (value && typeof value === 'object') {
      Object.entries(value).forEach(([k, v]) => walk(v, `${pointer}/${escapeKey(k)}`));
    }
  };
  walk(data, '/data');
  return out;
}

/**
 * The record with the records it references, `depth` links away (1 to MAX_DEPTH).
 * @param {{ metadata?: object, data?: object }} document the record ({ metadata, data })
 * @param {object} options
 * @param {object} options.schema the record's data schema
 * @param {(path: string) => Promise<object|null>} options.recordOf a linked record, or null
 * @param {(name: string) => Promise<object|null>} [options.schemaOf] a model's data schema, to
 *   follow a linked record's own references (depth above 1)
 * @param {string} [options.path] the record's own path, so a link back to it isn't read again
 * @param {number} [options.depth]
 */
export async function resolveReferences(document, {
  schema, recordOf, schemaOf = async () => null, path = '', depth = 1,
}) {
  const levels = Math.min(MAX_DEPTH, Math.max(1, Math.trunc(depth) || 1));
  const references = {};
  const unresolved = [];
  const seen = new Set(path ? [path] : []);
  let frontier = [{ from: path, record: document, schema }];
  for (let level = 0; level < levels && frontier.length; level += 1) {
    const links = frontier.flatMap(({ from, record, schema: s }) => referencesIn(
      record?.data,
      referenceFields(s),
    ).map((ref) => ({ ...ref, from })));
    const fresh = [...new Set(links.map((l) => l.path))].filter((p) => !seen.has(p))
      .slice(0, MAX_RECORDS - Object.keys(references).length);
    fresh.forEach((p) => seen.add(p));
    // one level at a time, its reads in parallel
    const readOne = async (p) => [p, await recordOf(p).catch(() => null)];
    // eslint-disable-next-line no-await-in-loop
    const read = await Promise.all(fresh.map(readOne));
    read.filter(([, rec]) => rec).forEach(([p, rec]) => {
      // a record found in another location than the stored path says where (adapters/locales.js)
      const from = rec.path && rec.path !== p ? { path: rec.path } : {};
      references[p] = { ...from, metadata: rec.metadata ?? {}, data: rec.data ?? {} };
    });
    links.filter((l) => seen.has(l.path) && l.path !== path && !references[l.path])
      .forEach((l) => unresolved.push({ from: l.from, pointer: l.pointer, path: l.path }));
    if (level + 1 < levels) {
      // eslint-disable-next-line no-await-in-loop
      frontier = await Promise.all(read.filter(([, rec]) => rec).map(async ([p, rec]) => ({
        from: p, record: rec, schema: await schemaOf(rec.metadata?.schemaName).catch(() => null),
      })));
    }
  }
  return { ...document, references, ...(unresolved.length && { unresolved }) };
}
