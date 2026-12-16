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
 * A record's Info, drawn as Experience Workspace draws a file's details (da-live
 * shared/da-file-item, its details popover): one row per fact, the label in a narrow grey
 * column, Version and Modified by as EW counts them, and Previewed and Published as links to
 * those pages. A record adds what a page doesn't have: its status, title, location, model and
 * first version. Basic and Metadata are a segmented control, as EW's browse view switches.
 * Metadata shows the record's schema name and title, then whatever the host puts in the
 * `metadata` slot (the model's metadata and governance forms).
 *
 * The host sets `details`; a fact still loading is undefined and reads "Checking", as in EW.
 */
import { LitElement, html, nothing } from 'da-lit';
import getNx2 from '../shared/nx.js';
import { badge, loadStyle } from '../shared/styles.js';
import icon from '../shared/icons.js';
import { dateParts } from '../../core/model/versions.js';

await import(`${getNx2()}/blocks/shared/segmented-btn/segmented.js`);
const style = await loadStyle(import.meta.url);

const TABS = [{ value: 'basic', label: 'Basic' }, { value: 'metadata', label: 'Metadata' }];
const COPIED_MS = 1500;

/**
 * @typedef {object} RecordDetails
 * @property {{ label: string, tone: string }} [status] Published, Previewed or Draft
 * @property {string} title
 * @property {string} location `/org/site/path`
 * @property {{ title: string, name: string, url: string }} model
 * @property {number} [version] saved versions, as EW counts them
 * @property {string} [modifiedBy]
 * @property {{ at: number, by: string } | null} [first] the first version
 * @property {number | null} [edited] when the record was last saved
 * @property {{ at: string, by: string, url: string } | null} [preview] null: not previewed
 * @property {{ at: string, by: string, url: string } | null} [live] null: not published
 * @property {boolean} [unauthorized] AEM's status couldn't be read
 * @property {{ schemaName: string, title: string }} metadata the record's own (Metadata tab)
 */

const checking = (value, draw = (v) => v) => (value === undefined ? 'Checking' : draw(value));
const stamp = (at) => {
  const { date, time } = dateParts(at);
  return `${date} ${time}`;
};
const byline = (v) => (v ? html`${stamp(v.at)}${v.by ? html` <span class="by">${v.by}</span>` : nothing}` : '—');

class ScInfo extends LitElement {
  static properties = {
    details: { attribute: false },
    _tab: { state: true },
    _copied: { state: true },
  };

  constructor() {
    super();
    this._tab = 'basic';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [badge, style];
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    clearTimeout(this._copyTimer);
  }

  selectTab(e) {
    this._tab = e.detail.value;
    this.dispatchEvent(new CustomEvent('tab', { detail: { tab: this._tab } }));
  }

  async copyLocation() {
    try {
      await navigator.clipboard.writeText(this.details.location);
      this._copied = true;
      clearTimeout(this._copyTimer);
      this._copyTimer = setTimeout(() => { this._copied = false; }, COPIED_MS);
    } catch { /* clipboard unavailable, as EW's copy buttons */ }
  }

  renderAem(env, label, empty, linkTitle) {
    const { unauthorized } = this.details;
    const v = this.details[env];
    let text;
    if (unauthorized) text = 'Not authorized';
    else text = checking(v, (s) => (s ? stamp(s.at) : empty));
    return html`
      <div>
        <p class="title" id="${env}-label">${label}</p>
        ${v?.url && !unauthorized ? html`
          <p><a class="aem" href=${v.url} target="_blank" rel="noopener" title=${linkTitle}
            aria-labelledby="${env}-label ${env}-date"><span id="${env}-date">${text}</span></a>${v.by ? html` <span class="by">${v.by}</span>` : nothing}</p>`
    : html`<p id="${env}-date">${text}</p>`}
      </div>`;
  }

  renderBasic() {
    const d = this.details;
    const row = (label, value) => html`<div><p class="title">${label}</p><p>${value}</p></div>`;
    return html`
      <div class="details">
        ${row('Status', checking(d.status, (s) => html`<span class="badge ${s.tone}">${s.label}</span>`))}
        ${row('Title', d.title || '—')}
        <div>
          <p class="title">Location</p>
          <p class="location"><span class="path">${d.location}</span>
            <button type="button" class="copy" aria-label="Copy the location" title="Copy the location"
              @click=${this.copyLocation}>${icon(this._copied ? 'checkmarkcircle' : 'copy')}</button></p>
        </div>
        ${row('Model', html`<a href=${d.model.url} target="_blank" rel="noopener" title="Open in Schema Editor">${d.model.title}</a> <code>${d.model.name}</code>`)}
        ${row('Version', checking(d.version))}
        ${row('Modified by', checking(d.modifiedBy))}
        ${row('First version', checking(d.first, byline))}
        ${row('Last modified', checking(d.edited, (at) => (at ? stamp(at) : '—')))}
        ${this.renderAem('preview', 'Previewed', 'Not previewed', 'Open preview')}
        ${this.renderAem('live', 'Published', 'Not published', 'Open published page')}
      </div>`;
  }

  renderMetadata() {
    const { schemaName, title } = this.details.metadata;
    return html`
      <div class="details">
        <div><p class="title">Schema name</p><p>${schemaName || '—'}</p></div>
        <div><p class="title">Title</p><p>${title || '—'}</p></div>
      </div>`;
  }

  render() {
    if (!this.details) return nothing;
    const basic = this._tab === 'basic';
    return html`
      <nx-segmented-btn label="Info" .items=${TABS} .value=${this._tab} @change=${this.selectTab}></nx-segmented-btn>
      ${basic ? this.renderBasic() : this.renderMetadata()}
      <slot name="metadata" ?hidden=${basic}></slot>`;
  }
}

if (!customElements.get('sc-info')) customElements.define('sc-info', ScInfo);
