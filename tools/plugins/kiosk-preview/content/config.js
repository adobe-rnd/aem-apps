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
 * Content: which kiosk pages show a record, from the app's `kiosk-preview` sheet. Pure, no DOM.
 *
 * Sheet columns: `schema | page | label | device`. The rows of the record's schema win; `*` rows
 * serve every other schema. Without usable rows the app shows its built-in page.
 */

/** Screen sizes in logical pixels; the frame keeps the ratio and scales to fit the pane. */
export const DEVICES = Object.freeze({
  kiosk: { label: 'Kiosk', width: 1080, height: 1920 },
  desktop: { label: 'Desktop', width: 1920, height: 1080 },
  tablet: { label: 'Tablet', width: 820, height: 1180 },
  phone: { label: 'Phone', width: 390, height: 844 },
});

/** The pages this app can render, with their defaults. */
export const PAGES = Object.freeze({
  product: { label: 'Product screen', device: 'kiosk' },
  menu: { label: 'Menu board', device: 'desktop' },
  card: { label: 'Mobile card', device: 'phone' },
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

/** The app's own page, used when the sheet can't be read or has no rows for the record. */
export const BUILT_IN_PAGES = Object.freeze([toPage({ page: 'product' })]);

/**
 * The pages for a schema, in sheet order, and where they came from.
 * @param {object[]} rows the `kiosk-preview` sheet rows
 * @param {string} [schemaName] the record's `metadata.schemaName`
 * @returns {{ pages: ReturnType<typeof toPage>[], match: 'schema' | 'any' | 'none',
 *   unknown: string[] }} `unknown` lists the page names this app can't render
 */
export function pagesFor(rows, schemaName) {
  const schema = cell(schemaName);
  const forSchema = (name) => rows.filter((row) => cell(row.schema) === name);
  const exact = schema ? forSchema(schema) : [];
  const chosen = exact.length ? exact : forSchema(ANY_SCHEMA);
  const unknown = [];
  const pages = [];
  chosen.forEach((row) => {
    const page = toPage(row);
    if (!page) unknown.push(cell(row.page));
    else if (!pages.some((p) => p.page === page.page)) pages.push(page);
  });
  let match = 'none';
  if (pages.length) match = exact.length ? 'schema' : 'any';
  return { pages, match, unknown: unknown.filter(Boolean) };
}

/**
 * Whether this app shows documents of a schema, the answer to the editor's `previewSupport`:
 * when the sheet has pages for the schema or for any schema (`*`). Without a sheet the app
 * shows its built-in page, so it answers yes. Undefined while the sheet is still loading.
 * @param {{ state: string, rows?: object[] } | undefined} config the loaded sheet
 * @param {string} [schemaName]
 * @returns {boolean | undefined}
 */
export function supportsSchema(config, schemaName) {
  if (config?.state === 'error') return true;
  if (config?.state !== 'ready') return undefined;
  return pagesFor(config.rows, schemaName).match !== 'none';
}
