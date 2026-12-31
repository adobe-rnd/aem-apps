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
 * <sc-locales-panel>: the record in each of the site's locations, one row per location: whether
 * the location has its own copy and how it got it (Translated, Rolled out), whether that copy is
 * out of date, and whether it is published. A row that can be translated has Translate, or
 * Retranslate for an out-of-date copy, which asks before replacing it. Ported from SC Studio's
 * `sc-locales` (AEMXSC/sc-studio ui/locales/locales.js, by Courtney Remekie).
 *
 * `rows`: core/locations.js `localeStates`, each with `url` (its address in the editor) and, for
 * an own copy, `publish` (preview and publication badges, each { label, tone });
 * null when the record is in no location, undefined
 * while loading. `busy`: the path being
 * translated. `error`, `note`: the last translation's. `msm`: Multi-site Management's address.
 * `unavailable`: why the panel can't work. `publishing`: the locales list is being published
 * (`publish-list`). `delivering`: the preview or publish in flight, as `<path>|<action>`. A
 * delivery badge of an own copy is a button: it fires `deliver` (`{ path, action }`: `preview`,
 * `publish`, `unpreview` or `unpublish`), the last two after asking. Fires `translate` with the
 * row as `detail`, `open`
 * with the row on a plain click of a copy's name, and `refresh`.
 */
/* eslint-disable import/no-unresolved, no-underscore-dangle */
import { LitElement, html, nothing } from 'da-lit';
import { localeBadge, outOfDateTab } from '../core/locations.js';
import { deliveryAction } from '../core/storage.js';

const VERB = {
  preview: 'Preview', unpreview: 'Unpreview', publish: 'Publish', unpublish: 'Unpublish',
};
const UNDO_NOTE = {
  unpreview: 'Remove the preview of this copy? If it is published, it is unpublished too. Its source is kept.',
  unpublish: 'Unpublish this copy? It stays previewed.',
};

const style = new CSSStyleSheet();
style.replaceSync(await (await fetch(new URL('./sc-locales-panel.css', import.meta.url))).text());

class ScLocalesPanel extends LitElement {
  static properties = {
    rows: { attribute: false },
    busy: { attribute: false },
    error: { attribute: false },
    note: { attribute: false },
    msm: { attribute: false },
    loading: { attribute: false },
    unavailable: { attribute: false },
    publishing: { attribute: false },
    delivering: { attribute: false },
    _confirm: { state: true },
    _ask: { state: true },
  };

  constructor() {
    super();
    this.rows = undefined;
    this._confirm = ''; // the location whose copy Retranslate is about to replace
    this._ask = ''; // the `<path>|<action>` Unpreview or Unpublish is about to do
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  translate(l) {
    this._confirm = '';
    this.dispatchEvent(new CustomEvent('translate', { detail: l }));
  }

  /** A plain click on a copy's name opens it in the editor; a modified one opens a tab as usual. */
  open(l, e) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    this.dispatchEvent(new CustomEvent('open', { detail: l }));
  }

  ask(l) {
    this._confirm = this._confirm === l.path ? '' : l.path;
  }

  deliver(l, action) {
    this._ask = '';
    this.dispatchEvent(new CustomEvent('deliver', { detail: { path: l.path, action } }));
  }

  /** A delivery badge as a button: it does what isn't done yet, or undoes it (asking first). */
  renderDelivery(l, kind, badge) {
    const { action, undo } = deliveryAction(kind, badge.label);
    const key = `${l.path}|${action}`;
    return html`<button type="button" class="badge action ${badge.tone}"
      ?disabled=${Boolean(this.delivering || this.busy)}
      aria-expanded=${undo ? String(this._ask === key) : nothing}
      title="${VERB[action]} ${l.path}"
      @click=${() => (undo ? this.askDelivery(key) : this.deliver(l, action))}
      >${this.delivering === key ? `${VERB[action]}ing…` : badge.label}</button>`;
  }

  askDelivery(key) {
    this._ask = this._ask === key ? '' : key;
  }

  renderDeliveryConfirm(l) {
    const [path, action] = this._ask.split('|');
    if (path !== l.path) return nothing;
    return html`<div class="confirm" role="group" aria-label="${VERB[action]} ${l.label}">
      <p>${UNDO_NOTE[action]}</p>
      <div class="confirm-actions">
        <button type="button" class="btn quiet" @click=${() => { this._ask = ''; }}>Cancel</button>
        <button type="button" class="btn accent" @click=${() => this.deliver(l, action)}>${VERB[action]}</button>
      </div>
    </div>`;
  }

  /** Translate (no copy yet), or Retranslate (an older copy), which asks first. */
  renderAction(l) {
    if (!l.from) return nothing;
    if (this.busy === l.path) return html`<button type="button" class="btn" disabled>Translating…</button>`;
    const again = Boolean(l.stale);
    return html`<button type="button" class="btn" ?disabled=${Boolean(this.busy || this.delivering)}
      aria-expanded=${again ? String(this._confirm === l.path) : nothing}
      title="Translate ${l.from.path} into ${l.label}${again ? ' again' : ''}"
      @click=${() => (again ? this.ask(l) : this.translate(l))}>${again ? 'Retranslate' : 'Translate'}</button>`;
  }

  renderConfirm(l) {
    if (this._confirm !== l.path) return nothing;
    return html`<div class="confirm" role="group" aria-label="Retranslate ${l.label}">
      <p>Replace this copy with a new translation? Its current version is saved first, so you can restore it.</p>
      <div class="confirm-actions">
        <button type="button" class="btn quiet" @click=${() => { this._confirm = ''; }}>Cancel</button>
        <button type="button" class="btn accent" @click=${() => this.translate(l)}>Replace</button>
      </div>
    </div>`;
  }

  renderRow(l) {
    const s = localeBadge(l);
    const name = l.current || l.state !== 'own' ? html`<span class="name">${l.label}</span>`
      : html`<a class="name" href=${l.url} target="_top" title="Open ${l.path}"
          @click=${(e) => this.open(l, e)}>${l.label}</a>`;
    const stated = s || l.publish;
    return html`<li class="locale ${l.current ? 'current' : ''}" aria-current=${l.current ? 'true' : nothing}>
      <div class="head">${name} <code>${l.language}</code>
        ${l.source ? nothing : html`<span class="badge">Source</span>`}</div>
      <div class="action">${this.renderAction(l)}</div>
      ${stated ? html`<div class="state">
        ${s?.label ? html`<span class="badge ${s.tone}">${s.label}</span>` : nothing}
        ${l.publish ? l.publish.map((p, i) => this.renderDelivery(l, i ? 'publish' : 'preview', p)) : nothing}
        ${s?.hint ? html`<span class="hint">${s.hint}</span>` : nothing}
      </div>` : nothing}
      ${this.renderConfirm(l)}
      ${this.renderDeliveryConfirm(l)}
    </li>`;
  }

  renderHeader() {
    const { alert } = outOfDateTab(this.rows);
    return html`<header>
      <h1>Locales</h1>
      ${this.rows ? html`<button type="button" class="btn accent publish-list"
        ?disabled=${this.publishing || Boolean(this.busy || this.delivering)}
        aria-busy=${Boolean(this.publishing)}
        title="Publish the site's locations as /locations.json, for apps that can't read the site config"
        @click=${() => this.dispatchEvent(new CustomEvent('publish-list'))}
        >${this.publishing ? 'Publishing…' : 'Publish locales list'}</button>` : nothing}
      ${alert ? html`<span class="badge warn">${alert}</span>` : nothing}
      <button type="button" class="btn quiet refresh" ?disabled=${this.loading || Boolean(this.busy || this.delivering)}
        @click=${() => this.dispatchEvent(new CustomEvent('refresh'))}>${this.loading ? 'Checking…' : 'Refresh'}</button>
    </header>`;
  }

  renderBody() {
    if (this.unavailable) return html`<p class="info-note">${this.unavailable}</p>`;
    if (this.rows === undefined) return html`<p class="info-note" role="status">Checking…</p>`;
    if (this.rows === null) {
      return html`<p class="info-note">This record isn't in any of the site's locations. Set them up in
        <a href=${this.msm} target="_blank" rel="noopener">Multi-site Management</a>.</p>`;
    }
    return html`<ul class="locales">${this.rows.map((l) => this.renderRow(l))}</ul>`;
  }

  render() {
    return html`
      ${this.renderHeader()}
      ${this.renderBody()}
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
      ${this.note ? html`<p class="info-note" role="status">${this.note}</p>` : nothing}
      ${this.rows ? html`<p class="info-note">Roll out, or translate many records at once, in
        <a href=${this.msm} target="_blank" rel="noopener">Multi-site Management</a>.</p>` : nothing}`;
  }
}

if (!customElements.get('sc-locales-panel')) customElements.define('sc-locales-panel', ScLocalesPanel);
