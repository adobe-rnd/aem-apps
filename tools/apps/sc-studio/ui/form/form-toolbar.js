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
 * The form's toolbar, as Experience Workspace's page editor: the view switch, where the record
 * stands, then "···" (the record's secondary action) and Send. Record mode shows all of it. Page
 * mode (`compact`) keeps the status line only: it sends from its own toolbar.
 *
 * <sc-form-toolbar>: `editHref` (the record's model in the schema editor, the menu's one action;
 * empty hides the menu) and `compact`. Light DOM, so the code that writes the status or reads
 * Send keeps its elements: slot `view` (the Editor | JSON switch), `status`, the default slot
 * (more actions, before "···") and `send`.
 */
import { LitElement, html, nothing } from 'da-lit';
import { loadStyle, menu } from '../shared/styles.js';
import icon from '../shared/icons.js';

const style = await loadStyle(import.meta.url);

class ScFormToolbar extends LitElement {
  static properties = {
    editHref: { type: String },
    compact: { type: Boolean, reflect: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [menu, style];
  }

  closeMenu(e) {
    e.target.closest('[popover]')?.hidePopover();
  }

  renderMenu() {
    if (this.compact || !this.editHref) return nothing;
    return html`
      <button type="button" class="more" popovertarget="menu" title="More"
        aria-label="More actions for this record">${icon('more')}</button>
      <div class="menu" id="menu" popover @click=${this.closeMenu}>
        <a href=${this.editHref} target="_blank" rel="noopener"
          title="Edit this record's model in the schema editor, in a new tab">Edit model</a>
      </div>`;
  }

  render() {
    return html`
      <slot name="view"></slot>
      <slot name="status"></slot>
      <slot></slot>
      ${this.renderMenu()}
      ${this.compact ? nothing : html`<slot name="send"></slot>`}`;
  }
}

if (!customElements.get('sc-form-toolbar')) customElements.define('sc-form-toolbar', ScFormToolbar);
