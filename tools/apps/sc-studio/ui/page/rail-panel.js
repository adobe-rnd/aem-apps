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
 * One of page mode's tool panel views (Files, Outline, Page, Versions): a column that scrolls,
 * with an optional bar over it as Experience Workspace's Browse and Versions have, a refresh
 * button and a label.
 *
 * <sc-rail-panel>: `bar` (draws the bar), `label` (its text), `refreshable` (shows the refresh
 * button) and `refreshLabel` (what the button is for, said to a screen reader). Fires `refresh`.
 * The view is its content.
 */
import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../shared/styles.js';
import icon from '../shared/icons.js';

const style = await loadStyle(import.meta.url);

class ScRailPanel extends LitElement {
  static properties = {
    bar: { type: Boolean },
    label: { type: String },
    refreshable: { type: Boolean },
    refreshLabel: { type: String, attribute: 'refresh-label' },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  renderBar() {
    return html`
      <div class="bar">
        <button type="button" class="refresh" title="Refresh" aria-label=${this.refreshLabel || 'Refresh'}
          ?hidden=${!this.refreshable} @click=${() => this.dispatchEvent(new CustomEvent('refresh'))}>${icon('refresh')}</button>
        <span class="label">${this.label}</span>
      </div>`;
  }

  render() {
    return html`${this.bar ? this.renderBar() : nothing}<slot></slot>`;
  }
}

if (!customElements.get('sc-rail-panel')) customElements.define('sc-rail-panel', ScRailPanel);
