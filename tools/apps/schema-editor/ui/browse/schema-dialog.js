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
import { LitElement, html, nothing } from 'da-lit';
import {
  buttons, shared, form, loadStyle,
} from '../shared/styles.js';
import { deriveSchemaName, normalizeSchemaName, validateSchemaName } from '../../core/model/keys.js';
import { importNotice, parseImport } from '../../core/catalog.js';
import { icon } from '../shared/icons.js';
import '../fields/input.js';
import '../fields/textarea.js';
import '../shared/upgrade-outline.js';
import { getNx2 } from '../shared/nx.js';

await import(`${getNx2()}/blocks/shared/dialog/dialog.js`);

const style = await loadStyle(import.meta.url);

const JSON_PLACEHOLDER = `{
  "type": "object",
  "properties": {
    "title": { "type": "string" }
  }
}`;

/** Asks for a new schema's title / name (and JSON for imports); open it via `schemaDialog()`. */
class SeDialog extends LitElement {
  static properties = {
    heading: { type: String },
    confirmLabel: { type: String },
    busyLabel: { type: String },
    withTitle: { type: Boolean },
    withJson: { type: Boolean },
    document: { type: Boolean },
    existingNames: { attribute: false },
    initialName: { type: String },
    _title: { state: true },
    _name: { state: true },
    _json: { state: true },
    _nameEdited: { state: true },
    _nameTouched: { state: true },
    _jsonTouched: { state: true },
    _submitted: { state: true },
    _busy: { state: true },
    _error: { state: true },
    _takenNames: { state: true },
    _reviewing: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, form, shared, style];
    this._title = '';
    this._name = this.initialName ?? '';
    this._takenNames = [];
  }

  /** The listed names, and any the site turned down on submit (stored but not listed yet). */
  get _knownNames() {
    return [...(this.existingNames ?? []), ...this._takenNames];
  }

  _nameFor(title) {
    return title.trim() ? deriveSchemaName(title, this._knownNames) : '';
  }

  get _nameError() {
    return validateSchemaName(this._name ?? '', this._knownNames);
  }

  get _jsonResult() {
    if (!this.withJson) return {};
    if (!this._json?.trim()) return { error: 'Paste the JSON Schema to start from.' };
    return parseImport(this._json, { document: this.document });
  }

  /** What the author is told about the pasted schema once it parses, computed once per text. */
  get _notice() {
    const key = `${this.document}:${this._json}`;
    if (this._noticeKey !== key) {
      const { json } = this._jsonResult;
      this._noticeKey = key;
      this._noticeValue = json ? importNotice(json, { document: this.document }) : null;
    }
    return this._noticeValue;
  }

  /** An upgrade's before → after outline gets its own step, so it isn't below the fold. */
  get _needsReview() {
    return this.withJson && !!this._notice?.outline;
  }

  updated(changed) {
    if (changed.get('_reviewing') !== undefined) {
      this.shadowRoot.querySelector('button[type="submit"]')?.focus();
    }
  }

  get _valid() {
    return !this._nameError && !this._jsonResult.error;
  }

  _setTitle(title) {
    this._title = title;
    if (!this._nameEdited) this._name = this._nameFor(title);
  }

  _onJson(text) {
    this._json = text;
    const { json } = parseImport(text, { document: this.document });
    if (json?.title && !this._title) this._setTitle(String(json.title));
  }

  _close() {
    if (this._closed) return;
    this._closed = true;
    this.shadowRoot.querySelector('nx-dialog')?.close();
    this.remove();
  }

  async _submit(event) {
    event.preventDefault();
    if (this._busy) return;
    this._submitted = true;
    const { json } = this._jsonResult;
    if (!this._valid) return;
    if (this._needsReview && !this._reviewing) {
      this._reviewing = true;
      return;
    }

    this._busy = true;
    this._error = '';
    const { _name: name } = this;
    const result = await this.onSubmit({ title: this._title?.trim(), name, json });
    this._busy = false;
    if (result?.ok) this._close();
    else if (result?.nameTaken) {
      this._takenNames = [...this._takenNames, name];
      this._reviewing = false;
    } else this._error = result?.error ?? 'Something went wrong.';
  }

  /**
   * The inputs live in the fields' shadow roots, so they have no form owner and Enter doesn't
   * submit implicitly: submit when valid, otherwise say what's missing (Create is disabled).
   */
  _onKeydown(event) {
    if (event.key !== 'Enter' || event.isComposing || event.target.localName !== 'se-input') return;
    event.preventDefault();
    if (this._valid) event.currentTarget.requestSubmit();
    else this._submitted = true;
  }

  _renderNotice({
    variant, title, message, outline,
  }) {
    return html`
      <div class="notice is-${variant}" role="status">
        ${icon(variant === 'warning' ? 'alert' : 'info')}
        <div class="notice-body">
          <p class="notice-title">${title}</p>
          <p>${message}</p>
        </div>
      </div>
      ${outline ? html`<se-upgrade-outline .outline=${outline}></se-upgrade-outline>` : nothing}
    `;
  }

  _renderFields(showNameError, jsonError) {
    return html`
      ${this.withJson ? html`
        <se-textarea class="json" label="JSON Schema" required code
          description="Paste a valid JSON Schema definition. Sample content data is not supported."
          placeholder=${JSON_PLACEHOLDER}
          .value=${this._json ?? ''} .error=${jsonError || ''}
          @input=${(e) => this._onJson(e.target.value)}
          @focusout=${() => { if (this._json !== undefined) this._jsonTouched = true; }}>
        </se-textarea>
      ` : nothing}
      ${this.withTitle ? html`
        <se-input label="Title" ?autofocus=${!this.withJson}
          description="Shown to authors in the form editor."
          .value=${this._title ?? ''}
          @input=${(e) => this._setTitle(e.target.value)}></se-input>
      ` : nothing}
      <se-input label="Name" required ?autofocus=${!this.withTitle}
        description="Unique ID used by content documents to reference this schema. It cannot be changed after creation."
        .normalize=${normalizeSchemaName}
        .value=${this._name ?? ''} .error=${showNameError ? this._nameError ?? '' : ''}
        @input=${(e) => { this._name = e.target.value; this._nameEdited = true; }}
        @focusout=${() => { if (this._nameEdited) this._nameTouched = true; }}></se-input>
      ${this.withJson && this._notice && !this._needsReview ? this._renderNotice(this._notice) : nothing}
    `;
  }

  render() {
    // A taken name is reported while typing; format errors wait for blur so typing isn't nagged.
    const nameTaken = !!this._name && this._knownNames.includes(this._name);
    const showNameError = this._submitted || this._nameTouched || nameTaken;
    const jsonError = this._submitted || this._jsonTouched ? this._jsonResult.error : '';
    const reviewing = this._reviewing && this._needsReview;
    let label = this._needsReview && !reviewing ? 'Next' : this.confirmLabel;
    if (this._busy) label = this.busyLabel;
    return html`
      <nx-dialog class=${this.withJson ? 'is-wide' : nothing} .title=${this.heading}
        ?busy=${this._busy} @close=${this._close}>
        <form id="schema-form" @submit=${this._submit} @keydown=${this._onKeydown} novalidate>
          ${reviewing ? this._renderNotice(this._notice) : this._renderFields(showNameError, jsonError)}
          ${this._error ? html`<p class="error-text" role="alert">${this._error}</p>` : nothing}
        </form>
        ${reviewing ? html`
          <button type="button" slot="actions" class="nx-form-btn-secondary"
            ?disabled=${this._busy} @click=${() => { this._reviewing = false; this._error = ''; }}>Back</button>
        ` : html`
          <button type="button" slot="actions" class="nx-form-btn-secondary"
            ?disabled=${this._busy} @click=${this._close}>Cancel</button>
        `}
        <button type="submit" slot="actions" form="schema-form" class="nx-form-btn-primary"
          ?disabled=${this._busy || !this._valid}>
          ${label}
        </button>
      </nx-dialog>
    `;
  }
}

if (!customElements.get('se-dialog')) customElements.define('se-dialog', SeDialog);

/**
 * `onSubmit({ title?, name, json? })` performs the operation and resolves `{ ok, error? }`; on
 * failure the dialog stays open showing the error.
 */
export function schemaDialog({
  title,
  confirmLabel,
  busyLabel,
  existingNames,
  onSubmit,
  withTitle = true,
  withJson = false,
  document: documentLayout = false,
  initialName,
}) {
  const el = document.createElement('se-dialog');
  Object.assign(el, {
    heading: title,
    confirmLabel,
    busyLabel,
    existingNames,
    onSubmit,
    withTitle,
    withJson,
    document: documentLayout,
    initialName,
  });
  document.body.append(el);
}
