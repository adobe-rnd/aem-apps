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
 * The thin bar above the kiosk: where the content comes from, and the preview's own tools.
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
 * @param {object} opts
 * @param {keyof STATUS} opts.status
 * @param {boolean} [opts.showRecordToggle] false when there is no record to show
 * @param {boolean} opts.recordOpen
 * @param {() => void} opts.onToggleRecord
 * @param {string} [opts.openUrl] the standalone kiosk for this record
 */
export function editorBar({
  status, showRecordToggle = true, recordOpen, onToggleRecord, openUrl,
}) {
  const { label, tone } = STATUS[status] ?? STATUS.connecting;
  return html`
    <header class="editor-bar">
      <p class="status" data-tone=${tone} role="status">
        <span class="dot" aria-hidden="true"></span>${label}
      </p>
      <div class="tools">
        ${showRecordToggle ? html`
          <button type="button" class="bar-action" aria-expanded=${recordOpen} aria-controls="record" @click=${onToggleRecord}>
            ${recordOpen ? 'Hide record' : 'Show record'}
          </button>` : nothing}
        ${openUrl ? html`<a class="bar-action" href=${openUrl} target="_blank" rel="noopener">Open kiosk ↗</a>` : nothing}
      </div>
    </header>`;
}
