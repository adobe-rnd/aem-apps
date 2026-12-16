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
 * <sc-browse>: page mode's Browse, as Experience Workspace's file explorer (da-live
 * canvas/ew-file-explorer): the site as the tree's root, the folders on the way to the page in
 * the app opened and that page selected, a filter that searches the whole site, and a button
 * to copy each page's URL. Keyboard as EW's treegrid (nx2 treegrid-nav).
 *
 * `source`: { list(folder) → [{ name, path, folder }] (throws on failure), open(path),
 * url(path) → the page's URL to copy }. Paths are site-relative; the root folder is ''.
 */
import { LitElement, html, nothing } from 'da-lit';
import getNx2 from '../shared/nx.js';
import { buttons, loadStyle } from '../shared/styles.js';
import icon from '../shared/icons.js';
import {
  ancestors, crawl, folderHint, matching,
} from '../../core/model/browse.js';

const nx2 = getNx2();
const [{ treegridEnsureTabStop, treegridFocusIn, treegridKeydown }] = await Promise.all([
  import(`${nx2}/blocks/shared/utils/treegrid-nav.js`),
  import(`${nx2}/blocks/shared/search/search.js`),
]);
const style = await loadStyle(import.meta.url);

const COPIED_MS = 1500;
const SEARCH_DELAY_MS = 200;

class ScBrowse extends LitElement {
  static properties = {
    source: { attribute: false },
    /** `org/site`: a new one reloads the tree. */
    root: { type: String },
    /** The site path of the page in the app, selected in the tree. */
    current: { type: String },
    /** A line under the tree: opening a file, or why it didn't open. */
    status: { type: String },
    _cache: { state: true },
    _expanded: { state: true },
    _error: { state: true },
    _term: { state: true },
    _results: { state: true },
    _searching: { state: true },
    _copied: { state: true },
  };

  _gen = 0;

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, style];
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._gen += 1; // stops a crawl
    clearTimeout(this._searchTimer);
    clearTimeout(this._copyTimer);
  }

  willUpdate(changed) {
    if ((changed.has('root') || changed.has('source')) && this.root && this.source) this.reset();
    else if (changed.has('current') && this._cache) this.expandTo(this.current);
  }

  updated() {
    treegridEnsureTabStop(this.shadowRoot);
  }

  reset() {
    this._gen += 1;
    this._cache = {};
    this._expanded = new Set(['']);
    this._error = null;
    this._crawl = null;
    this._term = '';
    this._results = null;
    this.expandTo(this.current);
  }

  /** Lists a folder into the cache; false when it can't be listed. */
  async load(folder) {
    const gen = this._gen;
    try {
      const items = await this.source.list(folder);
      if (gen === this._gen) this._cache = { ...this._cache, [folder]: items };
      return true;
    } catch (error) {
      if (gen === this._gen && folder === '') this._error = error.message;
      return false;
    }
  }

  /** Opens the folders on the way to a page, root first, as EW opens on the document. */
  async expandTo(path) {
    const gen = this._gen;
    const folders = ancestors(path ?? '');
    await Promise.all(folders.filter((f) => !this._cache?.[f]).map((f) => this.load(f)));
    if (gen !== this._gen) return;
    this._expanded = new Set([...this._expanded, ...folders.filter((f) => this._cache[f])]);
  }

  /** Lists the root and every open folder again. */
  async refresh() {
    if (!this._cache) return;
    this._crawl = null;
    await Promise.all([...this._expanded].map((f) => this.load(f)));
    if (this._term) this.search(this._term);
  }

  toggle(folder) {
    const next = new Set(this._expanded);
    if (next.has(folder)) next.delete(folder);
    else {
      next.add(folder);
      if (!this._cache[folder]) this.load(folder);
    }
    this._expanded = next;
  }

  onRow(item) {
    if (item.folder) this.toggle(item.path);
    else this.source.open(item.path);
  }

  async copyUrl(e, item) {
    e.stopPropagation();
    const url = this.source.url?.(item.path);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      this._copied = item.path;
      clearTimeout(this._copyTimer);
      this._copyTimer = setTimeout(() => { this._copied = null; }, COPIED_MS);
    } catch { /* clipboard unavailable, as EW's copy buttons */ }
  }

  onSearchInput(e) {
    const term = e.target.value.trim();
    this._term = term;
    clearTimeout(this._searchTimer);
    if (!term) {
      this._results = null;
      this._searching = false;
      return;
    }
    this._searching = true; // no "no matches" flash while waiting
    this._searchTimer = setTimeout(() => this.search(term), SEARCH_DELAY_MS);
  }

  /** Searches the whole site: one crawl per site, kept, with results as it goes. */
  search(term) {
    const show = () => {
      if (this._term !== term) return;
      this._results = matching(this._crawl.files, term);
      this._searching = !this._crawl.done;
    };
    if (!this._crawl) {
      const gen = this._gen;
      const run = { files: [], done: false };
      this._crawl = run;
      crawl((folder) => this.source.list(folder), {
        cancelled: () => gen !== this._gen || this._crawl !== run,
        onFiles: (files) => { run.files.push(...files); if (this._crawl === run) show(); },
      }).then(() => { run.done = true; if (this._crawl === run) show(); });
    }
    show();
  }

  renderRow({
    item, depth, posinset, setsize, expanded, hint,
  }) {
    const selected = !item.folder && item.path === this.current;
    const copyable = !item.folder && this.source.url;
    return html`
      <div role="row" class="row${item.folder ? '' : ' file'}${selected ? ' selected' : ''}"
        style="--depth: ${depth}" tabindex="-1"
        aria-label=${hint ? `${item.name}, ${hint}` : item.name}
        title=${copyable ? this.source.url(item.path) || nothing : nothing}
        aria-level=${depth + 1} aria-posinset=${posinset} aria-setsize=${setsize}
        aria-expanded=${item.folder ? String(expanded) : nothing}
        aria-selected=${String(selected)}
        @click=${() => this.onRow(item)}>
        <div class="row-cell" role="gridcell">
          ${icon(item.folder ? 'folder' : 'filehtml')}
          <span class="label">${item.name}${hint ? html`<span class="path-hint">${hint}</span>` : nothing}</span>
          ${copyable ? html`
            <button type="button" class="nx-action-btn-icon nx-btn-sm action-btn" tabindex="-1"
              title="Copy URL" aria-label="Copy URL for ${item.name}"
              @click=${(e) => this.copyUrl(e, item)}>${icon(this._copied === item.path ? 'checkmark' : 'paste')}</button>` : nothing}
        </div>
      </div>`;
  }

  renderNode(item, depth, posinset, setsize) {
    const expanded = item.folder && this._expanded.has(item.path);
    const children = this._cache[item.path];
    let note = null;
    if (expanded && !children) note = 'Loading…';
    else if (expanded && !children.length) note = 'Empty folder';
    return html`
      <li role="none">
        ${this.renderRow({
    item, depth, posinset, setsize, expanded,
  })}
        ${expanded && children?.length ? html`
          <ul role="none">
            ${children.map((c, i) => this.renderNode(c, depth + 1, i + 1, children.length))}
          </ul>` : nothing}
        ${note ? html`<div class="empty-note" style="--depth: ${depth + 1}" aria-hidden="true">${note}</div>` : nothing}
      </li>`;
  }

  renderGrid(label, rows) {
    return html`
      <ul class="tree" role="treegrid" aria-label=${label}
        @keydown=${(e) => treegridKeydown(e, { root: this.shadowRoot })}
        @focusin=${(e) => treegridFocusIn(e, { root: this.shadowRoot })}>${rows}</ul>`;
  }

  renderSearch() {
    const results = this._results ?? [];
    let text = `No matches for "${this._term}".`;
    if (this._searching) text = 'Searching…';
    else if (results.length) text = `${results.length} result${results.length === 1 ? '' : 's'} found`;
    return html`
      <p class="notice search-status" aria-live="polite">${text}</p>
      ${results.length ? this.renderGrid('Search results', results.map((item, i) => html`
        <li role="none">${this.renderRow({
    item, depth: 0, posinset: i + 1, setsize: results.length, hint: folderHint(item.path),
  })}</li>`)) : nothing}`;
  }

  render() {
    if (!this.root || !this.source) {
      return html`<div class="browse"><p class="placeholder">Waiting for the app to say which site it reads…</p></div>`;
    }
    if (!this._cache?.['']) {
      return html`<div class="browse">${this._error
        ? html`<p class="notice centered" role="alert">${this._error}</p>`
        : html`<p class="notice centered">Loading…</p>`}</div>`;
    }
    const site = { name: this.root.split('/').pop(), path: '', folder: true };
    return html`
      <div class="browse">
        <div class="search-bar">
          <nx-search variant="quiet" size="s" placeholder="Filter files" label="Filter files"
            .value=${this._term ?? ''} @input=${(e) => this.onSearchInput(e)}></nx-search>
        </div>
        ${this._term ? this.renderSearch() : this.renderGrid('Files', this.renderNode(site, 0, 1, 1))}
        ${this.status ? html`<p class="notice" role="status">${this.status}</p>` : nothing}
      </div>`;
  }
}

if (!customElements.get('sc-browse')) customElements.define('sc-browse', ScBrowse);
