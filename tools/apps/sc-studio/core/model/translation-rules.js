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
 * Do-not-translate rules for a model's records. Experience Workspace's translation (da-nx loc, and
 * the localization core in aem-apps) sends a page's HTML to the translation service and leaves out
 * what the site's `.da/translate.json` marks in its `custom-doc-rules` sheet: one row per rule,
 * `{ block, rule }`, where `block` is a block's class and `rule` a query such as `dnt col 1`.
 *
 * A record is stored as blocks (the SC SDK's HTML): `da-form` for its metadata, one block named
 * after the model for its fields (field name | value), and one block per object (an object field,
 * an item of a list of objects, an image). Without rules a translation would also translate the
 * field names, fixed choices, references, dates and URLs, and the record would no longer match its
 * model. These rules translate only text fields:
 *
 *   da-form         do not translate
 *   <every block>   dnt col 1                                   (the field names)
 *                   dnt col 2 if col 1 equals "layout", "alert"  (the fields that aren't text)
 *
 * A text field is a string (or a list of strings) with no `enum`, `format`, `pattern` (codes, IDs,
 * URLs), reference, tag or asset annotation, and an image's alt. When the model marks any field
 * `"x-translatable": true`, only marked fields translate.
 *
 * The same fields, as values: translatableTexts lists a record's title and text values, and
 * withTranslations puts translated ones back (Studio's Translate, adapters/translate.js).
 */

const IMAGE = '/schemas/shared/image/';
const SHARED = 'https://headless.adobe.net/schemas/shared/';

/** A block's class for a key, as the SDK writes it. */
export const blockName = (key) => {
  const name = String(key).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return ['metadata', 'section-metadata'].includes(name) ? `x-${name}` : name || 'block';
};

/** Whether the model marks any field translatable, which limits translation to those fields. */
function anyMarked(node, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return false;
  seen.add(node);
  if (node['x-translatable'] === true) return true;
  return Object.values(node).some((v) => anyMarked(v, seen));
}

// annotations that make a string something other than text: a reference, tags, an asset's URL
const NOT_TEXT = ['reference', 'tags', 'asset'];
const annotated = (n) => Boolean(n?.['x-reference'] || n?.['x-taxonomy'] || NOT_TEXT.includes(n?.['x-semantic-type']));
const isText = (n) => n?.type === 'string' && !n.enum && !n.format && !n.pattern && !annotated(n);

/**
 * The model's components by reference, and each field's kind for translation: `image` (a shared
 * Image; `alt` says whether its alt translates), `shared` (another shared schema), `text`,
 * `texts` (a list of text), `object`, `objects` (a list of objects) or `fixed` (not
 * translated). One reading for translationRules and translatableTexts, so they agree.
 */
function modelReader(schema) {
  const defs = schema?.$defs ?? schema?.definitions ?? {};
  // one object per component, so a component inside itself is recognised
  const deref = (n) => {
    const name = /^#\/(?:\$defs|definitions)\/(.+)$/.exec(n?.$ref ?? '')?.[1];
    return name ? defs[name] : n;
  };
  const marked = anyMarked(schema);
  const allowed = (...nodes) => !marked || nodes.some((n) => n?.['x-translatable'] === true);
  const field = (raw) => {
    const node = deref(raw);
    const item = node?.type === 'array' ? deref(node.items) : null;
    const ref = raw?.$ref ?? '';
    const free = allowed(raw, node) && !annotated(raw) && !annotated(node);
    let kind = 'fixed';
    if (ref.startsWith(SHARED)) kind = ref.includes(IMAGE) ? 'image' : 'shared';
    else if (isText(node) && free) kind = 'text';
    else if (isText(item) && free) kind = 'texts';
    else if (node?.type === 'object') kind = 'object';
    else if (item?.type === 'object') kind = 'objects';
    return {
      kind, node, item, alt: kind === 'image' && allowed(raw),
    };
  };
  return { deref, field };
}

const quote = (k) => `"${String(k).toLowerCase()}"`;
const nameable = (k) => !/["\s]/.test(k); // a rule can't name a key with a space or a quote

/** A block's rule for the keys it doesn't translate: by name, or its whole value column. */
function valueRule(block, keys) {
  if (!keys.length) return [];
  if (!keys.every(nameable)) return [{ block, rule: 'dnt col 2' }];
  return [{ block, rule: `dnt col 2 if col 1 equals ${keys.map(quote).join(', ')}` }];
}

/**
 * The `custom-doc-rules` rows for one model's records.
 * @param {string} schemaName the model's name (the block that holds the record's fields)
 * @param {object} schema the model's data schema (`$defs` on its root)
 * @returns {{ block: string, rule: string }[]}
 */
export function translationRules(schemaName, schema) {
  const { deref, field } = modelReader(schema);
  const blocks = new Map(); // block -> keys whose values aren't translated
  const visiting = new Set();
  const keep = (block, keys) => blocks.set(block, new Set([...(blocks.get(block) ?? []), ...keys]));

  const visitObject = (block, node) => {
    if (visiting.has(node)) return; // a component inside itself
    visiting.add(node);
    keep(block, []);
    Object.entries(node.properties ?? {}).forEach(([key, raw]) => {
      const {
        kind, node: child, item, alt,
      } = field(raw);
      if (kind === 'text' || kind === 'texts') return;
      keep(block, [key]);
      if (kind === 'image' || kind === 'shared') keep(blockName(key), alt ? ['src'] : ['src', 'alt']);
      if (kind === 'object') visitObject(blockName(key), child);
      if (kind === 'objects') visitObject(blockName(key), item);
    });
    visiting.delete(node);
  };

  visitObject(schemaName, deref(schema) ?? {});
  return [
    { block: 'da-form', rule: 'do not translate' },
    ...[...blocks].flatMap(([block, keys]) => [{ block, rule: 'dnt col 1' }, ...valueRule(block, [...keys])]),
  ];
}

const escapeKey = (k) => String(k).replaceAll('~', '~0').replaceAll('/', '~1');
const unescapeKey = (k) => k.replaceAll('~1', '/').replaceAll('~0', '~');
const listOf = (v) => (Array.isArray(v) ? v : []);

/**
 * The text a record's translation changes, field by field: its title, then each value of the
 * fields translationRules leaves translatable, in the model's order. `pointer` is a JSON pointer
 * into the record; `rich` marks rich text, whose value is HTML.
 * @param {{ metadata?: object, data?: object }} document the record
 * @param {object} schema the model's data schema
 * @returns {{ pointer: string, text: string, rich: boolean }[]}
 */
export function translatableTexts(document, schema) {
  const { deref, field } = modelReader(schema);
  const text = (pointer, value, node) => (typeof value === 'string' && value.trim()
    ? [{ pointer, text: value, rich: node?.['x-semantic-type'] === 'rich-text' }] : []);
  const visit = (node, value, at) => {
    if (!value || typeof value !== 'object') return []; // the data walks the model, so this ends
    return Object.entries(node?.properties ?? {}).flatMap(([key, raw]) => {
      const {
        kind, node: child, item, alt,
      } = field(raw);
      const p = `${at}/${escapeKey(key)}`;
      const v = value[key];
      if (kind === 'image') return alt ? text(`${p}/alt`, v?.alt) : [];
      if (kind === 'text') return text(p, v, child);
      if (kind === 'texts') return listOf(v).flatMap((x, i) => text(`${p}/${i}`, x, item));
      if (kind === 'object') return visit(child, v, p);
      if (kind === 'objects') return listOf(v).flatMap((x, i) => visit(item, x, `${p}/${i}`));
      return [];
    });
  };
  return [...text('/metadata/title', document?.metadata?.title), ...visit(deref(schema), document?.data, '/data')];
}

const setAt = (value, [key, ...rest], text) => {
  if (key === undefined) return text;
  const copy = Array.isArray(value) ? [...value] : { ...value };
  copy[key] = setAt(value?.[key], rest, text);
  return copy;
};

/**
 * The record with each translated text at its pointer (from translatableTexts); a copy, the
 * record itself is unchanged.
 * @param {object} document
 * @param {{ pointer: string, text: string }[]} texts
 */
export const withTranslations = (document, texts) => texts.reduce(
  (doc, { pointer, text }) => setAt(doc, pointer.split('/').slice(1).map(unescapeKey), text),
  document,
);
