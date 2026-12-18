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
 * <sc-locales>: the record in each of the site's locations, one row per location: whether the
 * location has its own copy and how it got it (Translated, Rolled out), whether that copy is out
 * of date, and whether it is published. A row that can be translated has Translate, or
 * Retranslate for an out-of-date copy, which asks before replacing it.
 *
 * `rows`: core/model/locations.js `localeStates`, each with `url` (its address in Studio) and, for
 * an own copy, `publish` ({ label, tone }); null while loading. `busy`: the path being
 * translated. `error`, `note`: the last translation's. `msm`: Multi-site Management's address.
 * Fires `translate` with the row as `detail`, and `open` with the row on a plain click of a
 * copy's name.
 */
import { LitElement, html, nothing } from 'da-lit';
import { badge, buttons, loadStyle } from '../shared/styles.js';
import { localeBadge } from '../../core/model/locations.js';

const style = await loadStyle(import.meta.url);

class ScLocales extends LitElement {
  static properties = {
    rows: { attribute: false },
    busy: { attribute: false },
    error: { attribute: false },
    note: { attribute: false },
    msm: { attribute: false },
    _confirm: { state: true },
  };

  constructor() {
    super();
    this._confirm = ''; // the location whose copy Retranslate is about to replace
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [badge, buttons, style];
  }

  translate(l) {
    this._confirm = '';
    this.dispatchEvent(new CustomEvent('translate', { detail: l }));
  }

  /** A plain click on a copy's name asks to open it here; a modified one opens a tab as usual. */
  open(l, e) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    this.dispatchEvent(new CustomEvent('open', { detail: l }));
  }

  /** Translate (no copy yet), or Retranslate (an older copy), which asks first. */
  renderAction(l) {
    if (!l.from) return nothing;
    if (this.busy === l.path) {
      return html`<button type="button" class="nx-btn-outline nx-btn-sm" disabled>Translating…</button>`;
    }
    const again = Boolean(l.stale);
    return html`<button type="button" class="nx-btn-outline nx-btn-sm" ?disabled=${Boolean(this.busy)}
      aria-expanded=${again ? String(this._confirm === l.path) : nothing}
      title="Translate ${l.from.path} into ${l.label}${again ? ' again' : ''}"
      @click=${() => (again ? this.ask(l) : this.translate(l))}>${again ? 'Retranslate' : 'Translate'}</button>`;
  }

  ask(l) {
    this._confirm = this._confirm === l.path ? '' : l.path;
  }

  renderConfirm(l) {
    if (this._confirm !== l.path) return nothing;
    return html`<div class="confirm" role="group" aria-label="Retranslate ${l.label}">
      <p>Replace this copy with a new translation? Its current version is saved first, so you can restore it.</p>
      <div class="confirm-actions">
        <button type="button" class="nx-action-btn-quiet nx-btn-sm" @click=${() => { this._confirm = ''; }}>Cancel</button>
        <button type="button" class="nx-btn-accent nx-btn-sm" @click=${() => this.translate(l)}>Replace</button>
      </div>
    </div>`;
  }

  renderRow(l) {
    const s = localeBadge(l);
    const name = l.current || l.state !== 'own' ? html`<span class="name">${l.label}</span>`
      : html`<a class="name" href=${l.url} target="_top" title="Open ${l.path}"
          @click=${(e) => this.open(l, e)}>${l.label}</a>`;
    return html`<li class="locale">
      <div class="head">${name} <code>${l.language}</code></div>
      <div class="action">${this.renderAction(l)}</div>
      <div class="state">
        <span class="badge ${s.tone}">${s.label}</span>
        ${l.publish ? html`<span class="badge ${l.publish.tone}">${l.publish.label}</span>` : nothing}
        ${s.hint ? html`<span class="hint">${s.hint}</span>` : nothing}
      </div>
      ${this.renderConfirm(l)}
    </li>`;
  }

  render() {
    if (!this.rows) return html`<p class="info-note">Checking…</p>`;
    return html`
      <ul class="locales">${this.rows.map((l) => this.renderRow(l))}</ul>
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
      ${this.note ? html`<p class="info-note" role="status">${this.note}</p>` : nothing}
      <p class="info-note">Roll out, or translate many records at once, in
        <a href=${this.msm} target="_blank" rel="noopener">Multi-site Management</a>.</p>`;
  }
}

if (!customElements.get('sc-locales')) customElements.define('sc-locales', ScLocales);
