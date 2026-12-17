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
 * Content: which WKND screens show a record. Pure, no DOM.
 *
 * The app knows how to render WKND screens, not which schemas they are for: the site decides,
 * in a `wknd-preview` sheet in its config (`schema | page | label | device`). A schema's own rows
 * win, then `*` rows. A schema with neither, or a site without the sheet, is not previewed, and
 * the app tells the editor so.
 */

/** Screen sizes in logical pixels; the frame keeps the ratio and scales to fit the pane. */
export const DEVICES = Object.freeze({
  desktop: { label: 'Desktop', width: 1440, height: 900 },
  tablet: { label: 'Tablet', width: 820, height: 1180 },
  phone: { label: 'Phone', width: 390, height: 844 },
});

/** The screens this app can render, and the schema data each one reads. */
export const PAGES = Object.freeze({
  adventures: { label: 'Adventures section', device: 'desktop', kind: 'adventure' },
  'adventure-card': { label: 'Adventure card', device: 'phone', kind: 'adventure' },
  alerts: { label: 'Trail alerts', device: 'desktop', kind: 'alert' },
  'field-notes': { label: 'Field notes', device: 'desktop', kind: 'note' },
  hero: { label: 'Home hero', device: 'desktop', kind: 'hero' },
});

export const ANY_SCHEMA = '*';

const cell = (value) => (typeof value === 'string' ? value.trim() : '');

/** A page with its defaults filled in, or null for a page this app can't render. */
export function toPage({ page, label, device } = {}) {
  const id = cell(page).toLowerCase();
  if (!Object.hasOwn(PAGES, id)) return null;
  const deviceId = cell(device).toLowerCase();
  return {
    page: id,
    label: cell(label) || PAGES[id].label,
    device: Object.hasOwn(DEVICES, deviceId) ? deviceId : PAGES[id].device,
  };
}

/**
 * The pages for a schema, in order, and where they came from.
 * @param {object[]} rows the `wknd-preview` sheet rows; [] without a sheet
 * @param {string} [schemaName] the record's `metadata.schemaName`
 * @returns {{ pages: ReturnType<typeof toPage>[], match: 'schema' | 'any' | 'none',
 *   unknown: string[] }} `unknown` lists the page names this app can't render
 */
export function pagesFor(rows, schemaName) {
  const schema = cell(schemaName);
  const forSchema = (name) => rows.filter((row) => cell(row.schema) === name);
  const unknown = [];
  const fromRows = (chosen) => {
    const pages = [];
    chosen.forEach((row) => {
      const page = toPage(row);
      if (!page) unknown.push(cell(row.page));
      else if (!pages.some((p) => p.page === page.page && p.device === page.device)) {
        pages.push(page);
      }
    });
    return pages;
  };
  const exact = schema ? fromRows(forSchema(schema)) : [];
  const any = fromRows(forSchema(ANY_SCHEMA));
  const known = unknown.filter(Boolean);
  if (exact.length) return { pages: exact, match: 'schema', unknown: known };
  if (any.length) return { pages: any, match: 'any', unknown: known };
  return { pages: [], match: 'none', unknown: known };
}

/**
 * Whether this app shows documents of a schema, the answer to the editor's `previewSupport`.
 * Without a readable sheet, none. Undefined while the sheet is loading.
 * @param {{ state: string, rows?: object[] } | undefined} config the loaded sheet
 * @param {string} [schemaName]
 * @returns {boolean | undefined}
 */
export function supportsSchema(config, schemaName) {
  if (config?.state === 'error') return false;
  if (config?.state !== 'ready') return undefined;
  return pagesFor(config.rows, schemaName).match !== 'none';
}
