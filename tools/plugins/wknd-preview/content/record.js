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
 * Content: maps WKND structured content data to what the site shows. Pure, no DOM.
 *
 * Ported from wknd-next (`src/lib/sc-map.ts`, `sc-text.ts`, `sc-image.ts`), so the preview shows
 * what the site would. The same mapping serves the editor's live draft and the published record.
 * Mid-edit data is often incomplete: missing fields fall back to empty values instead of failing.
 */

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** Long-text fields are plain text: blank lines split paragraphs, single newlines break lines. */
export function paragraphs(value) {
  return text(value)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.split('\n'));
}

/** The site's own origin on a tier: where an uploaded image (./media_…) is served. */
export function contentBase({ org, site, tier } = {}) {
  if (!org || !site) return '';
  return `https://main--${site}--${org}.aem.${tier === 'live' ? 'live' : 'page'}/`;
}

function resolve(src, base) {
  const value = text(src);
  if (!value) return '';
  try {
    const url = new URL(value, base || undefined);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

/**
 * An image field in either shape: the standard Image `{ src, alt }`, or a URL string (older
 * models kept the alt text in `imageAlt`). Relative paths resolve against `base`.
 * @returns {{ src: string, alt: string }} empty when there is no https image
 */
export function imageOf(value, base = '') {
  if (typeof value === 'string') return { src: resolve(value, base), alt: '' };
  if (!value || typeof value !== 'object' || typeof value.src !== 'string') return { src: '', alt: '' };
  const src = resolve(value.src, base);
  const alt = [value.alt, value.altText].find((a) => typeof a === 'string') ?? '';
  return src ? { src, alt: alt.trim() } : { src: '', alt: '' };
}

/** AEM media files are resized by the delivery service. */
export function sized(src, width) {
  if (!src) return '';
  const url = new URL(src);
  if (/\/media_[0-9a-f]+\.(jpe?g|png|webp)$/i.test(url.pathname)) {
    url.search = new URLSearchParams({ width, format: 'webply', optimize: 'medium' }).toString();
  }
  return url.toString();
}

const httpsUrl = (value) => (/^https:\/\//i.test(text(value)) ? resolve(value, '') : '');

/** A record path, as the alert chip names it: `/…/alerts/leave-no-trace` → `Leave no trace`. */
export function nameFromPath(path) {
  const slug = text(path).replace(/\.json$/, '').split('/')
    .filter(Boolean)
    .pop() ?? '';
  const words = slug.replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
}

function withImage(d, base, fallbackAlt) {
  const { src, alt } = imageOf(d.image, base);
  return { image: src, imageAlt: alt || text(d.imageAlt) || fallbackAlt };
}

/** What each kind of screen reads from the record data. */
const MAPPERS = {
  adventure: (d, base) => {
    const headline = text(d.headline);
    return {
      pretitle: text(d.pretitle),
      headline,
      detail: paragraphs(d.detail),
      callToAction: text(d.callToAction),
      ctaUrl: httpsUrl(d.ctaUrl),
      featured: text(d.layout) === 'featured',
      alert: nameFromPath(d.alert),
      ...withImage(d, base, headline),
    };
  },
  alert: (d) => ({ title: text(d.title), details: paragraphs(d.details) }),
  note: (d, base) => {
    const headline = text(d.headline);
    return { headline, main: paragraphs(d.main), ...withImage(d, base, headline) };
  },
  hero: (d, base) => ({
    title: text(d.title),
    subtitle: text(d.subtitle),
    description: text(d.description),
    ctaLabel: text(d.ctaLabel),
    ...withImage(d, base, ''),
  }),
};

/** The field a kind needs before it is worth showing; the app keeps the last good one meanwhile. */
const REQUIRED = {
  adventure: 'headline', alert: 'title', note: 'headline', hero: 'title',
};

/**
 * The view model of a record for one kind of screen.
 * @param {'adventure' | 'alert' | 'note' | 'hero'} kind
 * @param {object | null} data the record's `data`, without its metadata
 * @param {string} [base] where relative images resolve, see `contentBase`
 */
export function toView(kind, data, base = '') {
  const map = MAPPERS[kind];
  if (!map) return null;
  return map(data && typeof data === 'object' ? data : {}, base);
}

export const isShowable = (kind, view) => Boolean(view?.[REQUIRED[kind]]);
