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
/* global globalThis */
// DA HTML parsing. Needs a DOMParser (browser, or linkedom in tests).
import {
  hash, normalize, blockKey, toDaPath,
} from './model.js';

const parserFor = (Parser) => new (Parser ?? globalThis.DOMParser)();

const parse = (html, Parser) => parserFor(Parser).parseFromString(html, 'text/html');

const children = (el) => [...(el?.children ?? [])];

// Text plus image and link targets, so a changed image or URL counts as a change.
const BREAKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'TD', 'TH', 'BR', 'PICTURE']);

// Text with a space between block-level elements, so "Title" + "Subtitle" doesn't become
// "TitleSubtitle".
function textOf(node) {
  if (node.nodeType === 3) return node.textContent;
  const inner = [...node.childNodes].map(textOf).join('');
  return BREAKS.has(node.tagName) ? ` ${inner} ` : inner;
}

export function blockText(el) {
  const text = normalize(textOf(el));
  const imgs = [...el.querySelectorAll('img')].map((img) => img.getAttribute('src')).filter(Boolean);
  const links = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href')).filter(Boolean);
  const refs = [...imgs.map((src) => `[img ${src}]`), ...links.map((href) => `[link ${href}]`)];
  return refs.length ? `${text} ${refs.join(' ')}` : text;
}

// Blocks of a DA page: each div with a class directly inside a section (main > div).
export function parsePage(html, Parser) {
  const doc = parse(html, Parser);
  const main = doc.querySelector('main') ?? doc.body;
  const counts = {};
  return children(main).flatMap((section) => children(section)
    .filter((el) => el.tagName === 'DIV' && el.classList.length)
    .map((el) => {
      const classes = [...el.classList];
      const [name] = classes;
      const index = counts[name] ?? 0;
      counts[name] = index + 1;
      const text = blockText(el);
      return {
        name, classes, index, text, hash: hash(text),
      };
    }));
}

// For each block a channel doc uses, the first page block with that name (and variant).
export function matchBlocks(pageBlocks, used) {
  return used.map(({ name, variant }) => {
    const key = blockKey({ name, variant });
    const block = pageBlocks.find((each) => each.name === name
      && (!variant || each.classes.includes(variant)));
    if (!block) {
      return {
        key, name, variant, found: false, text: '', hash: null,
      };
    }
    return {
      key, name, variant, found: true, index: block.index, text: block.text, hash: block.hash,
    };
  });
}

// Structured content rows: <div><div><h3>key</h3></div><div>value</div></div>
function rows(block) {
  const out = {};
  children(block).forEach((row) => {
    const [keyCell, valueCell] = children(row);
    const key = normalize(keyCell?.textContent);
    if (!key || !valueCell) return;
    const items = valueCell.querySelectorAll('li');
    out[key] = items.length
      ? [...items].map((li) => normalize(li.textContent))
      : normalize(valueCell.textContent);
  });
  return out;
}

const refId = (value) => (typeof value === 'string' && value.startsWith('self://#') ? value.slice(8) : null);

// A DA structured-content document written by a push-to-<channel> skill.
export function parseChannelDoc(html, target, Parser) {
  const doc = parse(html, Parser);
  const main = doc.querySelector('main') ?? doc.body;
  const blocks = [...main.querySelectorAll('div[class]')]
    .filter((el) => el.parentElement?.tagName === 'DIV' && el.parentElement.parentElement === main);
  const formEl = blocks.find((el) => el.classList.contains('da-form'));
  const meta = formEl ? rows(formEl) : {};
  const schema = meta['x-schema-name'] ?? null;
  const rootEl = blocks.find((el) => schema && el.classList.contains(schema));
  const root = rootEl ? rows(rootEl) : {};
  const byId = new Map(blocks.map((el) => [[...el.classList].pop(), el]));
  const resolve = (value) => {
    const id = refId(value);
    return id && byId.has(id) ? rows(byId.get(id)) : null;
  };

  let names = Array.isArray(root.order) ? root.order : [];
  if (!names.length && meta.sourceBlock) names = [meta.sourceBlock];
  const used = names.map((entry) => {
    // "hp-cta.banner" names the variant directly; otherwise it comes from the block's `variant`
    // field.
    const [name, dotted] = entry.split('.');
    const value = root[entry] ?? root[name];
    const first = Array.isArray(value) ? value[0] : value;
    const variant = dotted || resolve(first)?.variant || null;
    return { name, variant };
  });

  const targetText = blocks
    .filter((el) => el !== formEl)
    .map((el) => `${[...el.classList].join('.')}: ${normalize(el.textContent)}`)
    .join('\n');

  const channel = meta.channel ?? (schema?.startsWith('channel-') ? schema.slice(8) : null);
  return {
    target,
    title: meta.title ?? null,
    schema,
    channel,
    sourcePage: meta.sourcePage ?? null,
    source: meta.sourcePage ? toDaPath(meta.sourcePage) : null,
    used,
    hash: hash(targetText),
    isChannelDoc: Boolean(schema && meta.sourcePage),
  };
}
