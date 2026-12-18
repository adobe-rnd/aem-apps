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
 * Record mode's header: back to the record's folder in DA, the record's title, and a menu of
 * the other records in that folder. A dropdown rather than a tree: DA's browse is the tree. Each
 * item is a link to the record on da.live (target _top), so the address bar names it and can be
 * shared. That link only changes da.live's hash, which DA's shell ignores, so a plain click also
 * reloads Studio on the new record.
 *
 * <sc-record-switch>: `back` ({ href, label, title }), `heading` and `headingTitle`, `pageHref`
 * (Open in visual editor; empty hides it), `items` ([{ path, href, name, current }], or null
 * until the menu first opens), `note` (the menu's message). Fires `menu-open` the first time the
 * menu opens, and calls `onPick(item, event)` on a click. With `onCreate` (a Helix 6 site),
 * the menu ends with New record: a name, as Experience Workspace's New asks for one, given to
 * `onCreate(name)`.
 */
import { LitElement, html, nothing } from 'da-lit';
import { buttons, form, loadStyle } from '../shared/styles.js';
import icon from '../shared/icons.js';
import { convertHtmlToJson } from '../../../../deps/da-sc-sdk/dist/index.js';
import { ewOrigin, openRecordHere, studioRecordUrl } from '../../adapters/shell.js';
import { readListing, readSource } from '../../adapters/site-files.js';
import { isSourceBus } from '../../adapters/version-api.js';
import { fileName, recordTitle, siblings } from '../../core/model/record-helpers.js';
import { parseRecordJson, recordExt } from '../../core/model/record-json.js';

const style = await loadStyle(import.meta.url);
const MAX_TITLES = 50; // titles are read per record when the menu first opens

export { recordTitle };

class ScRecordSwitch extends LitElement {
  static properties = {
    back: { attribute: false },
    heading: { type: String },
    headingTitle: { type: String },
    pageHref: { type: String },
    items: { attribute: false },
    note: { type: String },
    onPick: { attribute: false },
    onCreate: { attribute: false },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, form, style];
  }

  onToggle(e) {
    if (e.newState === 'open') this.dispatchEvent(new CustomEvent('menu-open'));
  }

  renderMenu() {
    const records = this.items?.length
      ? this.items.map((item) => html`<a href=${item.href} target="_top" title=${item.path}
        class=${item.current ? 'on' : ''} aria-current=${item.current ? 'page' : nothing}
        @click=${(e) => this.onPick?.(item, e)}>${item.name}</a>`)
      : html`<p class="switch-note">${this.note ?? ''}</p>`;
    return html`${records}${this.onCreate ? this.renderNew() : nothing}`;
  }

  /** New record: its name, made a file name as Experience Workspace's New makes one. */
  renderNew() {
    const submit = (e) => {
      e.preventDefault();
      const name = fileName(new FormData(e.currentTarget).get('name'));
      if (name) this.onCreate(name);
    };
    return html`<form class="switch-new" @submit=${submit}>
      <input class="nx-input" name="name" aria-label="New record name" placeholder="New record name"
        autocomplete="off" required>
      <button type="submit" class="nx-btn-outline nx-btn-sm">New record</button>
    </form>`;
  }

  render() {
    const back = this.back ?? {};
    return html`
      <a class="switch-back" href=${back.href ?? nothing} target="_top" title=${back.title ?? nothing}>${back.label}</a>
      <span class="switch-sep" aria-hidden="true">›</span>
      <h1 class="switch-title" title=${this.headingTitle ?? nothing}>${this.heading}</h1>
      <button type="button" class="switch-toggle" popovertarget="menu"
        title="Other records in this folder" aria-label="Other records in this folder">${icon('chevrondown')}</button>
      <div class="switch-menu" id="menu" popover="auto" @toggle=${this.onToggle}>${this.renderMenu()}</div>
      <a class="switch-page" href=${this.pageHref || nothing} target="_top" ?hidden=${!this.pageHref}
        title="This record on the app page, editable in context (the visual editor)">${icon('devicedesktop')}Open in visual editor</a>`;
  }
}

if (!customElements.get('sc-record-switch')) customElements.define('sc-record-switch', ScRecordSwitch);

/**
 * A click on another record's link: the link updates da.live's address, and Studio reloads itself
 * on the record (a modified click opens a new tab as usual).
 */
function pickRecord({ org, site, path }) {
  return (item, e) => {
    const modified = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
    if (e.button !== 0 || modified || item.path === path) return;
    openRecordHere(org, site, item.path);
  };
}

/** Back to the folder, the record's name, and no menu yet. */
function showHeader(el, doc) {
  const { org, site, path } = doc;
  const folder = path.slice(0, path.lastIndexOf('/'));
  Object.assign(el, {
    back: {
      href: `${ewOrigin()}/#/${org}/${site}${folder}`,
      label: folder.split('/').pop() || site,
      title: `Back to ${folder || '/'} in Experience Workspace`,
    },
    heading: path.slice(folder.length + 1),
    headingTitle: path,
    pageHref: '',
    items: null,
    note: '',
    onPick: pickRecord(doc),
  });
  el.hidden = false;
}

/**
 * The record's title, read once its row is shown; a record that can't be read keeps its name.
 * On Helix 6 (`bus`) the record is its `.json`.
 */
async function readTitle(el, daFetch, { org, site, bus }, items, found, i) {
  const file = `${found[i].path}.${recordExt(bus)}`;
  const source = await readSource(daFetch, { org, site }, file, { sourceBus: bus });
  if (!source.ok) return;
  try {
    const json = bus ? parseRecordJson(source.text) : convertHtmlToJson({ html: source.text }).json;
    items[i] = { ...items[i], name: recordTitle(json, found[i].name) };
    el.items = [...items];
  } catch {
    // not a record the codec reads: keeps the file name
  }
}

/**
 * The folder's records in the menu, then their titles in parallel.
 * @returns {Promise<boolean>} whether the folder could be listed
 */
async function fillMenu(el, doc, daFetch) {
  const { org, site, path } = doc;
  const folder = path.slice(0, path.lastIndexOf('/'));
  el.note = 'Loading…';
  const [listing, bus] = await Promise.all([
    readListing(daFetch, { org, site }, folder),
    isSourceBus(daFetch, org, site).catch(() => false),
  ]);
  if (!listing.ok) {
    el.note = `Couldn't list this folder (${listing.status ?? 'network'}).`;
    return false;
  }
  const found = siblings(listing.body, folder, recordExt(bus));
  const items = found.map((item) => ({
    path: item.path,
    href: studioRecordUrl(org, site, item.path),
    name: item.name,
    current: item.path === path,
  }));
  el.note = 'No other records here.';
  el.items = items;
  found.slice(0, MAX_TITLES)
    .forEach((item, i) => readTitle(el, daFetch, { org, site, bus }, items, found, i));
  return true;
}

/**
 * @param {object} o
 * @param {HTMLElement} o.el the header (<sc-record-switch>)
 * @param {{ org: string, site: string, path: string }} o.doc the record open now
 * @param {(url: string, opts?: object) => Promise<Response>} o.daFetch
 * @returns {{ setTitle: (title: string) => void, setPageLink: (href: string) => void }}
 */
export default function startSwitcher({ el, doc, daFetch }) {
  showHeader(el, doc);
  // Helix 6: a new record opens here with no .json yet, and Studio asks for its model (a name
  // already taken opens that record)
  const { org, site, path } = doc;
  const folder = path.slice(0, path.lastIndexOf('/'));
  isSourceBus(daFetch, org, site).then((bus) => {
    if (bus) el.onCreate = (name) => openRecordHere(org, site, `${folder}/${name}`);
  }).catch(() => {});
  let loaded = false;
  el.addEventListener('menu-open', async () => {
    if (loaded) return;
    loaded = true;
    loaded = await fillMenu(el, doc, daFetch);
  });
  return {
    setTitle: (text) => { if (text) el.heading = text; },
    setPageLink: (href) => { el.pageHref = href || ''; },
  };
}
