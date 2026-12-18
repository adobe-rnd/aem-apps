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
 * Page mode's record header in the tool panel's Properties view: the record's name with a way
 * to the whole record, then the selected field, and a "···" menu for the record's own actions.
 *
 * <sc-record-head>: `label` (the record's name; empty hides the header) with `labelTitle` (its
 * path), `openHref` (Open in SC Editor; empty hides it), `field` ({ icon, name } of the
 * selection; null hides the row) and `editHref` (the record's model in the schema editor, the
 * menu's one action; empty hides the menu).
 */
import { LitElement, html, nothing } from 'da-lit';
import { loadStyle, menu } from '../shared/styles.js';
import icon from '../shared/icons.js';

const style = await loadStyle(import.meta.url);

class ScRecordHead extends LitElement {
  static properties = {
    label: { type: String },
    labelTitle: { type: String },
    openHref: { type: String },
    field: { attribute: false },
    editHref: { type: String },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [menu, style];
  }

  closeMenu(e) {
    e.target.closest('[popover]')?.hidePopover();
  }

  renderBar() {
    return html`
      <div class="record-bar">
        <p class="record-label" title=${this.labelTitle || nothing}>${this.label}</p>
        <a class="open-record" href=${this.openHref || nothing} target="_top" ?hidden=${!this.openHref}
          title="This record in SC Editor: every field, its channels and JSON (Open in visual editor brings you back)">Open in SC Editor<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5M19 5l-8 8M17 14v5H5V7h5"/></svg></a>
      </div>`;
  }

  renderField() {
    return html`
      <div class="record-field">
        <span class="field-icon" aria-hidden="true">${this.field.icon}</span><span>${this.field.name}</span>
        <button type="button" class="more" popovertarget="menu" title="More" aria-label="More for this record"
          ?hidden=${!this.editHref}>${icon('more')}</button>
        <div class="menu" id="menu" popover @click=${this.closeMenu}>
          <a href=${this.editHref || nothing} target="_blank" rel="noopener"
            title="Edit this record's model in the schema editor, in a new tab">Edit model</a>
        </div>
      </div>`;
  }

  render() {
    if (!this.label) return nothing;
    return html`${this.renderBar()}${this.field ? this.renderField() : nothing}`;
  }
}

if (!customElements.get('sc-record-head')) customElements.define('sc-record-head', ScRecordHead);
