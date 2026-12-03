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

const style = await loadStyle(import.meta.url);

class SeInput extends SeField {
  static properties = {
    type: { type: String },
    placeholder: { type: String },
  };

  static stylesheets = [style];

  render() {
    return this.renderField(html`
      <div class="form-control-wrap">
        <input
          id="control"
          class="nx-input form-control"
          type=${this.type || 'text'}
          .value=${this.value ?? ''}
          placeholder=${this.placeholder ?? nothing}
          ?disabled=${this.disabled}
          aria-describedby=${describedBy(this)}
          aria-invalid=${invalid(this)}
          @input=${this.relay}
          @change=${this.relay}
        />
        ${this.renderAlert()}
      </div>
    `);
  }
}

if (!customElements.get('se-input')) customElements.define('se-input', SeInput);
