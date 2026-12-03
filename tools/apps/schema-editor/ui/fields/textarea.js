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
import { html, nothing } from 'da-lit';
import { loadStyle } from '../shared/styles.js';
import { SeField, describedBy, invalid } from './field.js';
import { highlightJson, highlightStyles } from '../shared/json-highlight.js';

const style = await loadStyle(import.meta.url);

class SeTextarea extends SeField {
  static properties = {
    placeholder: { type: String },
    /** JSON input: monospace, unwrapped and syntax-highlighted like the Preview. */
    code: { type: Boolean },
  };

  static stylesheets = [highlightStyles, style];

  updated() {
    if (this.code) this.syncScroll();
  }

  // The highlighted copy behind the (transparent) text follows the textarea's scroll.
  syncScroll() {
    const control = this.shadowRoot.querySelector('#control');
    const layer = this.shadowRoot.querySelector('.code-layer');
    if (!control || !layer) return;
    layer.scrollTop = control.scrollTop;
    layer.scrollLeft = control.scrollLeft;
  }

  render() {
    const value = this.value ?? '';
    return this.renderField(html`
      <div class="form-control-wrap${this.code ? ' is-code' : ''}">
        ${this.code ? html`<pre class="code-layer" aria-hidden="true"><code>${highlightJson(value)}\n</code></pre>` : nothing}
        <textarea
          id="control"
          class="nx-input form-control"
          .value=${value}
          placeholder=${this.placeholder ?? nothing}
          wrap=${this.code ? 'off' : nothing}
          spellcheck=${this.code ? 'false' : nothing}
          ?disabled=${this.disabled}
          aria-describedby=${describedBy(this)}
          aria-invalid=${invalid(this)}
          @input=${this.relay}
          @change=${this.relay}
          @scroll=${this.code ? this.syncScroll : nothing}
        ></textarea>
        ${this.renderAlert()}
      </div>
    `);
  }
}

if (!customElements.get('se-textarea')) customElements.define('se-textarea', SeTextarea);
