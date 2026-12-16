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
 * <sc-tool-panel>: the panel on the right of Studio's frame, as Experience Workspace's tool
 * panel (da-live blocks/shared/tool-panel, `da-tool-panel`): its views as tabs in its header,
 * and Close. EW's moves each view into its own shadow root; here the views stay children of
 * the element, in the page, where Studio's code and styles reach them: only the active one is
 * slotted in. EW's pinning, tab reordering and Panels picker aren't here: Studio's views are
 * few and always shown.
 *
 * Children: one element per view, with `data-view` (its id) and `aria-label` (its tab).
 * `setTab(id, { off, badge, alert })` takes a view's tab away or gives it back, and puts a badge
 * on it showing `badge` (EW's menu badge, da-nx nx2 shared/menu `.menu-item-badge`, an option of
 * nx-menu's items rather than an element of its own), with `alert` as what it says to a screen
 * reader. `active`: the id of the view shown. Fires
 * `view` ({ id }) when a tab is picked, and `close`.
 */
import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../shared/styles.js';
import icon from '../shared/icons.js';

const style = await loadStyle(import.meta.url);

class ScToolPanel extends LitElement {
  static properties = {
    active: { type: String, reflect: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  /** The views with a tab, in order: the children that name one and aren't off. */
  get views() {
    return [...this.children].filter((el) => el.dataset.view && !el.hasAttribute('data-off'));
  }

  willUpdate() {
    // only the active view is slotted in; the others stay in the page, unshown
    const { views } = this;
    [...this.children].forEach((el) => {
      el.slot = views.includes(el) && el.dataset.view === this.active ? 'active' : '';
    });
  }

  /** A view's tab: `off` takes it away (or gives it back); `badge` and `alert` set or clear it. */
  setTab(id, { off, badge, alert }) {
    const el = [...this.children].find((c) => c.dataset.view === id);
    if (!el) return;
    if (off !== undefined) el.toggleAttribute('data-off', off);
    Object.entries({ badge, alert }).forEach(([key, value]) => {
      if (value) el.dataset[key] = value;
      else if (value !== undefined) delete el.dataset[key];
    });
    this.requestUpdate();
  }

  pick(id) {
    if (id === this.active) return;
    this.active = id;
    this.dispatchEvent(new CustomEvent('view', { detail: { id } }));
  }

  render() {
    return html`
      <div class="tool-panel-header">
        <nav class="tool-panel-tabs" aria-label="Panels">
          ${this.views.map((el) => {
    const on = el.dataset.view === this.active;
    const { badge, alert } = el.dataset;
    const label = el.getAttribute('aria-label');
    return html`<div class="tool-panel-tab-item" data-active=${on}>
              <button type="button" class="tool-panel-tab" aria-pressed=${on}
                aria-label=${badge && alert ? `${label}, ${alert}` : nothing}
                @click=${() => this.pick(el.dataset.view)}>${label}${badge
  ? html`<span class="tool-panel-badge" aria-hidden="true">${badge}</span>` : nothing}</button>
            </div>`;
  })}
        </nav>
        <button type="button" class="tool-panel-close" aria-label="Close panel" title="Close panel"
          @click=${() => this.dispatchEvent(new CustomEvent('close'))}>${icon('splitright')}</button>
      </div>
      <div class="tool-panel-content"><slot name="active"></slot></div>`;
  }
}

if (!customElements.get('sc-tool-panel')) customElements.define('sc-tool-panel', ScToolPanel);
