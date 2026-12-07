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
// The searchable add menu: a slotted trigger, or `open(anchor)`, opens a popover listing the
// palette's elements and components that fit `parentId`. Picking one fires `pick` with
// `{ type, id }`.

import { LitElement, html, nothing } from 'da-lit';
import { getNx2 } from './nx.js';
import { icon } from './icons.js';
import { paletteSections } from './palette.js';
import { fitPopover } from './menu-fit.js';
import { loadStyle } from './styles.js';

const nx2 = getNx2();
const [styles] = await Promise.all([
  loadStyle(import.meta.url),
  import(`${nx2}/blocks/shared/popover/popover.js`),
  import(`${nx2}/blocks/shared/search/search.js`),
]);

const keyOf = (item) => `${item.type}:${item.id}`;

class SeAddPicker extends LitElement {
  static properties = {
    model: { attribute: false },
    parentId: { attribute: false },
    placement: { type: String },
    _open: { state: true },
    _query: { state: true },
    _active: { state: true },
  };

  constructor() {
    super();
    this.placement = 'below';
    this._open = false;
    this._query = '';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles];
  }

  get _popover() { return this.shadowRoot.querySelector('nx-popover'); }

  get _search() { return this.shadowRoot.querySelector('nx-search'); }

  _onSlotChange(e) {
    const [trigger] = e.target.assignedElements();
    if (!trigger || trigger === this._trigger) return;
    this._trigger = trigger;
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.addEventListener('click', () => (this._open ? this._popover.close() : this.open(trigger)));
  }

  /**
   * Opens under `anchor`; closing without a pick returns focus to `returnFocus`. The slotted
   * trigger also shows the open state.
   */
  async open(anchor, returnFocus = anchor) {
    this._returnFocus = returnFocus;
    this._query = '';
    this._open = true;
    await this.updateComplete;
    this._popover.show({ anchor, placement: this.placement });
    fitPopover(this._popover);
    this._trigger?.toggleAttribute('data-active', true);
    this._trigger?.setAttribute('aria-expanded', 'true');
    // nx-popover stays hidden (so unfocusable) until it is placed, a frame after it updates.
    await this._popover.updateComplete;
    await new Promise((resolve) => { requestAnimationFrame(resolve); });
    if (this._open) this._search.focus();
  }

  _onClose() {
    const hadFocus = this.shadowRoot.activeElement;
    this._open = false;
    this._trigger?.toggleAttribute('data-active', false);
    this._trigger?.setAttribute('aria-expanded', 'false');
    if (hadFocus) this._returnFocus?.focus({ preventScroll: true });
  }

  _pick(item) {
    this._popover.close();
    this.dispatchEvent(new CustomEvent('pick', { detail: { type: item.type, id: item.id } }));
  }

  _focusItem(key) {
    this._active = key;
    this.shadowRoot.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
  }

  /** Arrows move between the search and the items; typing on an item goes back to the search. */
  _onKeydown(e, items, activeKey) {
    const index = items.findIndex((item) => keyOf(item) === activeKey);
    const onItem = e.composedPath()[0]?.classList?.contains('item');
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      this._focusItem(keyOf(items[onItem ? (index + 1) % items.length : 0]));
    } else if (e.key === 'ArrowUp' && onItem) {
      e.preventDefault();
      if (index > 0) this._focusItem(keyOf(items[index - 1]));
      else this._search.focus();
    } else if (onItem && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      this._search.focus();
    }
  }

  _renderItem(item, activeKey) {
    const key = keyOf(item);
    return html`
      <li>
        <button type="button" class="item ${key === activeKey ? 'is-active' : ''}" data-key=${key}
          @click=${() => this._pick(item)} @mouseenter=${() => { this._active = key; }}
          @focus=${() => { this._active = key; }}>
          <span class="item-icon ${item.type === 'component' ? 'is-ref' : ''}">${icon(item.icon)}</span>
          <span class="item-label">${item.label}</span>
        </button>
      </li>
    `;
  }

  _renderBody() {
    const sections = paletteSections(this.model, { parentId: this.parentId, query: this._query });
    const items = sections.flatMap((section) => section.items);
    // The hovered or focused item, else the first match: what Enter in the search picks.
    const active = items.find((item) => keyOf(item) === this._active) ?? items[0];
    const activeKey = active && keyOf(active);
    return html`
      <div class="picker" role="dialog" aria-label="Add an element"
        @keydown=${(e) => this._onKeydown(e, items, activeKey)}>
        <nx-search variant="field" size="m" placeholder="Search elements" label="Search elements" .value=${this._query}
          @input=${(e) => { this._query = e.target.value ?? ''; }}
          @search-submit=${() => active && this._pick(active)}></nx-search>
        <div class="list">
          ${sections.map((section) => html`
            <section aria-labelledby="as-${section.id}">
              <h3 class="section-label" id="as-${section.id}">${section.label}</h3>
              <ul>${section.items.map((item) => this._renderItem(item, activeKey))}</ul>
            </section>
          `)}
          ${items.length ? nothing : html`<p class="empty">No elements match "${this._query}".</p>`}
        </div>
      </div>
    `;
  }

  render() {
    return html`
      <slot name="trigger" @slotchange=${this._onSlotChange}></slot>
      <nx-popover @close=${this._onClose} @click=${(e) => e.stopPropagation()}>
        ${this._open ? this._renderBody() : nothing}
      </nx-popover>
    `;
  }
}

if (!customElements.get('se-add-picker')) customElements.define('se-add-picker', SeAddPicker);
