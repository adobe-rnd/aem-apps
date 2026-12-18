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
 * The rail before anything is selected, as in Universal Editor: a picture, a heading and a
 * line saying what to do. The host decides when it shows (page mode's Properties view).
 *
 * <sc-empty-state>: `heading`; the default slot is the line under it.
 */
import { LitElement, html } from 'da-lit';
import { loadStyle } from '../shared/styles.js';

const style = await loadStyle(import.meta.url);

class ScEmptyState extends LitElement {
  static properties = {
    heading: { type: String },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  render() {
    return html`
      <svg viewBox="0 0 64 64" aria-hidden="true"><path d="M33 19 9 31l12 4 4 12z"/><path d="M41 9v12M35 15h12"/></svg>
      <p class="heading">${this.heading}</p>
      <p><slot></slot></p>`;
  }
}

if (!customElements.get('sc-empty-state')) customElements.define('sc-empty-state', ScEmptyState);
