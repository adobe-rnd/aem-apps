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
 * <sc-new-record>: a record that doesn't exist yet, started as Experience Workspace's form starts
 * one (da-live blocks/form/editor.js `_renderSchemaSelector`), with EW's own picker and button:
 * choose its model, then Create. It is saved when the author first edits it.
 *
 * `name`: the record's file name. `models`: [{ name, title }], null while loading. `error`: why
 * they couldn't be listed. `editHref`: the site's models in the schema editor. Fires `create`
 * with the chosen model's name as `detail`.
 */
import { LitElement, html } from 'da-lit';
import { loadStyle } from '../shared/styles.js';
import '../form/ew.js';

const style = await loadStyle(import.meta.url);

class ScNewRecord extends LitElement {
  static properties = {
    name: { attribute: false },
    models: { attribute: false },
    error: { attribute: false },
    editHref: { attribute: false },
    _model: { state: true },
  };

  constructor() {
    super();
    this._model = '';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  create() {
    if (this._model) this.dispatchEvent(new CustomEvent('create', { detail: this._model }));
  }

  renderEditorLink(label) {
    return html`<a href=${this.editHref} target="_blank" rel="noopener">${label}</a>`;
  }

  render() {
    if (this.error) return html`<p class="note" role="alert">${this.error}</p>`;
    if (!this.models) return html`<p class="note">Loading models…</p>`;
    if (!this.models.length) {
      return html`<h2>No models available</h2>
        <p class="note">A record is based on a model, and this site doesn't have one yet.
          ${this.renderEditorLink('Open the schema editor')} to add one, then reload.</p>`;
    }
    return html`
      <h2>Choose a model</h2>
      <p class="note"><strong>${this.name}</strong> is a new record. Its model sets its fields.</p>
      <ew-form-picker label="Model" .value=${this._model}
        @change=${(e) => { this._model = e.currentTarget?.value ?? ''; }}>
        <option value="">Select a model</option>
        ${this.models.map((m) => html`<option value=${m.name}>${m.title}</option>`)}
      </ew-form-picker>
      <p class="note">To create a model, open ${this.renderEditorLink('the schema editor')}.</p>
      <ew-form-button variant="accent" ?disabled=${!this._model}
        @click=${() => this.create()}>Create</ew-form-button>`;
  }
}

if (!customElements.get('sc-new-record')) customElements.define('sc-new-record', ScNewRecord);
