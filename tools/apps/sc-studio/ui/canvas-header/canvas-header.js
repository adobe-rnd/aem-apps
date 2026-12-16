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
 * <sc-canvas-header>: the bar over the app or the channel preview, laid out as Experience
 * Workspace's canvas header (da-live canvas/ew-canvas-header): three groups, nx2 action
 * buttons, a segmented control in the middle.
 *
 * - Page mode (`mode="page"`): back to the site, undo and redo; the app's address (as Universal
 *   Editor's location) and Edit | Preview; the device, the app in a new tab, Send (slotted,
 *   `slot="send"`) and More (reload the app, open another).
 * - Record mode (`mode="record"`): undo and redo; the channel and Draft | Live; the channel in a
 *   new tab, reload, and the button that shows the details panel while it is closed.
 *
 * Events (on the element): undo, redo, navigate ({ input }: what to open), mode ({ edit }),
 * device ({ size }), reload-app, channel ({ index }), tier ({ tier }), reload, show-info.
 */
import { LitElement, html, nothing } from 'da-lit';
import { buttons, loadStyle } from '../shared/styles.js';
import icon from '../shared/icons.js';
import {
  addressTarget, editingAddress, restingAddress, schemeFor,
} from '../../core/model/address.js';

const style = await loadStyle(import.meta.url);

const DEVICES = [['desktop', 'Desktop'], ['tablet', 'Tablet'], ['phone', 'Phone']];

class ScCanvasHeader extends LitElement {
  static properties = {
    mode: { type: String, reflect: true },
    canUndo: { type: Boolean },
    canRedo: { type: Boolean },
    /** page mode: back to the site's files */
    backHref: { type: String },
    backLabel: { type: String },
    /** page mode: the app's address now ('' until one opens), and what the box says on hover */
    href: { type: String },
    addressTitle: { type: String },
    /** page mode: Edit (true) or Preview */
    editing: { type: Boolean },
    device: { type: String },
    /** page mode: the app's page in a new tab; record mode: the channel's */
    openHref: { type: String },
    status: { type: String },
    statusKind: { type: String },
    /** record mode: the channels' labels, the one shown, and the tier */
    channels: { attribute: false },
    channel: { type: Number },
    tier: { type: String },
    /** record mode: the details panel exists, and whether it is open */
    infoAvailable: { type: Boolean },
    infoOpen: { type: Boolean, reflect: true, attribute: 'info-open' },
    _scheme: { state: true },
  };

  constructor() {
    super();
    Object.assign(this, {
      mode: 'record', href: '', editing: true, device: 'desktop', channels: [], channel: 0, tier: 'preview', backLabel: 'Files', _scheme: 'https',
    });
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, style];
  }

  get input() {
    return this.shadowRoot?.querySelector('.address input');
  }

  updated() {
    // at rest the box shows where the app is; while the author types, what they type
    const { input } = this;
    if (input && this.shadowRoot.activeElement !== input) input.value = restingAddress(this.href);
  }

  /** Puts the cursor in the address, its text selected (Open another app). */
  async focusAddress() {
    await this.updateComplete;
    this.input?.focus();
    this.input?.select();
  }

  /** After the details panel closes, focus goes back to the button that opens it. */
  async focusInfoToggle() {
    await this.updateComplete;
    this.shadowRoot.querySelector('[data-action="show-info"]')?.focus();
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, detail ? { detail } : undefined));
  }

  onAddressFocus(e) {
    if (!this.href) return;
    this._scheme = new URL(this.href).protocol.slice(0, -1);
    e.target.value = editingAddress(this.href);
    e.target.select();
  }

  onAddressInput(e) {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(e.target.value.trim())) this._scheme = schemeFor(e.target.value, this.href);
  }

  onAddressSubmit(e) {
    e.preventDefault();
    this.emit('navigate', { input: addressTarget(this.input.value, this._scheme, this.href) });
    this.input.blur();
  }

  closeMenu(e) {
    e.target.closest('[popover]')?.hidePopover();
  }

  segment(on, label, onClick, content = label) {
    return html`<button type="button" class="segment ${content === label ? '' : 'segment-icon'} ${on ? 'is-selected' : ''}"
      aria-pressed=${on} aria-label=${content === label ? nothing : label} title=${label} @click=${onClick}>${content}</button>`;
  }

  renderStart() {
    return html`
      <div class="group group-start">
        ${this.mode === 'page' ? html`
          <a class="back" href=${this.backHref || nothing} target="_top" title="Back to ${this.backLabel} in Experience Workspace">${this.backLabel}</a>
          <span class="sep" aria-hidden="true">›</span>` : nothing}
        <button type="button" class="nx-action-btn-icon" data-action="undo" aria-label="Undo" title="Undo (Ctrl+Z)"
          ?disabled=${!this.canUndo} @click=${() => this.emit('undo')}>${icon('undo')}</button>
        <button type="button" class="nx-action-btn-icon" data-action="redo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)"
          ?disabled=${!this.canRedo} @click=${() => this.emit('redo')}>${icon('redo')}</button>
      </div>`;
  }

  renderStatus() {
    return this.status ? html`<span class="status ${this.statusKind ?? ''}" role="status">${this.status}</span>` : html`<span class="status" role="status"></span>`;
  }

  renderPageCenter() {
    const mode = (edit) => () => { this.editing = edit; this.emit('mode', { edit }); };
    return html`
      <div class="group group-center">
        <form class="address" title=${this.addressTitle || nothing} @submit=${this.onAddressSubmit}>
          <span class="scheme" aria-hidden="true">${this._scheme}</span>
          <input type="text" inputmode="url" autocomplete="url" spellcheck="false" aria-label="App address" required
            placeholder="Paste your app's address, e.g. my-app.vercel.app"
            @focus=${this.onAddressFocus} @input=${this.onAddressInput}
            @blur=${(e) => { e.target.value = restingAddress(this.href); }}>
        </form>
        ${this.renderStatus()}
        <div class="segmented" role="group" aria-label="Edit content or preview the app">
          ${this.segment(this.editing, 'Edit: click content to select it', mode(true), icon('edit'))}
          ${this.segment(!this.editing, 'Preview: use the app, links and buttons work', mode(false), icon('play'))}
        </div>
      </div>`;
  }

  renderPageEnd() {
    const deviceIcon = DEVICES.some(([size]) => size === this.device) ? `device${this.device}` : 'devicedesktop';
    return html`
      <div class="group group-end">
        <button type="button" class="nx-action-btn-icon" popovertarget="device-menu" aria-label="Device size" title="Device">${icon(deviceIcon)}</button>
        <div class="menu" id="device-menu" popover @click=${this.closeMenu}>
          ${DEVICES.map(([size, label]) => html`<button type="button" class=${size === this.device ? 'on' : ''} aria-pressed=${size === this.device}
            @click=${() => { this.device = size; this.emit('device', { size }); }}>${label}</button>`)}
        </div>
        <a class="nx-action-btn-icon" href=${this.openHref || nothing} target="_blank" rel="noopener"
          aria-label="Open the app in a new tab" title="Open the app in a new tab">${icon('openin')}</a>
        <slot name="send"></slot>
        <button type="button" class="nx-action-btn-icon" popovertarget="more-menu" aria-label="More" title="More">${icon('more')}</button>
        <div class="menu" id="more-menu" popover @click=${this.closeMenu}>
          <button type="button" @click=${() => this.emit('reload-app')}>Reload the app</button>
          <button type="button" @click=${() => this.focusAddress()}>Open another app</button>
        </div>
        ${this.renderToolsToggle()}
      </div>`;
  }

  renderRecordCenter() {
    const tier = (t) => () => { this.tier = t; this.emit('tier', { tier: t }); };
    return html`
      <div class="group group-center">
        <select class="channel" aria-label="Channel" .selectedIndex=${this.channel}
          @change=${(e) => { this.channel = e.target.selectedIndex; this.emit('channel', { index: this.channel }); }}>
          ${this.channels.map((label, i) => html`<option ?selected=${i === this.channel}>${label}</option>`)}
        </select>
        <div class="segmented" role="group" aria-label="Show the draft or the live version">
          ${this.segment(this.tier === 'preview', 'Draft', tier('preview'))}
          ${this.segment(this.tier === 'live', 'Live', tier('live'))}
        </div>
        ${this.renderStatus()}
      </div>`;
  }

  renderRecordEnd() {
    return html`
      <div class="group group-end">
        <a class="nx-action-btn-icon" href=${this.openHref || nothing} target="_blank" rel="noopener"
          aria-label="Open this channel in a new tab" title="Open this channel in a new tab">${icon('openin')}</a>
        <button type="button" class="nx-action-btn-icon" aria-label="Reload preview" title="Reload preview"
          @click=${() => this.emit('reload')}>${icon('refresh')}</button>
        ${this.renderToolsToggle()}
      </div>`;
  }

  /**
   * While the tool panel is closed, the button that opens it again (ui/tool-panel/controller.js).
   */
  renderToolsToggle() {
    return this.infoAvailable && !this.infoOpen ? html`
      <button type="button" class="nx-action-btn-icon" data-action="show-info" title="Open the tool panel"
        aria-label="Open the tool panel" @click=${() => this.emit('show-info')}>${icon('splitright')}</button>` : nothing;
  }

  render() {
    const page = this.mode === 'page';
    return html`
      <header class="bar">
        ${this.renderStart()}
        ${page ? this.renderPageCenter() : this.renderRecordCenter()}
        ${page ? this.renderPageEnd() : this.renderRecordEnd()}
      </header>`;
  }
}

if (!customElements.get('sc-canvas-header')) customElements.define('sc-canvas-header', ScCanvasHeader);
