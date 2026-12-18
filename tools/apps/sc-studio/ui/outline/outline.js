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
 * <sc-outline>: record mode's Outline, as Experience Workspace's form outline (da-live
 * form/tool-panel/outline, ew-form-outline): the record's fields, and each section of a page
 * as one row named by what it holds (core/model/outline.js), each row hung from its parent. The
 * row of the field being edited is marked (a section's, for a field inside it), a click goes
 * to it (a `jump` event), and a row with an error anywhere inside it has a red dot.
 *
 * `root`: the SDK engine's model root; `current`: the pointer being edited; `errors`: pointers;
 * `recordName`: (path) => a referenced record's name, to name the sections that reference one.
 */
import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../shared/styles.js';
import { outlineTree, rowFor, rowPointers } from '../../core/model/outline.js';

const style = await loadStyle(import.meta.url);

class ScOutline extends LitElement {
  static properties = {
    root: { attribute: false },
    current: { type: String },
    errors: { attribute: false },
    recordName: { attribute: false },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  updated(changed) {
    // the field being edited keeps its row in view
    if (changed.has('current')) this.shadowRoot.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }

  jump(pointer) {
    this.dispatchEvent(new CustomEvent('jump', { detail: { pointer } }));
  }

  renderRow(row, current, bad) {
    const isCurrent = row.pointer === current;
    const hasError = bad.has(row.pointer);
    return html`
      <li>
        <button type="button" class="item${hasError ? ' has-error' : ''}"
          aria-current=${isCurrent ? 'location' : nothing}
          aria-description=${hasError ? 'Has an error' : nothing}
          title=${row.label} @click=${() => this.jump(row.pointer)}>${row.label}</button>
        ${row.children.length ? html`<ul>${row.children.map((c) => this.renderRow(c, current, bad))}</ul>` : nothing}
      </li>`;
  }

  render() {
    if (!this.root) return html`<p class="placeholder">The outline appears once a record is open.</p>`;
    const tree = outlineTree(this.root, { recordName: this.recordName });
    const rows = rowPointers(tree);
    const bad = new Set((this.errors ?? []).map((p) => rowFor(p, rows)).filter(Boolean));
    return html`
      <h2 class="title">Outline</h2>
      <nav aria-label="Outline"><ul>${this.renderRow(tree, rowFor(this.current, rows), bad)}</ul></nav>`;
  }
}

if (!customElements.get('sc-outline')) customElements.define('sc-outline', ScOutline);
