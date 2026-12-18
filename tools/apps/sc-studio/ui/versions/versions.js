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
 * A record's version history, drawn as Experience Workspace's Versions panel draws a page's
 * (da-live blocks/canvas/ew-canvas-versions): All / Only me, a (+) that saves a named version,
 * then Current, the saved versions and the edits between them as "N changes". A saved version
 * compares with the record as it is now, field by field, on click or from its … menu, and
 * restores from that menu after a confirmation. Opening "N changes" shows what those edits
 * changed: the fields that differ between the saved versions on either side of them, which
 * Experience Workspace's panel doesn't show (its history says who and when, not what).
 *
 * The host gives it `source`, the record's history (ui/versions/controller.js), and `email`, the
 * signed-in user's, for "Only me". Both modes draw this one element: SC Editor's Info panel and the
 * visual editor's Versions panel.
 */
import { LitElement, html, nothing } from 'da-lit';
import getNx2 from '../shared/nx.js';
import {
  buttons, form, spinner, loadStyle,
} from '../shared/styles.js';
import icon from '../shared/icons.js';
import {
  dateParts, editSpan, textChange, timelineItems,
} from '../../core/model/versions.js';

const nx2 = getNx2();
await Promise.all([
  import(`${nx2}/blocks/shared/menu/menu.js`),
  import(`${nx2}/blocks/shared/dialog/dialog.js`),
]);
const style = await loadStyle(import.meta.url);

async function showError(text) {
  const { showToast, VARIANT_ERROR } = await import(`${nx2}/blocks/shared/toast/toast.js`);
  showToast({ text, variant: VARIANT_ERROR });
}

const onKey = (fn) => (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  fn(e);
};

/**
 * @typedef {object} VersionSource
 * @property {() => Promise<object[] | null>} list history rows (`versionRows`), newest first;
 *   null when the history couldn't be read
 * @property {(label: string) => Promise<boolean>} create saves the record as a version
 * @property {(row: object) => Promise<{ label: string, then: string, now: string }[]>} compare
 *   the fields in which a saved version differs from the record as it is now
 * @property {(before: object, after: object | null) => Promise<{ label: string, then: string,
 *   now: string }[]>} changes the fields in which two saved versions differ (`after` null: the
 *   record as it is now)
 * @property {(row: object) => Promise<void>} restore puts a saved version back; throws with a
 *   message the author can read
 */
/** Fields that differ between two states of the record, one row each, the change marked. */
function fieldTable(fields, thenLabel, nowLabel) {
  const row = (f) => {
    const { then, now } = textChange(f.then, f.now);
    return html`<tr><th scope="row">${f.label}</th>
      <td>${then[0]}${then[1] ? html`<del>${then[1]}</del>` : nothing}${then[2]}</td>
      <td>${now[0]}${now[1] ? html`<ins>${now[1]}</ins>` : nothing}${now[2]}</td></tr>`;
  };
  return html`
    <table class="compare">
      <thead><tr><th scope="col">Field</th><th scope="col">${thenLabel}</th><th scope="col">${nowLabel}</th></tr></thead>
      <tbody>${fields.map(row)}</tbody>
    </table>`;
}

class ScVersions extends LitElement {
  static properties = {
    source: { attribute: false },
    email: { type: String },
    _filter: { state: true },
    _rows: { state: true },
    _loadError: { state: true },
    _refreshing: { state: true },
    _newVersion: { state: true },
    _saving: { state: true },
    _compare: { state: true },
    _changes: { state: true },
    _restoreRow: { state: true },
    _restoring: { state: true },
  };

  constructor() {
    super();
    this._filter = 'all';
    this._changes = new Map();
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [form, buttons, spinner, style];
  }

  willUpdate(changed) {
    if (changed.has('source')) {
      this._newVersion = null;
      this._compare = null;
      this._restoreRow = null;
      this.refresh({ showLoading: true });
    }
  }

  updated(changed) {
    if (changed.has('_newVersion') && this._newVersion) {
      const input = this.shadowRoot.querySelector('.nx-input');
      input?.focus();
      input?.select();
    }
  }

  /** Reads the history again; the list stays on screen meanwhile unless `showLoading`. */
  async refresh({ showLoading = false } = {}) {
    const { source } = this;
    if (!source) return;
    this._request = (this._request ?? 0) + 1;
    const request = this._request;
    if (showLoading) this._rows = undefined;
    this._refreshing = true;
    this._loadError = false;
    this._changes = new Map();
    const rows = await source.list();
    if (request !== this._request || source !== this.source) return;
    this._refreshing = false;
    if (rows === null) {
      this._loadError = true;
      showError('Could not load version history. Please try again.');
      return;
    }
    this._rows = rows;
  }

  handleNew() {
    this._newVersion = dateParts(Date.now());
  }

  handleCancel() {
    this._newVersion = null;
  }

  async handleNewSubmit(e) {
    e.preventDefault();
    if (this._saving) return;
    const { source } = this;
    this._saving = true;
    const ok = await source.create(e.target.elements.label?.value.trim() ?? '');
    this._saving = false;
    if (source !== this.source) return;
    if (!ok) {
      showError('Could not save version. Please try again.');
      return;
    }
    this._newVersion = null;
    this.refresh();
  }

  /** Shows how a saved version differs from now, under its row; again, or Current, hides it. */
  async handleCompare(row) {
    if (this._compare?.row.url === row.url) {
      this._compare = null;
      return;
    }
    const { source } = this;
    this._compare = { row };
    try {
      const fields = await source.compare(row);
      if (this._compare?.row === row) this._compare = { row, fields };
    } catch (error) {
      if (this._compare?.row === row) this._compare = null;
      showError(error.message || 'Could not load the selected version.');
    }
  }

  /** Opening a group of edits loads what they changed; closing it forgets that. */
  async handleChangesToggle(e, span, key) {
    const { open } = e.target;
    if (open === this._changes.has(key)) return;
    const next = new Map(this._changes);
    if (!open) {
      next.delete(key);
      this._changes = next;
      return;
    }
    this._changes = next.set(key, {});
    if (!span.before) return;
    const set = (value) => {
      if (!this._changes.has(key)) return;
      this._changes = new Map(this._changes).set(key, value);
    };
    try {
      set({ fields: await this.source.changes(span.before, span.after) });
    } catch (error) {
      set({ error: true });
      showError(error.message || 'Could not load what these edits changed.');
    }
  }

  handleRestoreCancel() {
    if (!this._restoring) this._restoreRow = null;
  }

  async handleRestoreConfirm() {
    const row = this._restoreRow;
    this._restoring = true;
    try {
      await this.source.restore(row);
      this._compare = null;
      this.refresh();
    } catch (error) {
      showError(error.message || 'Could not restore the selected version.');
    } finally {
      this._restoring = false;
      this._restoreRow = null;
    }
  }

  renderNewRow() {
    return html`
      <li class="versionentry is-new">
        <span class="versionicon"></span>
        <form class="new-row" @submit=${this.handleNewSubmit}
          @keydown=${(e) => { if (e.key === 'Escape') this.handleCancel(); }}>
          <input type="text" name="label" placeholder="Version name" aria-label="Version name"
            class="nx-input" .value=${`Version ${this._newVersion.date}`} ?readonly=${this._saving} />
          <div class="new-actions">
            <button type="submit" class="nx-action-btn nx-btn-sm" ?disabled=${this._saving}
              aria-label=${this._saving ? 'Saving' : nothing}>
              ${this._saving ? html`<span class="nx-loading-spinner" aria-hidden="true"></span>` : 'Save'}
            </button>
            <button type="button" class="nx-action-btn-icon nx-btn-sm" aria-label="Cancel"
              ?disabled=${this._saving} @click=${this.handleCancel}>${icon('close')}</button>
          </div>
        </form>
      </li>`;
  }

  renderCurrentRow() {
    const close = () => { this._compare = null; };
    return html`
      <li class="versionentry is-current" tabindex="0" role="button" @click=${close} @keydown=${onKey(close)}>
        <span class="versionicon">${icon('targetsmall', '0 0 16 16')}</span>
        <span class="versionname">Current</span>
      </li>`;
  }

  renderVersion(row) {
    const { date, time } = dateParts(row.at);
    const comparing = this._compare?.row.url === row.url;
    const items = [{ section: 'Actions' }, { id: 'restore', label: 'Restore' }, { id: 'compare', label: 'Compare' }];
    const select = (e) => {
      if (e.detail.id === 'restore') this._restoreRow = row;
      else if (!comparing) this.handleCompare(row);
    };
    const compare = () => this.handleCompare(row);
    return html`
      <li class="versionentry is-version${comparing ? ' is-comparing' : ''}">
        <span class="versionicon">${icon('targetsmall', '0 0 16 16')}</span>
        <div class="version-row" tabindex="0" role="button" aria-expanded=${comparing ? 'true' : 'false'}
          @click=${compare} @keydown=${onKey(compare)}>
          <div class="version-info">
            <span class="versionname">${row.label || date}</span>
            <span class="meta">${date}, ${time}</span>
            ${row.by ? html`<span class="user">${row.by}</span>` : nothing}
          </div>
          <nx-menu .items=${items} placement="auto" @click=${(e) => e.stopPropagation()}
            @keydown=${(e) => e.stopPropagation()} @select=${select}>
            <button slot="trigger" type="button" class="version-more-btn" aria-label="More actions">${icon('more')}</button>
          </nx-menu>
        </div>
        ${comparing ? this.renderCompare() : nothing}
      </li>`;
  }

  renderCompare() {
    const { fields } = this._compare;
    if (!fields) return html`<p class="compare-note">Comparing…</p>`;
    if (!fields.length) return html`<p class="compare-note">Same as now.</p>`;
    return fieldTable(fields, 'This version', 'Now');
  }

  renderChanges(span, { fields, error }) {
    if (!span.before) return html`<p class="compare-note">No saved version before these edits to compare with.</p>`;
    if (error) return html`<p class="compare-note">Could not load what these edits changed.</p>`;
    if (!fields) return html`<p class="compare-note">Loading changes…</p>`;
    if (!fields.length) return html`<p class="compare-note">No net change: every field ended as it started.</p>`;
    return fieldTable(fields, 'Before', 'After');
  }

  renderAudits({ audits }) {
    const n = audits.length;
    const span = editSpan(this._rows, audits);
    const key = `${span.before?.url}|${span.after?.url}`;
    const changes = this._changes.get(key);
    return html`
      <li class="versionentry is-audit">
        <details ?open=${!!changes} @toggle=${(e) => this.handleChangesToggle(e, span, key)}>
          <summary>
            <span class="versionicon">${icon('chevrondown')}</span>
            <span class="versionname">${n} change${n > 1 ? 's' : ''}</span>
          </summary>
          <ul class="auditlist">
            ${audits.map((a) => {
    const { date, time } = dateParts(a.at);
    return html`<li class="audititem"><span class="meta">${date}, ${time}</span>${a.by ? html`<span class="user">${a.by}</span>` : nothing}</li>`;
  })}
          </ul>
          ${changes ? this.renderChanges(span, changes) : nothing}
        </details>
      </li>`;
  }

  renderRestoreDialog() {
    const { date } = dateParts(this._restoreRow.at);
    return html`
      <nx-dialog title="Restore version" ?busy=${this._restoring} @close=${this.handleRestoreCancel}>
        <span>Replace the record with the content from <strong>${this._restoreRow.label || date}</strong>?
          The record as it is now is saved as a version first.</span>
        <button slot="actions" class="nx-form-btn-secondary" ?disabled=${this._restoring}
          @click=${this.handleRestoreCancel}>Cancel</button>
        <button slot="actions" class="nx-form-btn-primary" ?disabled=${this._restoring}
          @click=${this.handleRestoreConfirm}>${this._restoring ? 'Restoring…' : 'Restore'}</button>
      </nx-dialog>`;
  }

  renderList() {
    if (this._rows === undefined) {
      return html`<p class="loading" role=${this._loadError ? 'alert' : nothing}>
        ${this._loadError ? 'Could not load version history. Use Refresh to try again.' : 'Loading…'}</p>`;
    }
    const items = timelineItems(this._rows, this._filter === 'me' ? this.email : '');
    return html`
      <ul class="versionlist">
        ${this._newVersion ? this.renderNewRow() : nothing}
        ${this.renderCurrentRow()}
        ${items.map((item) => (item.version ? this.renderVersion(item.version) : this.renderAudits(item)))}
      </ul>`;
  }

  render() {
    if (!this.source) return nothing;
    const seg = (value, text) => html`
      <button type="button" class="seg-btn${this._filter === value ? ' is-selected' : ''}"
        aria-pressed=${this._filter === value ? 'true' : 'false'}
        @click=${() => { this._filter = value; }}>${text}</button>`;
    return html`
      <div class="versions" aria-busy=${this._refreshing ? 'true' : 'false'}>
        <div class="toolbar">
          <div class="segment" role="group" aria-label="Filter versions">
            ${seg('all', 'All')}${seg('me', 'Only me')}
          </div>
          <button type="button" class="nx-action-btn-icon nx-btn-sm" aria-label="Create version"
            title="Create version" ?disabled=${!!this._newVersion} @click=${this.handleNew}>${icon('addcircle')}</button>
        </div>
        ${this.renderList()}
      </div>
      ${this._restoreRow ? this.renderRestoreDialog() : nothing}`;
  }
}

if (!customElements.get('sc-versions')) customElements.define('sc-versions', ScVersions);
