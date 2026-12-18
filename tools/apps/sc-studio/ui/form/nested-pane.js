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
 * The rail's pane for a referenced record opened from a picker: the trail back to the page
 * (← Page › Adventure section › Alpine), the note that the record is shared, and the record's
 * own form, which the caller slots in.
 *
 * <sc-nested-pane>: `trail` ([{ name }], the open records, the last one live). Fires `crumb-select`
 * with `detail.level`: -1 for the page, else the index in `trail`. Slots: `head` (the toolbar)
 * and the default one (the form), light DOM so the form keeps Studio's field styles.
 */
import { LitElement, html } from 'da-lit';
import { loadStyle } from '../shared/styles.js';

const style = await loadStyle(import.meta.url);

class ScNestedPane extends LitElement {
  static properties = {
    trail: { attribute: false },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  select(level) {
    this.dispatchEvent(new CustomEvent('crumb-select', { detail: { level } }));
  }

  renderLevel(level, index, trail) {
    const sep = html`<span class="crumb-sep" aria-hidden="true">›</span>`;
    if (index === trail.length - 1) return html`${sep}<span class="crumb crumb-here">${level.name}</span>`;
    return html`${sep}<button type="button" class="crumb" @click=${() => this.select(index)}>${level.name}</button>`;
  }

  render() {
    const trail = this.trail ?? [];
    return html`
      <nav class="crumbs" aria-label="Open records">
        <button type="button" class="crumb crumb-back" title="Back to the page" @click=${() => this.select(-1)}>← Page</button>
        ${trail.map((level, i) => this.renderLevel(level, i, trail))}
      </nav>
      <slot name="head"></slot>
      <p class="shared-note">Shared record: other pages can use it too. Edits save to this record; once published, every page that uses it shows them.</p>
      <slot></slot>`;
  }
}

if (!customElements.get('sc-nested-pane')) customElements.define('sc-nested-pane', ScNestedPane);
