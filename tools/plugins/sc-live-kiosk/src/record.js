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
 * Maps a roast record to what the kiosk shows. Pure, no DOM.
 *
 * The website reads published records, and in the editor's preview the author's unsaved draft
 * goes through the same mapping. Drafts are often incomplete mid-edit, so missing fields fall back
 * to empty values instead of failing.
 */

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// Keeps each item's index in the record, so its `data-sc-pointer` still names it when an empty
// item before it is skipped.
const indexedTextList = (value) => (Array.isArray(value)
  ? value.map((item, index) => ({ text: text(item), index })).filter((item) => item.text)
  : []);

const amount = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0
  ? value : null);

/** An https image URL, resized by the delivery service when it is an AEM media file. */
export function imageSrc(value, width = 1200) {
  let url;
  try {
    url = new URL(text(value));
  } catch {
    return '';
  }
  if (url.protocol !== 'https:') return '';
  if (/\/media_[0-9a-f]+\.(jpe?g|png|webp)$/i.test(url.pathname)) {
    url.search = new URLSearchParams({ width, format: 'webply', optimize: 'medium' }).toString();
  }
  return url.toString();
}

export function money(value, currency = 'USD', locale = 'en-US') {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value);
}

/**
 * The product screen's view of a roast record.
 * @param {object | null} data the record's `data`, without its metadata
 */
export function toProduct(data) {
  const d = data && typeof data === 'object' ? data : {};
  const name = text(d.name);
  return {
    name,
    origin: text(d.origin),
    roastLevel: text(d.roastLevel),
    notes: indexedTextList(d.tastingNotes),
    description: text(d.description),
    image: imageSrc(d.image),
    imageAlt: text(d.imageAlt) || name,
    price: amount(d.price),
    bagSize: text(d.bagSize),
  };
}

/**
 * The menu's row for a roast: the fields of the site's list (`query-index.json`), taken from a
 * full record. The menu uses it for a record the list doesn't have yet, or has an older version of.
 * @param {string} path the record's site path
 * @param {object | null} data the record's `data`
 */
export function toListItem(path, data) {
  const d = data && typeof data === 'object' ? data : {};
  return {
    path,
    name: text(d.name),
    origin: text(d.origin),
    roastLevel: text(d.roastLevel),
    price: amount(d.price),
    bagSize: text(d.bagSize),
    image: text(d.image),
    imageAlt: text(d.imageAlt),
  };
}
