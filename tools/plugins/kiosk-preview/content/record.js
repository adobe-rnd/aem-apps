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
 * Content: maps structured content data to what the kiosk shows. Pure, no DOM.
 *
 * The same mapping serves the editor's live draft and the published record, so the preview
 * shows exactly what the kiosk would. Mid-edit data is often incomplete: missing fields fall
 * back to empty values instead of failing.
 */

const text = (value) => (typeof value === 'string' ? value.trim() : '');

const textList = (value) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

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

export function money(amount, currency = 'USD', locale = 'en-US') {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
}

/**
 * The product the kiosk shows for a roast (or product story) record.
 * Accepts both shapes: roast (`origin`, `tastingNotes`, `description`) and story
 * (`headline`, `highlights`, `story`).
 * @param {object | null} data the record's `data`, without its metadata
 */
export function toProduct(data) {
  const d = data && typeof data === 'object' ? data : {};
  const name = text(d.name);
  const price = typeof d.price === 'number' && Number.isFinite(d.price) && d.price >= 0
    ? d.price : null;
  return {
    name,
    subtitle: text(d.origin) || text(d.headline) || text(d.roastLevel),
    notes: textList(d.tastingNotes).length ? textList(d.tastingNotes) : textList(d.highlights),
    description: text(d.description) || text(d.story),
    image: imageSrc(d.image),
    imageAlt: text(d.imageAlt) || name,
    price,
    bagSize: text(d.bagSize),
    featured: d.featured === true,
  };
}

/** True when the product has enough to show; the app keeps the last good one otherwise. */
export const isShowable = (product) => Boolean(product.name);
