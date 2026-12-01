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
/* eslint-disable no-underscore-dangle, import/no-unresolved */
import { html, LitElement, nothing } from 'da-lit';
import { loadStyle } from 'https://da.live/nx2/utils/utils.js';
import { filterSchemaOptions, sortSchemaOptions } from '../schemas-panel/helpers/options.js';
import { SCHEMA_STATUSES } from '../utils/messages.js';
import { listStyle } from '../shared/list/list.js';
import { renderStatusLight, statusLightStyle } from '../shared/status-light/status-light.js';
import 'https://da.live/nx2/blocks/shared/search/search.js';

const [formStyle, style] = await Promise.all([
  loadStyle('https://da.live/nx2/styles/form.css'),
  loadStyle(import.meta.url),
]);

const EL_NAME = 'gql-add-schemas-dialog';

const addLabel = (count) => {
  if (!count) return 'Add';
  return `Add ${count} ${count === 1 ? 'schema' : 'schemas'}`;
};

// ask({ options }) lists the schemas that can be added, to pick several at once; it resolves
// the picked ids, or undefined when the dialog is closed. Invalid schemas show, but can't be
// picked. Picks stay when the search hides them.
class AddSchemasDialog extends LitElement {
  static properties = {
    _request: { state: true },
    _query: { state: true },
    _picked: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [formStyle, listStyle, statusLightStyle, style];
  }

  async ask({ options = [] } = {}) {
    await import('https://da.live/nx2/blocks/shared/dialog/dialog.js');
    this._request?.resolve(undefined);
    this._query = '';
    this._picked = new Set();
    return new Promise((resolve) => {
      this._request = { options: sortSchemaOptions({ options }), resolve };
    });
  }

  settle(ids) {
    const request = this._request;
    this._request = undefined;
    request?.resolve(ids);
  }

  get visible() {
    return filterSchemaOptions({
      options: this._request.options,
      query: this._query,
      statusLabel: (option) => (option.usable ? undefined : SCHEMA_STATUSES.invalid.label),
    });
  }

  pick(ids, picked) {
    const next = new Set(this._picked);
    ids.forEach((id) => (picked ? next.add(id) : next.delete(id)));
    this._picked = next;
  }

  renderSelectAll(visible) {
    const usable = visible.filter((option) => option.usable);
    const all = usable.length > 0 && usable.every(({ id }) => this._picked.has(id));
    const some = usable.some(({ id }) => this._picked.has(id));
    return html`
      <span class="nx-checkbox ${some && !all ? 'indeterminate' : ''}">
        <input type="checkbox" aria-label="Select all shown schemas"
          .checked=${all} .indeterminate=${some && !all} ?disabled=${!usable.length}
          @change=${() => this.pick(usable.map(({ id }) => id), !all)} />
      </span>`;
  }

  renderRow(option) {
    const disabled = !option.usable;
    const title = option.title || option.id;
    const { variant, label, title: hint } = SCHEMA_STATUSES.invalid;
    const status = disabled
      ? renderStatusLight({ variant, label, title: option.issues.join('\n') || hint })
      : nothing;
    return html`
      <li class="row ${disabled ? 'disabled' : ''}">
        <label class="row-link">
          <span class="nx-checkbox">
            <input type="checkbox" .checked=${this._picked.has(option.id)} ?disabled=${disabled}
              @change=${({ target }) => this.pick([option.id], target.checked)} />
          </span>
          <span class="row-title" title=${title}>${title}</span>
          <span class="row-text" title=${option.id}>${option.id}</span>
          <span class="row-status">${status}</span>
        </label>
      </li>`;
  }

  renderList() {
    const { visible } = this;
    if (!visible.length) {
      return html`<div class="empty"><p>No schemas match "${this._query.trim()}".</p></div>`;
    }
    return html`
      <div class="list">
        <div class="list-head">
          ${this.renderSelectAll(visible)}
          <span>Title</span>
          <span>ID</span>
          <span></span>
        </div>
        <ul class="rows" aria-label="Schemas to add">
          ${visible.map((option) => this.renderRow(option))}
        </ul>
      </div>`;
  }

  render() {
    if (!this._request) return nothing;
    const count = this._picked.size;
    return html`
      <nx-dialog title="Add schemas" @close=${() => this.settle(undefined)}>
        <p class="intro">Select one or more schemas. Saving adds them to the endpoint.</p>
        <nx-search variant="field" size="m" placeholder="Search schemas" label="Search schemas"
          autofocus .value=${this._query}
          @input=${({ target }) => { this._query = target.value ?? ''; }}></nx-search>
        <div class="scroll">${this.renderList()}</div>
        <button type="button" slot="actions" class="nx-form-btn-secondary"
          @click=${() => this.shadowRoot.querySelector('nx-dialog')?.close()}>Cancel</button>
        <button type="button" slot="actions" class="nx-form-btn-primary" ?disabled=${!count}
          @click=${() => this.settle([...this._picked])}>${addLabel(count)}</button>
      </nx-dialog>`;
  }
}

customElements.define(EL_NAME, AddSchemasDialog);
