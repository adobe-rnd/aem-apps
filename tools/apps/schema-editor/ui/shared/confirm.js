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
} from './styles.js';
import { getNx2 } from './nx.js';
import '../fields/input.js';

await import(`${getNx2()}/blocks/shared/dialog/dialog.js`);

const style = await loadStyle(import.meta.url);

/** Confirmation on nx2 `nx-dialog`; create it through `confirmDialog()`. */
class SeConfirm extends LitElement {
  static properties = {
    heading: { type: String },
    message: { attribute: false },
    details: { attribute: false },
    confirmLabel: { type: String },
    cancelLabel: { type: String },
    destructive: { type: Boolean },
    requireText: { type: String },
    _typed: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, shared, form, style];
  }

  get _canConfirm() {
    return !this.requireText || this._typed === this.requireText;
  }

  resolve(value) {
    if (this._resolved) return;
    this._resolved = true;
    this.onResolve?.(value);
    this.shadowRoot.querySelector('nx-dialog')?.close();
    this.remove();
  }

  _submit(event) {
    event.preventDefault();
    if (this._canConfirm) this.resolve(true);
  }

  render() {
    return html`
      <nx-dialog .title=${this.heading ?? ''} @close=${() => this.resolve(false)}>
        <form id="confirm" @submit=${this._submit}>
          ${this.message ? html`<p class="message">${this.message}</p>` : nothing}
          ${this.details?.length ? html`
            <ul class="details">${this.details.map((item) => html`<li>${item}</li>`)}</ul>
          ` : nothing}
          ${this.requireText ? html`
            <se-input autofocus
              label=${`Type "${this.requireText}" to confirm`}
              @input=${(e) => { this._typed = e.target.value; }}></se-input>
          ` : nothing}
        </form>
        <button type="button" slot="actions" class="nx-form-btn-secondary"
          @click=${() => { this.resolve(false); this.onCancel?.(); }}
          >${this.cancelLabel ?? 'Cancel'}</button>
        <button type="submit" form="confirm" slot="actions" ?autofocus=${!this.requireText}
          class="nx-form-btn-primary ${this.destructive ? 'is-destructive' : ''}"
          ?disabled=${!this._canConfirm}
          @click=${this._submit}>${this.confirmLabel ?? 'OK'}</button>
      </nx-dialog>
    `;
  }
}

if (!customElements.get('se-confirm')) customElements.define('se-confirm', SeConfirm);

/**
 * Resolves whether the user confirmed; with `requireText`, they must type it first. `details`
 * lists what the confirmation is about under the message. `onCancel` runs when the cancel
 * button (`cancelLabel`) is chosen, not when the dialog is just closed.
 */
export function confirmDialog({
  title, message, details, confirmLabel, cancelLabel, onCancel, destructive = false, requireText,
}) {
  return new Promise((resolve) => {
    const el = document.createElement('se-confirm');
    Object.assign(el, {
      heading: title,
      message,
      details,
      confirmLabel,
      cancelLabel,
      onCancel,
      destructive,
      requireText,
      onResolve: resolve,
    });
    document.body.append(el);
  });
}
