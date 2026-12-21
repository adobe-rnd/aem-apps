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
 * Channels: the pages that preview a record, and the screen each is shown on. Pure, no DOM.
 *
 * They come from the `sc-live` sheet of the site config, columns
 * `schema | label | url | device`. The rows of the record's schema win; `*` rows serve every
 * other schema. Without a sheet nothing is previewed: the extension has no built-in pages.
 *
 * `url` is a template: `{org}`, `{site}`, `{path}` (the record's site path,
 * `/forms/products/oat-milk`) and `{slug}` (its last segment, `oat-milk`) are filled in, encoded.
 * Only https pages are framed, and http on localhost for development.
 *
 * The record never chooses where its draft goes: the host of the URL is fixed by the sheet. It
 * may hold `{org}` and `{site}` (`https://main--{site}--{org}.aem.page`), as host-name labels
 * only, but not `{path}` or `{slug}`. A page on the extension's own origin is never framed, as
 * it could reach into the extension and the editor through it.
 */

/** Screen sizes in CSS pixels. `fit` fills the pane instead. */
export const DEVICES = Object.freeze({
  kiosk: { label: 'Kiosk', width: 1080, height: 1920 },
  desktop: { label: 'Desktop', width: 1920, height: 1080 },
  tablet: { label: 'Tablet', width: 820, height: 1180 },
  phone: { label: 'Phone', width: 390, height: 844 },
  fit: { label: 'Fit to pane' },
});

export const ANY_SCHEMA = '*';

const cell = (value) => (typeof value === 'string' ? value.trim() : '');

const LOCALHOST = new Set(['localhost', '127.0.0.1', '[::1]']);

/** True for a URL this extension may frame. */
export function isFrameable(url) {
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOCALHOST.has(url.hostname));
}

/**
 * The page URL for a record, or null when the template is not a frameable URL.
 * @param {string} template the sheet's `url`
 * @param {{ org: string, site: string, path: string }} context
 */
export function expandUrl(template, { org, site, path }) {
  const text = cell(template);
  // The scheme and host come from the sheet; only {org} and {site} may fill in host labels.
  // `{path}` starts with a slash, so it ends the host.
  const authority = /^https?:\/\/([^/?#\\]*)/i.exec(text.replaceAll('{path}', '/'))?.[1];
  if (!authority || /[{@\s]/.test(authority.replace(/\{(org|site)\}/g, ''))) return null;
  // DA names hold letters, digits, - and _. The final host check below keeps any of them safe.
  const LABEL = /^[a-z0-9_-]+$/i;
  if (/\{org\}/.test(authority) && !LABEL.test(org)) return null;
  if (/\{site\}/.test(authority) && !LABEL.test(site)) return null;

  const segments = path.split('/').filter(Boolean);
  const fill = (values) => text.replace(/\{(org|site|path|slug)\}/g, (_, name) => values[name]);
  const hosted = { org: encodeURIComponent(org), site: encodeURIComponent(site) };
  let url;
  let expected;
  try {
    url = new URL(fill({
      ...hosted,
      path: `/${segments.map(encodeURIComponent).join('/')}`,
      slug: encodeURIComponent(segments.at(-1) ?? ''),
    }));
    expected = new URL(fill({ ...hosted, path: '/x', slug: 'x' }));
  } catch {
    return null;
  }
  // The record's path never moves the page to another host.
  if (url.host !== expected.host) return null;
  return isFrameable(url) ? url.href : null;
}

/**
 * The channels for a record, in sheet order.
 * @param {object[]} rows the sheet rows
 * @param {{ org: string, site: string, path: string, schema?: string }} record
 * @param {{ selfOrigin?: string }} [opts] the extension's origin, whose pages are never framed
 * @returns {{ channels: { label: string, url: string, device: string }[],
 *   match: 'schema' | 'any' | 'none',
 *   skipped: { label: string, reason: 'url' | 'same-origin' }[] }}
 *   `skipped` lists the rows that can't be framed, and why
 */
export function channelsFor(rows, record, { selfOrigin } = {}) {
  const schema = cell(record.schema);
  const forSchema = (name) => rows.filter((row) => cell(row?.schema) === name);
  const exact = schema ? forSchema(schema) : [];
  const chosen = exact.length ? exact : forSchema(ANY_SCHEMA);
  const channels = [];
  const skipped = [];
  chosen.forEach((row, i) => {
    const label = cell(row.label) || `Page ${i + 1}`;
    const url = expandUrl(row.url, record);
    if (!url) {
      skipped.push({ label, reason: 'url' });
      return;
    }
    if (selfOrigin && new URL(url).origin === selfOrigin) {
      skipped.push({ label, reason: 'same-origin' });
      return;
    }
    const device = cell(row.device).toLowerCase();
    channels.push({ label, url, device: Object.hasOwn(DEVICES, device) ? device : 'fit' });
  });
  let match = 'none';
  if (channels.length) match = exact.length ? 'schema' : 'any';
  return { channels, match, skipped };
}

/**
 * How large a screen of `device` is drawn in a pane, and its scale.
 * @returns {{ width: number, height: number, scale: number } | null} null for `fit`
 */
export function fitScreen(device, pane) {
  const { width, height } = DEVICES[device] ?? {};
  if (!width || !pane.width || !pane.height) return null;
  const scale = Math.min(pane.width / width, pane.height / height, 1);
  return { width, height, scale };
}
