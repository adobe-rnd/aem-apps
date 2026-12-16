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
import { form, loadStyle } from '../shared/styles.js';
import { icon } from '../shared/icons.js';

export const fieldStyles = await loadStyle(import.meta.url);

// The id of a field's message, unique within its shadow root.
const MESSAGE_ID = 'message';

/**
 * A field's help text or, in its place, its error (Spectrum) or else its warning, so an issue
 * shows at the input it is about.
 */
export function fieldMessages({ error, warning, description }) {
  if (error) return html`<p class="form-field-error" id=${MESSAGE_ID}>${error}</p>`;
  if (warning) return html`<p class="form-field-warning" id=${MESSAGE_ID}>${warning}</p>`;
  return description
    ? html`<p class="form-field-description" id=${MESSAGE_ID}>${description}</p>`
    : nothing;
}

/** The control's `aria-describedby`: the message `fieldMessages` renders, if any. */
export const describedBy = ({ error, warning, description }) => (
  error || warning || description ? MESSAGE_ID : nothing);

/** The field's state class: an error wins over a warning; both show the alert icon. */
export const stateClass = ({ error, warning }) => {
  if (error) return ' has-error';
  return warning ? ' has-warning' : '';
};

/** The control's `aria-invalid`. */
export const invalid = ({ error }) => (error ? 'true' : nothing);

/**
 * Base of the labelled fields, on nx2's form styles (`.nx-form-field`, `.nx-input`). A field may
 * set `static stylesheets` (adopted after the shared ones) and renders its control through
 * `renderField`, with `id="control"` so the label names it and
 * `aria-describedby=${describedBy(this)} aria-invalid=${invalid(this)}` for its message.
 */
export class SeField extends LitElement {
  static stylesheets = [];

  static properties = {
    value: { type: String },
    label: { type: String },
    description: { type: String },
    error: { type: String },
    warning: { type: String },
    required: { type: Boolean },
    disabled: { type: Boolean, reflect: true },
    /** Optional `(text) => text` applied as the user types, keeping the caret in place. */
    normalize: { attribute: false },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [form, fieldStyles, ...this.constructor.stylesheets];
  }

  focus() {
    this.shadowRoot.querySelector('#control')?.focus();
  }

  /** Focuses the control with its text selected, so typing replaces it. */
  async focusAndSelect() {
    await this.updateComplete;
    this.focus();
    this.shadowRoot.querySelector('#control')?.select?.();
  }

  /** Copies the control's value and re-dispatches its event; `change` isn't composed. */
  relay(event) {
    const control = event.target;
    if (this.normalize && !event.isComposing) {
      const { value, selectionEnd } = control;
      const next = this.normalize(value);
      if (next !== value) {
        const caret = this.normalize(value.slice(0, selectionEnd ?? value.length)).length;
        control.value = next;
        control.setSelectionRange(caret, caret);
      }
    }
    this.value = control.value;
    // A composed event (`input`) already reaches the host's listeners; re-sending doubles it.
    if (!event.composed) this.dispatchEvent(new event.constructor(event.type, event));
  }

  renderAlert() {
    return this.error || this.warning ? icon('alert', 'form-field-icon') : nothing;
  }

  renderField(control) {
    const required = this.required ? html`<span class="form-required">*</span>` : nothing;
    return html`
      <div class="nx-form-field form-field${stateClass(this)}">
        ${this.label ? html`<label for="control">${this.label}${required}</label>` : nothing}
        ${control}
        ${fieldMessages(this)}
      </div>
    `;
  }
}
