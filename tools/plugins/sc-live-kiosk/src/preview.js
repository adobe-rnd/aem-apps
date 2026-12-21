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
import { toListItem } from './record.js';

/**
 * The preview adapter: the only file of this website that knows about the structured content
 * editor. `main.jsx` loads it only inside a frame; outside the editor it is never fetched.
 *
 * It connects to the editor through the preview SDK and does three things:
 * 1. Content: puts the author's draft in front of the published content (`content.use`), so the
 *    product screen and the menu show unsaved edits as they are typed.
 * 2. Selection: outlines the element showing the field the author is editing.
 * 3. Click to edit: a click on a field on the page selects it in the editor's form.
 *
 * Without a welcome from a trusted host (another page framed the site, or an old editor), the
 * site stays as it is: published content only.
 */

/**
 * The preview SDK, from da.live. For development, `?nx=<branch>` on this page's URL loads it from
 * a da-nx branch, and `?nx=local` from a local da-nx (port 6456): put it in the page's URL in the
 * `sc-live` sheet.
 */
export function sdkUrl(search) {
  const nx = new URLSearchParams(search).get('nx');
  let origin = 'https://da.live';
  if (nx === 'local') origin = 'http://localhost:6456';
  else if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(nx ?? '')) origin = `https://${nx}--da-nx--adobe.aem.live`;
  return `${origin}/nx/public/sc-preview/v1/index.js`;
}

/**
 * Who may preview this site: the extension that frames it (its branch previews and a local
 * `aem up`). A host page you build yourself goes here instead.
 */
export const HOSTS = Object.freeze([
  /^https:\/\/[a-z0-9-]+--aem-apps--adobe-rnd\.aem\.(page|live)$/,
  /^http:\/\/localhost:\d+$/,
]);

/** The only schema this website renders; drafts of other records are ignored. */
export const SCHEMA = 'roast';

/** The pointer of the element that shows `pointer`: the same one, or its nearest parent field. */
export function closestPointer(available, pointer) {
  let best = null;
  available.forEach((candidate) => {
    const covers = candidate === pointer || pointer.startsWith(`${candidate}/`);
    if (covers && (best === null || candidate.length > best.length)) best = candidate;
  });
  return best;
}

/**
 * The menu with the draft in it: in place of the record it edits, or appended when the list
 * doesn't have it yet (a record that was never published).
 */
export function listWithDraft(items, draft, { overlay, normalizePath }) {
  if (!draft) return items;
  const merge = (item, data) => ({ ...item, ...toListItem(item.path, data) });
  const merged = overlay(items, { merge });
  const listed = merged.some((item) => normalizePath(item.path) === draft.path);
  return listed ? merged : [...merged, toListItem(draft.path, draft.data)];
}

const SELECTED = 'data-sc-selected';

const PREVIEW_STYLES = `
  [data-sc-pointer] { cursor: pointer; }
  [data-sc-pointer]:hover { outline: 2px dashed #ba6945; outline-offset: 4px; }
  [${SELECTED}] { outline: 3px solid #ebad54; outline-offset: 4px; border-radius: 4px; }
`;

/**
 * Connects the site to the editor that frames it.
 * @param {{ content: ReturnType<import('./content.js').createContent>, root: Element,
 *   onRender: (listener: () => void) => () => void, rendered: () => Promise<void> }} site
 *   the website, from `main.jsx`; `rendered()` resolves once React shows the next screen, and
 *   rejects when that is the error screen
 * @param {{ load?: (url: string) => Promise<object>, search?: string }} [opts]
 * @returns {Promise<object | null>} the connection, or null when no editor welcomed the site
 */
export async function connectPreview(site, {
  load = (url) => import(url),
  search = window.location.search,
} = {}) {
  let sdk;
  try {
    sdk = await load(sdkUrl(search));
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('Preview SDK not loaded; showing published content.', error);
    return null;
  }
  const preview = await sdk.connect({ hosts: HOSTS });
  if (!preview) return null;
  const { normalizePath } = sdk;
  const { content, root } = site;

  const draft = () => {
    const { record } = preview;
    return record && (!record.schema || record.schema === SCHEMA) ? record : null;
  };

  // 1. Content: the draft goes in front of the published content.
  content.use({
    record: (path) => {
      const current = draft();
      return current && current.path === normalizePath(path) ? current.data : undefined;
    },
    list: (items) => listWithDraft(items, draft(), {
      overlay: preview.overlay, normalizePath,
    }),
    // The editor learns the draft is on screen once the site has rendered it.
    subscribe: (onChange) => preview.onRecord(() => {
      const rendered = site.rendered();
      onChange();
      return rendered;
    }),
  });

  // 2. Selection: outline the field the author is editing.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(PREVIEW_STYLES);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

  const highlight = ({ scroll = false } = {}) => {
    root.querySelectorAll(`[${SELECTED}]`).forEach((el) => el.removeAttribute(SELECTED));
    const { selection } = preview;
    if (!selection?.pointer) return;
    const scope = [...root.querySelectorAll('[data-sc-path]')]
      .find((el) => normalizePath(el.dataset.scPath) === selection.path);
    if (!scope) return;
    const fields = [...scope.querySelectorAll('[data-sc-pointer]')];
    const pointer = closestPointer(fields.map((el) => el.dataset.scPointer), selection.pointer);
    const target = fields.find((el) => el.dataset.scPointer === pointer);
    if (!target) return;
    target.setAttribute(SELECTED, '');
    if (scroll) target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  preview.onSelection(() => highlight({ scroll: true }));
  site.onRender(() => highlight());

  // 3. Click to edit: a field on the page selects it in the form.
  root.addEventListener('click', (event) => {
    const field = event.target.closest('[data-sc-pointer]');
    const scope = field?.closest('[data-sc-path]');
    if (!scope || !root.contains(scope)) return;
    preview.select({ path: scope.dataset.scPath, pointer: field.dataset.scPointer });
  });

  return preview;
}
