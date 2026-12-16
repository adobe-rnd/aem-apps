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
 * <sc-page-metadata>: page mode's Page panel, as Experience Workspace's page metadata (da-live
 * canvas/ew-page-metadata) shows a page it can't change: each value in a read-only field. A
 * headless app builds its head in code, so Studio adds where each value comes from (the fields
 * on the page that show it, a click selects one) and, when the site has a document at this
 * path, a link to open it in the page editor.
 *
 * `head`: what the bridge reports (null until it does); `records`: the page's records, to name
 * them; `editUrl` and `editPath`: the page editor's link, if there is one. A click on a source
 * fires `reveal` ({ path, field }).
 */
import { LitElement, html, nothing } from 'da-lit';
import { form, loadStyle } from '../shared/styles.js';
import { metadataRows } from '../../core/model/page-metadata.js';

const style = await loadStyle(import.meta.url);

class ScPageMetadata extends LitElement {
  static properties = {
    head: { attribute: false },
    records: { attribute: false },
    editUrl: { type: String },
    editPath: { type: String },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [form, style];
  }

  reveal(path, field) {
    this.dispatchEvent(new CustomEvent('reveal', { detail: { path, field } }));
  }

  renderFrom(from) {
    if (!from.length) return html`<p class="pm-from soft">Set by the app</p>`;
    return html`<p class="pm-from">From ${from.map((f, i) => html`${i ? ', ' : ''}<button type="button" class="link"
      @click=${() => this.reveal(f.path, f.field)}>${f.text}</button>`)}</p>`;
  }

  renderRow(row) {
    const id = `pm-${row.key}`;
    return html`
      <div class="pm-row nx-form-field" data-key=${row.key}>
        <label class="pm-label" for=${id}>${row.label}</label>
        <div class="pm-control">
          <input type="text" id=${id} class="nx-input" readonly .value=${row.value} title=${row.value}>
        </div>
        ${this.renderFrom(row.from)}
      </div>`;
  }

  render() {
    const rows = metadataRows(this.head, this.records ?? []);
    return html`
      <div class="page-metadata">
        <div class="pm-header"><h3>Page Metadata</h3></div>
        <div class="pm-fields">
          ${this.head ? rows.map((r) => this.renderRow(r)) : html`<p class="placeholder">Waiting for the app…</p>`}
          ${this.head && !rows.length ? html`<p class="placeholder">The app sets no title, description or other metadata on this page.</p>` : nothing}
          ${this.editUrl ? html`<p class="pm-note"><a href=${this.editUrl} target="_top">Open ${this.editPath} in the page editor</a></p>` : nothing}
        </div>
      </div>`;
  }
}

if (!customElements.get('sc-page-metadata')) customElements.define('sc-page-metadata', ScPageMetadata);
