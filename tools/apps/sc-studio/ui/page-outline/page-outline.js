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
 * <sc-page-outline>: page mode's Outline, as Experience Workspace's page outline (da-live
 * canvas/ew-page-outline) shows a page it can't change: each record on the page is a section
 * header, its fields rows under it with a line of what they show; the selection is blue. Records
 * fold, as EW's default content does. Keyboard as EW's treegrid (nx2 treegrid-nav).
 *
 * `records`: what the bridge reports, in page order ([{ path, label, depth, fields: [{ field,
 * label, kind, text, media }] }]); `selectedPath` and `selectedField`: what's selected. A click
 * fires `reveal` ({ path, field }), to select it in the app.
 */
import { LitElement, html, nothing } from 'da-lit';
import getNx2 from '../shared/nx.js';
import { loadStyle } from '../shared/styles.js';
import { fieldSnippet, recordLabel, siblingPositions } from '../../core/model/page-outline.js';

const { treegridEnsureTabStop, treegridFocusIn, treegridKeydown } = await import(`${getNx2()}/blocks/shared/utils/treegrid-nav.js`);
const style = await loadStyle(import.meta.url);

class ScPageOutline extends LitElement {
  static properties = {
    records: { attribute: false },
    selectedPath: { type: String },
    selectedField: { type: String },
    _collapsed: { state: true },
  };

  constructor() {
    super();
    this._collapsed = new Set();
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  updated() {
    treegridEnsureTabStop(this.shadowRoot);
  }

  reveal(path, field) {
    this.dispatchEvent(new CustomEvent('reveal', { detail: field ? { path, field } : { path } }));
  }

  toggle(path) {
    const collapsed = new Set(this._collapsed);
    if (collapsed.has(path)) collapsed.delete(path); else collapsed.add(path);
    this._collapsed = collapsed;
  }

  onKeydown(e) {
    treegridKeydown(e, { root: this.shadowRoot, toggle: (row) => this.toggle(row.dataset.path) });
  }

  renderField(record, f, i, fields) {
    const selected = record.path === this.selectedPath && f.field === this.selectedField;
    const snippet = fieldSnippet(f);
    return html`
      <li class="block-item content-item content-child ${selected ? 'selected' : ''}"
          role="row" aria-level=${(record.depth ?? 0) + 2} aria-posinset=${i + 1} aria-setsize=${fields.length}
          aria-label=${snippet ? `${f.label} ${snippet}` : f.label}
          tabindex="-1" aria-selected=${selected} title=${snippet || f.label}
          @click=${() => this.reveal(record.path, f.field)}>
        <div class="row-cell" role="gridcell">
          <span class="drag-handle" aria-hidden="true"></span>
          <span class="chevron" style="--level: ${(record.depth ?? 0) + 1}" aria-hidden="true"></span>
          <span class="content-label-stack">
            <span class="block-name content-label">${f.label}</span>
            ${snippet ? html`<span class="content-snippet">${snippet}</span>` : nothing}
          </span>
        </div>
      </li>`;
  }

  renderRecord(record, { posinset, setsize }) {
    const label = recordLabel(record);
    const fields = record.fields ?? [];
    const expanded = !this._collapsed.has(record.path);
    const selected = record.path === this.selectedPath && !this.selectedField;
    return html`
      <li class="outline-section" role="none">
        <div class="section-header ${selected ? 'selected' : ''}" role="row"
             aria-level=${(record.depth ?? 0) + 1} aria-posinset=${posinset} aria-setsize=${setsize}
             aria-label=${label} aria-expanded=${expanded} aria-selected=${selected}
             tabindex="-1" data-path=${record.path} title=${record.path}
             @click=${() => this.reveal(record.path)}>
          <div class="row-cell" role="gridcell">
            <span class="drag-handle" aria-hidden="true"></span>
            <span class="chevron" style="--level: ${record.depth ?? 0}" aria-hidden="true"
              @click=${(e) => { e.stopPropagation(); this.toggle(record.path); }}></span>
            <span class="section-label">${label}</span>
          </div>
        </div>
        ${expanded && fields.length ? html`
          <ul class="block-list" role="none">
            ${fields.map((f, i) => this.renderField(record, f, i, fields))}
          </ul>` : nothing}
      </li>`;
  }

  render() {
    if (!this.records) return html`<p class="placeholder">Waiting for the app…</p>`;
    if (!this.records.length) return html`<p class="placeholder">Nothing on this page is marked as editable content.</p>`;
    const positions = siblingPositions(this.records);
    return html`
      <section class="page-outline">
        <div class="list-wrap">
          <ul class="outline-list" role="treegrid" aria-label="Page outline"
              @keydown=${this.onKeydown}
              @focusin=${(e) => treegridFocusIn(e, { root: this.shadowRoot })}>
            ${this.records.map((r, i) => this.renderRecord(r, positions[i]))}
          </ul>
        </div>
      </section>`;
  }
}

if (!customElements.get('sc-page-outline')) customElements.define('sc-page-outline', ScPageOutline);
