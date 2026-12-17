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
/* eslint-disable import/no-unresolved, import/prefer-default-export, no-underscore-dangle */
import { LitElement, html } from 'da-lit';
import { toProduct, isShowable } from '../content/record.js';
import { editorBar } from './editor-bar.js';
import { productScreen } from './product-screen.js';
import { guidanceFor } from './guidance.js';
import { guidancePanel } from './guidance-panel.js';
import { recordDrawer } from './record-drawer.js';
import { setupScreen } from './setup-screen.js';

/**
 * The app shell. It knows nothing about the editor or messaging: it gets a `source`, subscribes
 * to its records and renders them. See `kiosk-preview.js` for how the source is chosen.
 *
 * Mid-edit records are often incomplete; the screen keeps the last showable product until the
 * record is showable again, while the record drawer always shows what arrived.
 */
export class KioskPreviewApp extends LitElement {
  static properties = {
    source: { attribute: false },
    appUrl: { attribute: false },
    _status: { state: true },
    _record: { state: true },
    _product: { state: true },
    _error: { state: true },
    _recordOpen: { state: true },
    _qty: { state: true },
  };

  constructor() {
    super();
    this._status = 'connecting';
    this._recordOpen = false;
    this._qty = 1;
  }

  // Light DOM, so the page stylesheet styles it.
  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._subscribe();
  }

  disconnectedCallback() {
    this._unsubscribe?.();
    this._unsubscribe = undefined;
    super.disconnectedCallback();
  }

  updated(changed) {
    if (changed.has('source') && this.isConnected) this._subscribe();
  }

  _subscribe() {
    this._unsubscribe?.();
    this._record = undefined;
    this._product = undefined;
    this._error = undefined;
    this._unsubscribe = this.source?.subscribe({
      onRecord: (record) => this._onRecord(record),
      onError: (error) => this._onError(error),
    });
    this._status = this.source?.status ?? 'connecting';
  }

  _onRecord(record) {
    this._record = record;
    this._status = this.source.status;
    this._error = undefined;
    if (record.data === null || record.data === undefined) {
      this._product = undefined;
      return;
    }
    const product = toProduct(record.data);
    if (isShowable(product)) this._product = product;
  }

  _onError(error) {
    this._status = 'error';
    this._error = error;
  }

  render() {
    const { context, openUrl } = this.source ?? {};
    const unconnected = this._status === 'unconnected';
    const bar = editorBar({
      status: this._status,
      showRecordToggle: !unconnected,
      recordOpen: this._recordOpen,
      onToggleRecord: () => { this._recordOpen = !this._recordOpen; },
      openUrl,
    });
    if (unconnected) {
      const params = new URLSearchParams(window.location.search);
      return html`${bar}<main class="stage stage-setup">${setupScreen({ appUrl: this.appUrl, params })}</main>`;
    }
    const screen = this._product
      ? productScreen({
        product: this._product,
        qty: this._qty,
        onQty: (qty) => { this._qty = qty; },
        siteLabel: context
          ? `${context.org}/${context.site} · ${this._status === 'live' ? 'from the editor' : 'previewed'}`
          : '',
      })
      : guidancePanel(guidanceFor({
        status: this.source?.status ?? 'connecting',
        record: this._record,
        error: this._error,
        context,
        origin: window.location.origin,
      }));
    return html`
      ${bar}
      <main class="stage">${screen}</main>
      ${recordDrawer({ open: this._recordOpen, record: this._record })}`;
  }
}

customElements.define('kiosk-preview-app', KioskPreviewApp);
