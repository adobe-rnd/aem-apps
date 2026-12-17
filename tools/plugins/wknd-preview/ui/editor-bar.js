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
/* eslint-disable import/no-unresolved, import/prefer-default-export, no-underscore-dangle */
import { html, nothing } from 'da-lit';

/**
 * The thin bar above the screen: where the content comes from, which page shows it, and the
 * preview's own tools.
 * Its look is the app's choice; the editor only provides the pane it sits in.
 */

const STATUS = {
  connecting: { label: 'Connecting…', tone: 'wait' },
  live: { label: 'Live · shows unsaved edits', tone: 'live' },
  fallback: { label: 'Previewed version · this editor sends no live edits', tone: 'warn' },
  standalone: { label: 'Previewed version', tone: 'idle' },
  error: { label: 'Record not loaded', tone: 'warn' },
  unconnected: { label: 'Not connected to an editor', tone: 'idle' },
};

/**
 * A select of the configured screens, set to the one shown. Hidden with a single screen.
 * Each option names the screen and, quieter, its device; the button shows only the name.
 */
function pagePicker(pages, selected, onPage) {
  if (!pages || pages.length < 2) return nothing;
  return html`
    <label class="page-picker">
      <span class="page-picker-label">Screen</span>
      <select class="page-select" name="screen" @change=${(e) => onPage(e.target.value)}>
        <button type="button"><selectedcontent></selectedcontent></button>
        ${pages.map(({ page, label, device }) => html`
          <option value=${`${page}:${device}`} ?selected=${`${page}:${device}` === selected}>
            <span class="option-label">${label}</span>
            <span class="option-device"> · ${device}</span>
          </option>`)}
      </select>
    </label>`;
}

/**
 * @param {object} opts
 * @param {keyof STATUS} opts.status
 * @param {string} [opts.openUrl] the standalone preview for this record
 * @param {{ page: string, label: string, device: string }[]} [opts.pages]
 * @param {string} [opts.page] the screen on show, as `page:device`
 * @param {(page: string) => void} [opts.onPage]
 * @param {{ tone: string, text: string } | null} [opts.note] where the pages come from
 */
export function editorBar({
  status, openUrl, pages, page, onPage, note,
}) {
  const { label, tone } = STATUS[status] ?? STATUS.connecting;
  return html`
    <header class="editor-bar">
      <p class="status" data-tone=${tone} role="status">
        <span class="dot" aria-hidden="true"></span>${label}
      </p>
      ${note ? html`<p class="config-note" data-tone=${note.tone} title=${note.text}>${note.text}</p>` : nothing}
      <div class="tools">
        ${pagePicker(pages, page, onPage)}
        ${openUrl ? html`<a class="bar-action" href=${openUrl} target="_blank" rel="noopener">Open preview ↗</a>` : nothing}
      </div>
    </header>`;
}
