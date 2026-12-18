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
 * A large modal for a picker that brings its own UI (the fragment picker's page in an iframe,
 * the AEM Assets selector): Experience Workspace's own `nx-dialog`, sized for the content.
 *
 * Closed by a Close button in its actions row, Escape or a click on the backdrop. Not by the
 * dialog's own `closable` X: its icon is an SVG `<use>` from da.live, which can't load across
 * origins into Studio's frame (as ui/shared/icons.js keeps its own copies for).
 */
import getNx2 from './nx.js';
import { loadStyle } from './styles.js';

await import(`${getNx2()}/blocks/shared/dialog/dialog.js`);
// the content is light DOM (the picker draws into it), so its size rules belong to the page
document.adoptedStyleSheets = [...document.adoptedStyleSheets, await loadStyle(import.meta.url)];

/**
 * Opens `content` in the modal.
 * @param {object} o
 * @param {string} o.title
 * @param {HTMLElement} o.content an iframe, or the element the picker renders into
 * @param {() => void} o.onClose called once the modal has closed, however it was closed
 * @returns {{ close: () => void }}
 */
// eslint-disable-next-line import/prefer-default-export
export function openPicker({ title, content, onClose }) {
  const dialog = Object.assign(document.createElement('nx-dialog'), { title, className: 'picker' });
  const close = Object.assign(document.createElement('button'), {
    type: 'button', className: 'nx-form-btn-secondary', textContent: 'Close', slot: 'actions',
  });
  close.addEventListener('click', () => dialog.close());
  dialog.append(content, close);
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose();
  });
  document.body.append(dialog);
  return { close: () => dialog.close() };
}
