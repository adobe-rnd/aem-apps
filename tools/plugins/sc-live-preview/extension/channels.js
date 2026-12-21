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
 * They come from the `sc-live-preview` sheet of the site config, columns
 * `schema | label | url | device`. The rows of the record's schema win; `*` rows serve every
 * other schema. Without a sheet the demo website previews roasts.
 *
 * `url` is a template: `{org}`, `{site}`, `{path}` (the record's site path, `/forms/roasts/decaf`)
 * and `{slug}` (its last segment, `decaf`) are filled in, encoded. Only https pages are framed,
 * and http on localhost for development.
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

/** The demo website next to this extension. */
export const DEMO_WEBSITE = new URL('../website/index.html', import.meta.url).href;

/**
 * The channels used when the site has no `sc-live-preview` sheet: the demo website. The
 * extension's `nx` (where the preview SDK comes from) is passed on to it.
 */
export function demoRows(search = '') {
  const nx = new URLSearchParams(search).get('nx');
  const site = nx ? `${DEMO_WEBSITE}?${new URLSearchParams({ nx })}` : DEMO_WEBSITE;
  return [
    {
      schema: 'roast', label: 'Kiosk · roast screen', url: `${site}#/roast{path}`, device: 'kiosk',
    },
    {
      schema: 'roast', label: 'Kiosk · menu', url: `${site}#/`, device: 'tablet',
    },
  ];
}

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
  const segments = path.split('/').filter(Boolean);
  const values = {
    org: encodeURIComponent(org),
    site: encodeURIComponent(site),
    path: `/${segments.map(encodeURIComponent).join('/')}`,
    slug: encodeURIComponent(segments.at(-1) ?? ''),
  };
  const filled = cell(template).replace(/\{(org|site|path|slug)\}/g, (_, name) => values[name]);
  let url;
  try {
    url = new URL(filled);
  } catch {
    return null;
  }
  return isFrameable(url) ? url.href : null;
}

/**
 * The channels for a record, in sheet order.
 * @param {object[]} rows the sheet rows
 * @param {{ org: string, site: string, path: string, schema?: string }} record
 * @returns {{ channels: { label: string, url: string, device: string }[],
 *   match: 'schema' | 'any' | 'none', skipped: string[] }} `skipped` lists rows whose URL
 *   can't be framed
 */
export function channelsFor(rows, record) {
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
      skipped.push(label);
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
