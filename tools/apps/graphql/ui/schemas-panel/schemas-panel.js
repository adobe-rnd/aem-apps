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
  canToggle, filterSchemaOptions, getSchemaChange, getSchemaStatus,
  SCHEMA_FILTERS, sortSchemaOptions,
} from './helpers/options.js';
import { SCHEMA_CHANGES } from '../utils/messages.js';
import { icon } from '../utils/icons.js';
import { listStyle, renderSkeletonRows, renderSortHeading } from '../shared/list/list.js';
import { renderStatusLight, statusLightStyle } from '../shared/status-light/status-light.js';

const [buttonStyle, formStyle, style] = await Promise.all([
  loadStyle('https://da.live/nx2/styles/buttons.css'),
  loadStyle('https://da.live/nx2/styles/form.css'),
  loadStyle(import.meta.url),
]);

const EL_NAME = 'gql-schemas-panel';

const DEFAULT_SORT = { key: 'title', direction: 'ascending' };

// What is wrong with a schema that can't be used, as the Schema Editor list words it.
function alertOf(option) {
  const kind = getSchemaStatus(option);
  if (kind === 'missing') return { kind, label: 'Schema not found' };
  if (kind !== 'invalid') return null;
  const count = option.issues.length || 1;
  return { kind, label: `${count} ${count === 1 ? 'error' : 'errors'}` };
}

// The search matches a row's alert as shown, e.g. "errors" or "not found".
const statusLabel = (option) => alertOf(option)?.label;

// What saving changes for this schema, until it's saved.
function renderChange(option) {
  const change = getSchemaChange(option);
  if (!change) return nothing;
  return renderStatusLight(SCHEMA_CHANGES[change]);
}

// All of the site's schemas in one list: a check box per schema says whether the endpoint has
// it, and Save writes that. The screen's bar holds the search (`query`) and the `filter`
// (a SCHEMA_FILTERS key) that pick what the list shows.
// Schemas checked or unchecked stay in the list until the search or filter changes, so they
// don't jump away. Unsaved changes are marked per schema. Invalid schemas can't be added, only
// removed. `readonly` lists only the endpoint's schemas, without check boxes. `loading` shows
// placeholder rows while the endpoint and its schemas load.
// Emits `schemas-select` with { ids, selected } and `filter-change` with { value }.
class SchemasPanel extends LitElement {
  static properties = {
    options: { attribute: false },
    readonly: { type: Boolean },
    loading: { type: Boolean },
    schemaEditorHref: { type: String },
    filter: { type: String },
    query: { type: String },
    _sort: { state: true },
  };

  constructor() {
    super();
    this.options = [];
    this.filter = 'all';
    this.query = '';
    this._sort = DEFAULT_SORT;
    this._kept = new Set();
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [
      buttonStyle, formStyle, listStyle, statusLightStyle, style,
    ];
  }

  willUpdate(changed) {
    if (changed.has('filter') || changed.has('query')) this._kept = new Set();
  }

  // Read-only shows the endpoint's schemas, with no filter to change.
  get shown() {
    return this.readonly ? 'included' : this.filter;
  }

  get visible() {
    const test = SCHEMA_FILTERS[this.shown] ?? SCHEMA_FILTERS.all;
    const shown = this.options.filter((option) => test(option) || this._kept.has(option.id));
    const matches = filterSchemaOptions({ options: shown, query: this.query, statusLabel });
    return sortSchemaOptions({ options: matches, ...this._sort });
  }

  setFilter(value) {
    this.dispatchEvent(new CustomEvent('filter-change', { detail: { value } }));
  }

  select(ids, selected) {
    if (!ids.length) return;
    ids.forEach((id) => this._kept.add(id));
    const detail = { ids, selected };
    this.dispatchEvent(new CustomEvent('schemas-select', { detail, bubbles: true, composed: true }));
  }

  renderIntro() {
    const text = this.readonly
      ? 'Structured Content schemas available through this endpoint.'
      : 'Select the Structured Content schemas to make available through this endpoint.';
    return html`<p class="intro">${text}</p>`;
  }

  // As the Schema Editor list's alert: a red triangle with what is wrong and, for an invalid
  // schema, the way to the Schema Editor.
  renderAlert(option) {
    const alert = alertOf(option);
    if (!alert) return nothing;
    return html`
      <span class="row-alert">
        ${icon({ name: 'alert' })}<span>${alert.label}</span>
        ${alert.kind === 'invalid' ? html`<span aria-hidden="true">·</span>
          <a class="alert-open" href=${this.schemaEditorHref} target="_blank" rel="noopener">
            Open in Schema Editor</a>` : nothing}
      </span>`;
  }

  renderCheckbox(option) {
    const title = option.title || option.id;
    return html`
      <span class="nx-checkbox">
        <input type="checkbox" aria-label="Include ${title}" .checked=${option.selected}
          ?disabled=${!canToggle(option)}
          @change=${({ target }) => this.select([option.id], target.checked)} />
      </span>`;
  }

  // Includes, or removes, every schema shown that can be. Not on Included, where it would only
  // remove them all; its slot is kept so the columns line up.
  renderSelectAll(visible) {
    if (this.readonly) return nothing;
    if (this.loading || this.shown === 'included') return html`<span></span>`;
    const toggleable = visible.filter(canToggle);
    const all = !!toggleable.length && toggleable.every(({ selected }) => selected);
    const some = toggleable.some(({ selected }) => selected);
    const ids = toggleable.filter(({ selected }) => selected === all).map(({ id }) => id);
    return html`
      <span class="nx-checkbox ${some && !all ? 'indeterminate' : ''}">
        <input type="checkbox" aria-label=${all ? 'Remove all shown schemas' : 'Include all shown schemas'}
          ?disabled=${!toggleable.length}
          .checked=${all} .indeterminate=${some && !all}
          @change=${() => this.select(ids, !all)} />
      </span>`;
  }

  renderRow(option) {
    const title = option.title || option.id;
    const editable = !this.readonly && canToggle(option);
    const cells = html`
      ${this.readonly ? nothing : this.renderCheckbox(option)}
      <span class="row-title" title=${title}>${title}</span>
      <span class="row-text muted" title=${option.id}>${option.id}</span>
      <span class="row-status">${this.renderAlert(option)}${renderChange(option)}</span>`;
    const classes = ['row', option.selected ? 'included' : '', editable ? '' : 'locked'].join(' ');
    return html`
      <li class=${classes}>
        ${editable
    ? html`<label class="row-link">${cells}</label>`
    : html`<div class="row-link">${cells}</div>`}
      </li>`;
  }

  renderEmpty() {
    if (this.query) return html`<p class="no-match">No schemas match “${this.query}”.</p>`;
    if (this.shown === 'included') {
      return html`
        <div class="empty">
          <h2>No schemas included</h2>
          <p>Select schemas to make their content available through this endpoint. Changes
            apply when you save.</p>
          <div class="empty-actions">
            <button type="button" class="nx-action-btn"
              @click=${() => this.setFilter('all')}>
              Show all schemas</button>
          </div>
        </div>`;
    }
    return nothing;
  }

  renderList(visible) {
    const heading = (key, label) => renderSortHeading({
      key,
      label,
      sort: this._sort,
      disabled: this.loading,
      onSort: (sort) => { this._sort = sort; },
    });
    return html`
      <div class="list ${this.readonly ? '' : 'selectable'}">
        <div class="list-head" role="group" aria-label="Sort by">
          ${this.renderSelectAll(visible)}
          ${heading('title', 'Title')}
          ${heading('id', 'ID')}
          ${heading('status', 'Status')}
        </div>
        <ul class="rows" aria-busy=${this.loading ? 'true' : nothing}
          aria-label=${this.loading ? 'Loading schemas' : 'Schemas'}>
          ${this.loading ? renderSkeletonRows() : visible.map((option) => this.renderRow(option))}
        </ul>
      </div>`;
  }

  render() {
    if (this.loading) return html`${this.renderIntro()}${this.renderList([])}`;
    if (!this.options.length) {
      return html`
        <div class="empty">
          <h2>No schemas yet</h2>
          <p>This site has no Structured Content schemas yet. Create one in the
            <a href=${this.schemaEditorHref} target="_blank" rel="noopener">Schema Editor</a>
            first.</p>
        </div>`;
    }
    const { visible } = this;
    return html`
      ${this.renderIntro()}
      ${visible.length ? this.renderList(visible) : this.renderEmpty()}`;
  }
}

customElements.define(EL_NAME, SchemasPanel);
