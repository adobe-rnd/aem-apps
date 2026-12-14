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
import { LitElement, html, nothing } from 'da-lit';
import { routeHash } from '../../core/routes.js';
import { icon } from '../shared/icons.js';
import {
  SchemaCatalog, DEFAULT_SORT, filterItems, sortItems, toggleSort,
} from '../../core/catalog.js';
import {
  buttons, shared, bar, form, loadStyle,
} from '../shared/styles.js';
import { formatDate, plural, severityCount } from '../shared/format.js';
import { toast } from '../shared/toast.js';
import {
  newSchemaItems, ROW_ITEMS, createSchema, duplicateSchema, deleteSchema,
} from './schema-actions.js';
import { getNx2 } from '../shared/nx.js';
import { fitMenuOnOpen } from '../shared/menu-fit.js';
import { createLoadQueue } from '../../core/load-queue.js';

const nx2 = getNx2();
await Promise.all([
  import(`${nx2}/blocks/shared/menu/menu.js`),
  import(`${nx2}/blocks/shared/search/search.js`),
  import(`${nx2}/blocks/shared/popover/popover.js`),
]);

// The schema list's sort orders, named for people: the column headings sort, as on da.live
// browse. Sorting itself is `sortItems` (core/catalog.js).

const SORT_COLUMNS = {
  title: { label: 'Title', ascending: 'A-Z', descending: 'Z-A' },
  name: { label: 'Name', ascending: 'A-Z', descending: 'Z-A' },
  modified: { label: 'Modified', ascending: 'oldest first', descending: 'newest first' },
};

/** "Title (A-Z)", "Modified (newest first)": a sort's name, as announced. */
const sortedBy = ({ property, direction }) => {
  const column = SORT_COLUMNS[property];
  return `${column.label} (${column[direction]})`;
};

const style = await loadStyle(import.meta.url);

// Each row's details read its schema. The shared pacer (tools/shared/hlx6.js) spaces those
// reads, so a few at a time is enough; rows on screen (or about to be) go first.
const SUMMARY_CONCURRENCY = 3;
const NEAR_SCREEN = '200px 0px';

/**
 * `<se-browse>`: lists one site's schemas and creates, duplicates and deletes them through the
 * catalog. Where the site has the AI chat, it also offers creating one with AI.
 */
class SeBrowse extends LitElement {
  static properties = {
    org: { type: String },
    site: { type: String },
    repository: { attribute: false },
    /** Remembers titles across visits (adapters/title-cache.js); optional. */
    titles: { attribute: false },
    chat: { attribute: false },
    /** `send(checkpoint, target, options)` (adapters/rum.js): how schemas are created. */
    rum: { attribute: false },
    _status: { state: true },
    _error: { state: true },
    _items: { state: true },
    _summaries: { state: true },
    _query: { state: true },
    _sort: { state: true },
    _sortStatus: { state: true },
    _chatEnabled: { state: true },
    _alertItem: { state: true },
  };

  constructor() {
    super();
    this._items = [];
    this._summaries = new Map();
    this._query = '';
    this._sort = DEFAULT_SORT;
    this._sortStatus = '';
    this._loadId = 0;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, form, shared, bar, style];
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._loadId += 1;
    this._queue?.stop();
    this._observer?.disconnect();
    this._observer = null;
    this._observedRoot = null;
    this._observedOrder = null;
  }

  willUpdate(changed) {
    if (changed.has('org') || changed.has('site') || changed.has('repository')
      || changed.has('titles')) this._load();
    if (changed.has('org') || changed.has('site') || changed.has('chat')) this._checkChat();
  }

  updated() {
    this._observeRows();
  }

  /**
   * Watches the rows, so the details of those on screen load first. Lit reuses row elements
   * when rows are sorted, filtered or retitled, so whenever the shown order changes the rows are
   * watched afresh: each then reports where it is now.
   */
  _observeRows() {
    const root = this.shadowRoot.querySelector('.content');
    const rows = root ? [...root.querySelectorAll('.row[data-name]')] : [];
    const order = rows.map((row) => row.dataset.name).join('/');
    if (root === this._observedRoot && order === this._observedOrder) return;
    if (root !== this._observedRoot) {
      this._observer?.disconnect();
      this._observer = root && new IntersectionObserver((entries) => {
        const names = entries
          .filter((entry) => entry.isIntersecting)
          .map((entry) => entry.target.dataset.name);
        if (names.length) this._queue?.prioritize(names);
      }, { root, rootMargin: NEAR_SCREEN });
    }
    this._observedRoot = root;
    this._observedOrder = order;
    this._observer?.disconnect();
    rows.forEach((row) => this._observer.observe(row));
  }

  async _checkChat() {
    const { org, site, chat } = this;
    this._chatEnabled = false;
    const enabled = await chat?.isEnabled({ org, site });
    if (org === this.org && site === this.site && chat === this.chat) this._chatEnabled = !!enabled;
  }

  get _names() {
    return this._items.map((item) => item.name);
  }

  async _load() {
    this._loadId += 1;
    const loadId = this._loadId;
    const {
      org, site, repository, titles,
    } = this;
    this._queue?.stop();
    this._catalog = new SchemaCatalog({
      org, site, repository, titles,
    });
    this._status = 'loading';
    this._summaries = new Map();

    const {
      items, error, denied, siteMissing, storageUnknown,
    } = await this._catalog.list();
    if (loadId !== this._loadId) return;
    if (siteMissing) {
      this._items = [];
      this._error = null;
      this._status = 'missing';
      return;
    }
    if (error) {
      this._status = 'error';
      this._error = { message: error, denied: !!denied, storageUnknown: !!storageUnknown };
      return;
    }
    this._items = items;
    this._error = null;
    this._catalog.forgetTitlesExcept(items);
    // Titles remembered from an earlier visit show (and search) at once; each schema is still
    // read for its issues.
    this._summaries = new Map(items.flatMap((item) => {
      const title = this._catalog.cachedTitle(item);
      return title ? [[item.name, { title }]] : [];
    }));
    this._status = 'ready';
    this._loadSummaries(items, loadId);
  }

  /**
   * Reads every schema's details, in the list's order; rows on screen jump the queue. A failed
   * read keeps the remembered title, so the row still shows and searches by it.
   */
  _loadSummaries(items, loadId) {
    const byName = new Map(items.map((item) => [item.name, item]));
    const catalog = this._catalog;
    this._observedOrder = null;
    this._queue = createLoadQueue(async (name) => {
      if (loadId !== this._loadId) return;
      let result;
      try {
        result = await catalog.summary(byName.get(name));
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error(`Reading schema ${name} failed`, error);
        result = { error: 'Request failed.' };
      }
      if (loadId !== this._loadId) return;
      const { summary, error } = result;
      const title = this._summaries.get(name)?.title;
      this._summaries = new Map(this._summaries).set(name, summary ?? { error, title });
    }, { concurrency: SUMMARY_CONCURRENCY });
    this._queue.want(sortItems(items, this._sort, this._summaries).map(({ name }) => name));
  }

  _open(name) {
    window.location.hash = routeHash({ org: this.org, site: this.site, name });
  }

  /** Sends `sc-schema-create` with how the schema is created. */
  _created(how) {
    this.rum?.('sc-schema-create', how, { once: false });
  }

  _create(kind) {
    if (kind === 'ai') {
      this.chat.open().then(
        () => this._created('ai'),
        () => toast({ message: 'Couldn\'t open the AI chat.', variant: 'negative' }),
      );
      return;
    }
    const fromJson = kind === 'json';
    createSchema(this._catalog, {
      names: this._names,
      fromJson,
      onCreated: (name) => {
        this._created(fromJson ? 'import' : 'blank');
        this._open(name);
      },
    });
  }

  async _delete(item) {
    if (await deleteSchema(this._catalog, item, { title: this._titleOf(item) })) {
      this._items = this._items.filter(({ name }) => name !== item.name);
    }
  }

  _onRowAction(item, id) {
    const actions = {
      duplicate: () => duplicateSchema(this._catalog, item, {
        title: this._titleOf(item),
        names: this._names,
        onCreated: (name) => {
          this._created('duplicate');
          this._open(name);
        },
      }),
      delete: () => this._delete(item),
    };
    actions[id]?.();
  }

  _titleOf(item) {
    return this._summaries.get(item.name)?.title || item.name;
  }

  /**
   * What is wrong with an item, `{ severity, label, action? }`, or null when nothing is; `action`
   * names the popover's way to the schema.
   */
  _alertOf(item) {
    const summary = this._summaries.get(item.name);
    if (summary?.error) {
      return { severity: 'error', label: "Can't read this schema", action: 'See details' };
    }
    if (summary?.errors) return { severity: 'error', label: plural(summary.errors, 'error') };
    if (summary?.upgrade) {
      return { severity: 'warning', label: 'Upgrade available', action: 'Open to upgrade' };
    }
    if (summary?.warnings) {
      return { severity: 'warning', label: severityCount('warning', summary.warnings) };
    }
    return null;
  }

  /** As da.live browse flags an item: an icon beside its menu. It shows the count in a popover. */
  _renderAlert(item) {
    const alert = this._alertOf(item);
    if (!alert) return nothing;
    const open = this._alertItem?.name === item.name;
    return html`<button type="button"
      class="nx-action-btn-quiet nx-action-btn-icon row-alert is-${alert.severity}"
      aria-label=${alert.label} aria-haspopup="dialog" aria-expanded=${open ? 'true' : 'false'}
      @click=${(e) => this._toggleAlert(item, e.currentTarget)}>${icon('alert')}</button>`;
  }

  async _toggleAlert(item, anchor) {
    const popover = this.shadowRoot.querySelector('.alert-popover');
    if (this._alertItem?.name === item.name) {
      popover.close();
      return;
    }
    this._alertItem = item;
    await this.updateComplete;
    popover.show({ anchor, placement: 'below-end' });
  }

  /** The alert's popover: what is wrong and the way to the Issues tab. */
  _renderAlertPopover() {
    const item = this._alertItem;
    const alert = item && this._alertOf(item);
    const open = () => {
      this.shadowRoot.querySelector('.alert-popover').close();
      this.dispatchEvent(new CustomEvent('open-issues', { detail: item.name }));
    };
    return html`
      <nx-popover class="alert-popover" @close=${() => { this._alertItem = null; }}>
        ${alert ? html`
          <p class="alert-summary is-${alert.severity}">
            ${icon('alert')}<span>${alert.label}</span>
            <span aria-hidden="true">·</span>
            <button type="button" class="alert-open" @click=${open}
              >${alert.action ?? 'Open issues'}</button>
          </p>` : nothing}
      </nx-popover>
    `;
  }

  _renderRow(item) {
    const href = routeHash({ org: this.org, site: this.site, name: item.name });
    return html`
      <li class="row" data-name=${item.name}>
        <a class="row-link" href=${href}>
          <span class="row-title">${icon('schema')}<span class="row-text">${this._titleOf(item)}</span></span>
          <span class="row-name">${item.name}</span>
          <span class="row-modified">${formatDate(item.lastModified) || '—'}</span>
        </a>
        <span class="row-actions">
          ${this._renderAlert(item)}
          <nx-menu size="m" class="row-menu" placement="below-end" .items=${ROW_ITEMS}
            @select=${(e) => this._onRowAction(item, e.detail.id)}>
            <button slot="trigger" type="button" class="nx-action-btn-quiet nx-action-btn-icon"
              aria-label=${`Actions for ${item.name}`} @click=${fitMenuOnOpen}>${icon('more')}</button>
          </nx-menu>
        </span>
      </li>
    `;
  }

  /**
   * Title, Name and Modified headings sort the list (as on da.live browse). They are visual
   * only otherwise: each row's link already reads out every cell.
   */
  _renderTable(rows, busy = false) {
    return html`
      <div class="list">
        <div class="list-head" role="group" aria-label="Sort by">
          ${this._renderSortHeading('title', busy)}
          ${this._renderSortHeading('name', busy)}
          ${this._renderSortHeading('modified', busy)}
        </div>
        <ul class="rows" aria-busy=${busy ? 'true' : nothing}
          aria-label=${busy ? 'Loading schemas' : 'Schemas'}>${rows}</ul>
      </div>
    `;
  }

  /** The arrow shows on the sorted column only; the button names its order for screen readers. */
  _renderSortHeading(property, disabled) {
    const column = SORT_COLUMNS[property];
    const direction = this._sort.property === property ? this._sort.direction : undefined;
    return html`
      <button type="button" class="sort-heading" ?disabled=${disabled}
        @click=${() => this._setSort(toggleSort(this._sort, property))}>
        <span>${column.label}${direction ? html`<span class="sr-only">, sorted ${column[direction]}</span>` : nothing}</span>
        <span class="sort-icon">${direction ? icon(direction === 'ascending' ? 'sortUp' : 'sortDown') : nothing}</span>
      </button>
    `;
  }

  /** Announces the new order once, not each moved row. */
  _setSort(sort) {
    this._sort = sort;
    const count = filterItems(this._items, this._query, this._summaries).length;
    this._sortStatus = `Sorted by ${sortedBy(sort)}, ${plural(count, 'schema')}`;
  }

  _renderList() {
    if (this._status === 'loading') {
      return this._renderTable([0, 1, 2, 3].map(() => html`
        <li class="row"><span class="skeleton row-skeleton"></span></li>`), true);
    }
    if (this._status === 'error') return this._renderError();
    if (this._status === 'missing') return this._renderSiteMissing();
    if (!this._items.length) return this._renderEmpty();

    const visible = sortItems(
      filterItems(this._items, this._query, this._summaries),
      this._sort,
      this._summaries,
    );
    if (!visible.length) {
      return html`<div class="empty"><p>No schemas match "${this._query}".</p></div>`;
    }
    return this._renderTable(visible.map((item) => this._renderRow(item)));
  }

  _renderEmpty() {
    return html`
      <div class="empty">
        ${icon('schema', 'empty-icon')}
        <h2>No schemas yet</h2>
        <p>Schemas define the fields authors fill in for structured content.</p>
        <div class="empty-actions">
          ${newSchemaItems(this._chatEnabled).map((item, index) => html`
            <button type="button" class=${index ? 'nx-form-btn-secondary' : 'nx-form-btn-primary'}
              @click=${() => this._create(item.id)}>${icon(item.iconName)} ${item.label}</button>`)}
        </div>
      </div>
    `;
  }

  _renderSiteMissing() {
    return html`
      <div class="empty" role="alert">
        ${icon('alert', 'empty-icon')}
        <h2>Site not found</h2>
        <p>No site was found at <strong>${this.org}/${this.site}</strong>. Check the organization
          and site names, or ask your administrator for access.</p>
        <button type="button" class="nx-form-btn-secondary"
          @click=${() => this.dispatchEvent(new Event('change-site'))}>Change site</button>
      </div>
    `;
  }

  _renderError() {
    const { denied, message } = this._error ?? {};
    const heading = denied
      ? `You don't have access to ${this.org}/${this.site}`
      : 'Couldn\'t load schemas';
    return html`
      <div class="empty" role="alert">
        ${icon('alert', 'empty-icon')}
        <h2>${heading}</h2>
        ${denied ? nothing : html`<p>${message}</p>`}
        <button type="button" class="nx-form-btn-secondary" @click=${() => this._load()}>Retry</button>
      </div>
    `;
  }

  get _hasList() {
    return this._status === 'ready' && this._items.length > 0;
  }

  /** Centered in the bar, styled as the da.live browse search; there once there is a list. */
  _renderSearch() {
    if (!this._hasList) return nothing;
    return html`
      <nx-search variant="field" size="m" placeholder="Search schemas" label="Search schemas"
        .value=${this._query} @input=${(e) => { this._query = e.target.value ?? ''; }}></nx-search>
    `;
  }

  /** The site's name with a globe, ahead of New (its org in the tooltip). Opens the site picker. */
  _renderSiteButton() {
    const key = `${this.org}/${this.site}`;
    return html`
      <button type="button" class="nx-action-btn-quiet toolbar-btn site-btn"
        title="Change site (${key})" aria-label="Change site, ${key}" aria-haspopup="dialog"
        @click=${() => this.dispatchEvent(new Event('change-site'))}>
        ${icon('globe')}<span class="label">${this.site}</span>
      </button>
    `;
  }

  /**
   * No New on a site that doesn't exist: there is nowhere to create it. Nor, until a retry
   * succeeds, where the site's storage is not known (the ping failed): nothing can be saved.
   */
  _renderNew() {
    if (this._status === 'missing') return nothing;
    // Disabled until the list loads: Create checks a new name against it, not to overwrite.
    if (this._status !== 'ready' || this._error?.storageUnknown) {
      return html`
        <button type="button" class="nx-btn-accent new-btn" aria-label="New schema" disabled>
          New ${icon('chevronDown')}
        </button>
      `;
    }
    return html`
      <nx-menu size="m" placement="below-end" .items=${newSchemaItems(this._chatEnabled)}
        @select=${(e) => this._create(e.detail.id)}>
        <button slot="trigger" type="button" class="nx-btn-accent new-btn" aria-label="New schema">
          New ${icon('chevronDown')}
        </button>
      </nx-menu>
    `;
  }

  /**
   * As on da.live browse: title, the search centered, then the site and New. Search comes with
   * a list; no New on a site that doesn't exist (nowhere to create it).
   */
  render() {
    return html`
      <header class="bar">
        <div class="group group-start">
          <h1 class="title">Schemas</h1>
        </div>
        <div class="group group-center">${this._renderSearch()}</div>
        <div class="group group-end">
          ${this._renderSiteButton()}
          ${this._status === 'missing' ? nothing : html`
            <span class="divider" aria-hidden="true"></span>
            ${this._renderNew()}`}
        </div>
      </header>
      <div class="content">
        <section class="browse">${this._renderList()}</section>
      </div>
      ${this._renderAlertPopover()}
      <p class="sr-only" role="status">${this._sortStatus}</p>
    `;
  }
}

if (!customElements.get('se-browse')) customElements.define('se-browse', SeBrowse);
