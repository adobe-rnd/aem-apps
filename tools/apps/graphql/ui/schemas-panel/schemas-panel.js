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
import {
  getAddableOptions, getIncludedOptions, getSchemaStatus, sortSchemaOptions,
} from './helpers/options.js';
import { SCHEMA_STATUSES } from '../utils/messages.js';
import { icon } from '../utils/icons.js';
import { listStyle, renderSortHeading } from '../shared/list/list.js';
import { renderStatusLight, statusLightStyle } from '../shared/status-light/status-light.js';

const [buttonStyle, formStyle, style] = await Promise.all([
  loadStyle('https://da.live/nx2/styles/buttons.css'),
  loadStyle('https://da.live/nx2/styles/form.css'),
  loadStyle(import.meta.url),
]);

const EL_NAME = 'gql-schemas-panel';

const DEFAULT_SORT = { key: 'title', direction: 'ascending' };

function renderStatus(option) {
  const kind = getSchemaStatus(option);
  if (!kind) return nothing;
  const { variant, label, title } = SCHEMA_STATUSES[kind];
  const issues = kind === 'invalid' && option.issues.join('\n');
  return renderStatusLight({ variant, label, title: issues || title });
}

const INTRO = html`
  <p class="intro">The Structured Content schemas whose content this endpoint can query.</p>`;

// The endpoint's schemas as saving writes them. `add()` opens a dialog to pick more (the
// header's Add schemas calls it). As on da.live browse, checking rows shows an action bar to
// remove them; removed schemas leave the list (Discard brings them back). `readonly` hides the
// changes.
// Emits `schemas-select` with { ids, selected }.
class SchemasPanel extends LitElement {
  static properties = {
    options: { attribute: false },
    busy: { type: Boolean },
    readonly: { type: Boolean },
    schemaEditorHref: { type: String },
    _sort: { state: true },
    _checked: { state: true },
  };

  constructor() {
    super();
    this._sort = DEFAULT_SORT;
    this._checked = new Set();
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [
      buttonStyle, formStyle, listStyle, statusLightStyle, style,
    ];
  }

  // Saving or a site change drops schemas from the list; drop their checks too.
  willUpdate(changed) {
    if (!changed.has('options') && !changed.has('readonly')) return;
    const ids = new Set(this.readonly ? [] : this.included.map(({ id }) => id));
    const kept = [...this._checked].filter((id) => ids.has(id));
    if (kept.length !== this._checked.size) this._checked = new Set(kept);
  }

  get checked() {
    return this.included.filter(({ id }) => this._checked.has(id));
  }

  check(ids, checked) {
    const next = new Set(this._checked);
    ids.forEach((id) => (checked ? next.add(id) : next.delete(id)));
    this._checked = next;
  }

  clearChecks() {
    this._checked = new Set();
  }

  get included() {
    return getIncludedOptions(this.options);
  }

  get visible() {
    return sortSchemaOptions({ options: this.included, ...this._sort });
  }

  select({ ids, selected }) {
    const detail = { ids, selected };
    this.dispatchEvent(new CustomEvent('schemas-select', { detail, bubbles: true, composed: true }));
  }

  async add() {
    await import('../add-schemas-dialog/add-schemas-dialog.js');
    const dialog = this.shadowRoot.querySelector('gql-add-schemas-dialog');
    const ids = await dialog.ask({ options: getAddableOptions(this.options) });
    if (ids?.length) this.select({ ids, selected: true });
  }

  // Only for the empty state; otherwise Add schemas is in the header.
  renderAdd() {
    if (this.readonly) return nothing;
    return html`
      <button type="button" class="nx-action-btn add" ?disabled=${this.busy}
        @click=${this.add}>Add schemas</button>`;
  }

  // Invalid schemas link to the Schema Editor.
  renderEditorLink(option) {
    if (getSchemaStatus(option) !== 'invalid') return nothing;
    return html`
      <a class="nx-action-btn-quiet nx-action-btn-icon" href=${this.schemaEditorHref}
        target="_blank" rel="noopener" title="Open in Schema Editor"
        aria-label="Open ${option.id} in Schema Editor">${icon({ name: 'openIn' })}</a>`;
  }

  renderCheckbox(option) {
    return html`
      <span class="nx-checkbox">
        <input type="checkbox" .checked=${this._checked.has(option.id)} ?disabled=${this.busy}
          @change=${({ target }) => this.check([option.id], target.checked)} />
      </span>`;
  }

  renderSelectAll(visible) {
    if (this.readonly) return nothing;
    const all = visible.every(({ id }) => this._checked.has(id));
    const some = visible.some(({ id }) => this._checked.has(id));
    return html`
      <span class="nx-checkbox ${some && !all ? 'indeterminate' : ''}">
        <input type="checkbox" aria-label="Select all schemas" ?disabled=${this.busy}
          .checked=${all} .indeterminate=${some && !all}
          @change=${() => this.check(visible.map(({ id }) => id), !all)} />
      </span>`;
  }

  // Invalid and not found schemas show their status after the title.
  renderRow(option) {
    const title = option.title || option.id;
    const checked = this._checked.has(option.id);
    const cells = html`
      ${this.readonly ? nothing : this.renderCheckbox(option)}
      <span class="row-name">
        <span class="row-title" title=${title}>${title}</span>${renderStatus(option)}
      </span>
      <span class="row-text muted" title=${option.id}>${option.id}</span>`;
    return html`
      <li class="row ${checked ? 'checked' : ''}">
        ${this.readonly
    ? html`<div class="row-link">${cells}</div>`
    : html`<label class="row-link">${cells}</label>`}
        <span class="row-actions">${this.renderEditorLink(option)}</span>
      </li>`;
  }

  renderList(visible) {
    const heading = (key, label) => renderSortHeading({
      key, label, sort: this._sort, onSort: (sort) => { this._sort = sort; },
    });
    return html`
      <div class="list ${this.readonly ? '' : 'selectable'}">
        <div class="list-head" role="group" aria-label="Sort by">
          ${this.renderSelectAll(visible)}
          ${heading('title', 'Title')}
          ${heading('id', 'ID')}
          <span></span>
        </div>
        <ul class="rows" aria-label="Schemas">${visible.map((option) => this.renderRow(option))}</ul>
      </div>`;
  }

  removeChecked() {
    const ids = this.checked.map(({ id }) => id);
    this.clearChecks();
    if (ids.length) this.select({ ids, selected: false });
  }

  // As on da.live browse: the count and clear on the left, the actions on the right.
  renderActionBar() {
    const { checked } = this;
    if (this.readonly || !checked.length) return nothing;
    const noun = checked.length === 1 ? 'schema' : 'schemas';
    return html`
      <div class="action-bar">
        <div class="action-bar-start">
          <button type="button" class="action-bar-clear" title="Unselect schemas"
            aria-label="Unselect schemas" @click=${this.clearChecks}>${icon({ name: 'close' })}</button>
          <span role="status" aria-live="polite">${checked.length} ${noun} selected</span>
        </div>
        <div class="action-bar-end" role="toolbar" aria-label="Selected schemas">
          <button type="button" ?disabled=${this.busy} @click=${this.removeChecked}>
            ${icon({ name: 'delete' })}<span>Remove</span></button>
        </div>
      </div>`;
  }

  renderContent() {
    if (!this.included.length) {
      return html`
        <div class="empty">
          <h2>No schemas yet</h2>
          <p>Add at least one schema. Its content becomes queryable when you save.</p>
          <div class="empty-actions">${this.renderAdd()}</div>
        </div>`;
    }
    return this.renderList(this.visible);
  }

  render() {
    if (!this.options.length) {
      return html`
        <div class="empty">
          <h2>No schemas yet</h2>
          <p>This site has no Structured Content schemas yet. Create one in the
            <a href=${this.schemaEditorHref} target="_blank" rel="noopener">Schema Editor</a>
            first.</p>
        </div>`;
    }
    return html`
      ${this.included.length ? INTRO : nothing}
      ${this.renderContent()}
      ${this.renderActionBar()}
      <gql-add-schemas-dialog></gql-add-schemas-dialog>`;
  }
}

customElements.define(EL_NAME, SchemasPanel);
