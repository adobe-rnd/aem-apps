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
 * Which of a record's values a translation changes, from its model: its title and its text
 * fields. Field names, fixed choices, references, tags, dates, URLs and image sources are never
 * sent, so the translated copy still matches the model. A text field is a string (or a list of
 * strings) with no `enum`, `format`, `pattern`, reference, tag or asset annotation, and an
 * image's alt. When the model marks any field `"x-translatable": true`, only marked fields
 * translate.
 *
 * Ported from SC Studio (AEMXSC/sc-studio core/model/translation-rules.js, by Courtney Remekie):
 * `translatableTexts` and `withTranslations`. Studio's `translationRules` (the `.da/translate.json`
 * rows for page translation) is left out.
 */

const IMAGE = '/schemas/shared/image/';
const SHARED = 'https://headless.adobe.net/schemas/shared/';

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
 * `texts` (a list of text), `object`, `objects` (a list of objects) or `fixed` (not translated).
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

const escapeKey = (k) => String(k).replaceAll('~', '~0').replaceAll('/', '~1');
const unescapeKey = (k) => k.replaceAll('~1', '/').replaceAll('~0', '~');
const listOf = (v) => (Array.isArray(v) ? v : []);

/**
 * The text a record's translation changes, field by field: its title, then each value of the
 * text fields, in the model's order. `pointer` is a JSON pointer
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
