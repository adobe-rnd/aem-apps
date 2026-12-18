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
 * A record's Send, drawn as Experience Workspace's (nx2 blocks/ew-actions): the accent Send
 * button, with a dot while previewed changes aren't published, opens a popover of two
 * destinations, Preview and Preview & Publish, each with when it last went there; the chosen
 * one shows its URL to open or copy, and Update or Publish sends it. A failure opens a dialog.
 *
 * The host gives it `source`: the record's AEM status, and the send itself, which saves the
 * record first and, to publish, keeps a version (core/session/store.js).
 *
 * Page mode sends every record on the page, which EW's Send doesn't: with `source.items`, the
 * cards say how many records still need each destination, and an Items row opens the list
 * (Modified or All, each record's state, checkboxes as EW's browse list has them). The records
 * that changed since the chosen destination are selected when it opens.
 */
import { LitElement, html, nothing } from 'da-lit';
import getNx2 from '../shared/nx.js';
import { buttons, form, loadStyle } from '../shared/styles.js';
import icon from '../shared/icons.js';
import {
  deployCard, hasUnpublished, itemState, itemsSummary, relativeTime,
} from '../../core/session/deploy.js';

const nx2 = getNx2();
await Promise.all([
  import(`${nx2}/blocks/shared/popover/popover.js`),
  import(`${nx2}/blocks/shared/dialog/dialog.js`),
  import(`${nx2}/blocks/shared/segmented-btn/segmented.js`),
]);
const style = await loadStyle(import.meta.url);

const COPIED_MS = 1500;
const TITLES = { preview: 'Preview', live: 'Preview & Publish' };
const STATES = {
  preview: { never: 'Not previewed', changed: 'Modified', done: 'Previewed' },
  live: { never: 'Not published', changed: 'Modified', done: 'Published' },
};
const FILTERS = (modified, all) => [
  { value: 'modified', label: `Modified (${modified})` },
  { value: 'all', label: `All (${all})` },
];
const asStatus = (item) => ({
  preview: item.preview ? { status: 200, lastModified: item.preview } : undefined,
  live: item.live ? { status: 200, lastModified: item.live } : undefined,
});

/**
 * @typedef {object} SendSource
 * @property {() => Promise<object | null>} status AEM's status of the record ({ preview, live })
 * @property {(target: 'preview' | 'live', paths?: string[]) => Promise<{ ok: boolean,
 *   error?: string }>} send the record, or in page mode the chosen records
 * @property {() => Promise<SendItem[]>} [items] page mode: the records on the page
 */
/**
 * @typedef {object} SendItem
 * @property {string} path
 * @property {string} label
 * @property {number} edited when Experience Workspace last saved it (ms)
 * @property {string} [preview] AEM's preview time
 * @property {string} [live] AEM's live time
 */

class ScSend extends LitElement {
  static properties = {
    source: { attribute: false },
    disabled: { type: Boolean, reflect: true },
    _status: { state: true },
    _loading: { state: true },
    _target: { state: true },
    _busy: { state: true },
    _copied: { state: true },
    _error: { state: true },
    _items: { state: true },
    _chosen: { state: true },
    _view: { state: true },
    _filter: { state: true },
  };

  constructor() {
    super();
    this._target = 'preview';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, form, style];
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    clearTimeout(this._copyTimer);
  }

  willUpdate(changed) {
    if (changed.has('source') && this.source && !this.source.items) this.loadStatus();
  }

  get popover() {
    return this.shadowRoot.querySelector('nx-popover');
  }

  /** Reads AEM's status again (page mode: every record's): on open and after a send. */
  async loadStatus() {
    this._loading = true;
    try {
      if (this.source.items) {
        this._items = await this.source.items();
        this.chooseChanged();
      } else {
        this._status = await this.source.status();
      }
    } catch {
      this._status = undefined;
      this._items = [];
    } finally {
      this._loading = false;
    }
  }

  /** Page mode: the records that still need the chosen destination. */
  chooseChanged() {
    this._chosen = new Set((this._items ?? [])
      .filter((item) => itemState(item, this._target) !== 'done').map((item) => item.path));
  }

  selectTarget(kind) {
    this._target = kind;
    this._copied = null;
    if (this.source.items) this.chooseChanged();
  }

  choose(paths, on) {
    const next = new Set(this._chosen);
    paths.forEach((path) => (on ? next.add(path) : next.delete(path)));
    this._chosen = next;
  }

  /** Opens the list on Modified, or on All when nothing needs sending. */
  showItems() {
    const modified = this._items.some((item) => itemState(item, this._target) !== 'done');
    this._filter = modified ? 'modified' : 'all';
    this._view = 'items';
  }

  toggle() {
    if (this.popover.open) {
      this.popover.close();
      return;
    }
    this._target = 'preview';
    this._copied = null;
    this._view = 'main';
    this.popover.show({ anchor: this.shadowRoot.querySelector('.send-btn'), placement: 'below-end' });
    this.loadStatus();
  }

  async copyUrl(url, kind) {
    try {
      await navigator.clipboard.writeText(url);
      this._copied = kind;
      clearTimeout(this._copyTimer);
      this._copyTimer = setTimeout(() => { this._copied = null; }, COPIED_MS);
    } catch { /* clipboard unavailable, as EW's copy buttons */ }
  }

  async confirm() {
    if (this._busy) return;
    const target = this._target;
    this._busy = true;
    const paths = this.source.items ? [...this._chosen] : undefined;
    const { ok, error } = await this.source.send(target, paths);
    this._busy = false;
    if (ok) this.popover.close();
    else this._error = { title: `${target === 'live' ? 'Publish' : 'Preview'} failed`, text: error };
    await this.loadStatus();
  }

  cardSub(kind, info) {
    if (this.source?.items) return this._items ? itemsSummary(this._items, kind) : 'Checking status…';
    const time = relativeTime(info.time);
    if (this._loading && !this._status) return 'Checking status…';
    if (info.ok && time) return kind === 'preview' ? `Last updated ${time}` : `Last published ${time}`;
    return kind === 'preview' ? 'Not previewed yet' : 'Not published yet';
  }

  renderCard(kind) {
    const info = deployCard(this._status, kind);
    const selected = this._target === kind;
    const sub = this.cardSub(kind, info);
    return html`
      <div class="deploy-card deploy-card-${kind}${selected ? ' is-selected' : ''}">
        <label class="deploy-card-main">
          <input type="radio" class="deploy-card-radio" name="deploy-target" value=${kind}
            .checked=${selected} @change=${() => this.selectTarget(kind)} />
          <span class="deploy-card-text">
            <span class="deploy-card-title">${TITLES[kind]}</span>
            <span class="deploy-card-sub">${sub}</span>
          </span>
        </label>
        ${selected && info.ok && info.url ? html`
          <div class="deploy-url">
            <a class="deploy-url-text" href=${info.url} target="_blank" rel="noopener" title=${info.url}>${info.url}</a>
            <button type="button" class="deploy-copy" aria-label=${`Copy ${TITLES[kind]} URL`}
              @click=${() => this.copyUrl(info.url, kind)}>${icon(this._copied === kind ? 'checkmarkcircle' : 'copy')}</button>
          </div>` : nothing}
      </div>`;
  }

  /** Page mode: how many records are chosen, and the way to the list. */
  renderItemsRow() {
    const total = this._items?.length ?? 0;
    return html`
      <div class="items-row">
        <span>${this._items ? `${this._chosen.size} of ${total} ${total === 1 ? 'record' : 'records'} selected` : 'Checking status…'}</span>
        <button type="button" class="nx-action-btn-quiet" ?disabled=${!total}
          @click=${() => this.showItems()}>View</button>
      </div>`;
  }

  /** Page mode: the records, Modified or All, each with its state and a checkbox. */
  renderItems() {
    const kind = this._target;
    const items = this._items ?? [];
    const modified = items.filter((item) => itemState(item, kind) !== 'done');
    const shown = this._filter === 'modified' ? modified : items;
    const chosen = items.filter((item) => this._chosen.has(item.path)).length;
    const some = chosen > 0 && chosen < items.length;
    return html`
      <div class="items">
        <div class="items-head">
          <button type="button" class="nx-action-btn-icon items-back" aria-label="Back"
            @click=${() => { this._view = 'main'; }}>${icon('chevronleft')}</button>
          <span class="items-title">Items</span>
          <label class="nx-checkbox${some ? ' indeterminate' : ''}">
            <input type="checkbox" aria-label="Select all" .checked=${items.length > 0 && chosen === items.length}
              .indeterminate=${some} @change=${(e) => this.choose(items.map((i) => i.path), e.target.checked)}>
          </label>
        </div>
        <nx-segmented-btn label="Show" .items=${FILTERS(modified.length, items.length)} .value=${this._filter}
          @change=${(e) => { this._filter = e.detail.value; }}></nx-segmented-btn>
        <ul class="items-list">
          ${shown.map((item) => {
    const state = itemState(item, kind);
    return html`
            <li>
              <span class="item-name" title=${item.path}>${item.label}</span>
              <span class="item-state ${state}">${STATES[kind][state]}</span>
              <label class="nx-checkbox">
                <input type="checkbox" aria-label=${`Send ${item.label}`} .checked=${this._chosen.has(item.path)}
                  @change=${(e) => this.choose([item.path], e.target.checked)}>
              </label>
            </li>`;
  })}
        </ul>
      </div>`;
  }

  renderDialog() {
    if (!this._error) return nothing;
    const close = () => { this._error = null; };
    return html`
      <nx-dialog title=${this._error.title} @close=${close}>
        <p>${this._error.text}</p>
        <button slot="actions" class="nx-form-btn-secondary" @click=${close}>Dismiss</button>
      </nx-dialog>`;
  }

  render() {
    const page = Boolean(this.source?.items);
    const unpublished = page
      ? (this._items ?? []).some((item) => hasUnpublished(asStatus(item)))
      : hasUnpublished(this._status);
    const publish = this._target === 'live';
    const none = page && !this._chosen?.size;
    const spinner = html`<span class="spinner" aria-hidden="true"></span>`;
    return html`
      <button type="button" class="nx-btn-accent send-btn"
        aria-label=${`Preview and publish${unpublished ? ' — unpublished changes' : ''}`}
        aria-haspopup="dialog" ?disabled=${this.disabled || this._busy} @click=${this.toggle}>
        ${this._busy ? spinner : icon('send')}
        <span>Send</span>
        ${unpublished ? html`<span class="send-badge" aria-hidden="true"></span>` : nothing}
      </button>
      <nx-popover class="deploy-popover" placement="below-end" @close=${() => { this._copied = null; }}>
        <div class="deploy">
          ${this._view === 'items' ? this.renderItems() : html`
            <div class="deploy-cards" role="radiogroup" aria-label="Deploy target">
              ${this.renderCard('preview')}
              ${this.renderCard('live')}
            </div>
            ${page ? this.renderItemsRow() : nothing}`}
          <button type="button" class="deploy-action nx-btn-accent${publish ? ' is-publish' : ''}"
            ?disabled=${this._busy || this.disabled || none} @click=${this.confirm}>
            ${this._busy ? spinner : html`<span>${publish ? 'Publish' : 'Update'}</span>`}
          </button>
        </div>
      </nx-popover>
      ${this.renderDialog()}`;
  }
}

if (!customElements.get('sc-send')) customElements.define('sc-send', ScSend);
