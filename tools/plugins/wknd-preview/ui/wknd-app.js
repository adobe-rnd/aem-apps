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
import { toView, isShowable, contentBase } from '../content/record.js';
import { editorBar } from './editor-bar.js';
import { SCREENS } from './screens.js';
import { deviceFrame } from './device-frame.js';
import {
  PAGES, builtInPages, pagesFor, supportsSchema, toPage,
} from '../content/config.js';
import { guidanceFor, configNoteFor } from './guidance.js';
import { guidancePanel } from './guidance-panel.js';
import { setupScreen } from './setup-screen.js';

/**
 * The app shell. It knows nothing about the editor or messaging: it gets a `source`, subscribes
 * to its records and renders them. See `wknd-preview.js` for how the source is chosen.
 *
 * Mid-edit records are often incomplete; each screen keeps its last showable view until the
 * record is showable again; the editor's JSON Preview shows exactly what was sent.
 *
 * Which screens show the record comes from `content/config.js`: the built-in screens of the WKND
 * schemas, changed or extended by the app's optional `wknd-preview` sheet in the site config
 * (`source.readConfig()`). The screen the author picks is remembered per schema in this browser.
 */

const storageKey = (schema) => `wknd-preview.page.${schema || '*'}`;

const pageKey = ({ page, device }) => `${page}:${device}`;

function stored(schema) {
  try {
    return window.localStorage.getItem(storageKey(schema));
  } catch {
    return null;
  }
}

function store(schema, page) {
  try {
    window.localStorage.setItem(storageKey(schema), page);
  } catch {
    // Storage can be blocked in a third-party frame; the choice then lasts for this view only.
  }
}

/** The standalone link opens the page on screen. */
function pageUrl(openUrl, { page, device }) {
  const url = new URL(openUrl);
  url.searchParams.set('page', page);
  url.searchParams.set('device', device);
  return url.toString();
}

/** On its own, the page to show comes from the URL (`?page=hero&device=phone`). */
function standalonePages(params, schemaName) {
  const page = toPage({ page: params.get('page') ?? '', device: params.get('device') ?? '' });
  return page ? [page] : builtInPages(schemaName);
}

export class WkndPreviewApp extends LitElement {
  static properties = {
    source: { attribute: false },
    appUrl: { attribute: false },
    _status: { state: true },
    _record: { state: true },
    _views: { state: true },
    _error: { state: true },
    _config: { state: true },
    _choices: { state: true },
  };

  constructor() {
    super();
    this._status = 'connecting';
    this._views = {};
    this._choices = {};
    this._reported = new Set();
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
    if (changed.has('_record') || changed.has('_config')) this._reportSupport();
  }

  /** Tells the editor, once per schema, whether this app shows the record's schema. */
  _reportSupport() {
    const schemaName = this._record?.metadata?.schemaName;
    const supported = supportsSchema(this._config, schemaName);
    if (!schemaName || supported === undefined || this._reported.has(schemaName)) return;
    this._reported.add(schemaName);
    this.source?.reportSupport?.({ schemaName, supported });
  }

  _subscribe() {
    this._unsubscribe?.();
    this._reported = new Set();
    this._record = undefined;
    this._views = {};
    this._error = undefined;
    this._unsubscribe = this.source?.subscribe({
      onRecord: (record) => this._onRecord(record),
      onError: (error) => this._onError(error),
    });
    this._status = this.source?.status ?? 'connecting';
    this._loadConfig();
  }

  async _loadConfig() {
    const { source } = this;
    if (!source?.readConfig) return;
    this._config = { state: 'loading' };
    let config;
    try {
      config = { state: 'ready', rows: await source.readConfig() };
    } catch (error) {
      config = { state: 'error', error };
    }
    if (this.source === source) this._config = config;
  }

  /** The pages for the record's schema, the one on screen, and the bar note. */
  _pages(schemaName) {
    const config = this._config;
    if (this.source?.status === 'standalone') {
      const params = new URLSearchParams(window.location.search);
      return { pages: standalonePages(params, schemaName), note: null };
    }
    const rows = config?.state === 'ready' ? config.rows : [];
    const { pages, match, unknown } = pagesFor(rows, schemaName);
    return {
      pages,
      note: configNoteFor({ config: { ...config, match, unknown }, schemaName }),
    };
  }

  _choose(schemaName, page) {
    store(schemaName, page);
    this._choices = { ...this._choices, [schemaName || '*']: page };
  }

  _selected(pages, schemaName) {
    const wanted = this._choices[schemaName || '*'] ?? stored(schemaName);
    return pages.find((p) => pageKey(p) === wanted) ?? pages[0];
  }

  _onRecord(record) {
    this._record = record;
    this._status = this.source.status;
    this._error = undefined;
    const schemaName = record?.metadata?.schemaName;
    if (!record?.data || schemaName !== this._schemaName) this._views = {};
    this._schemaName = schemaName;
    if (!record?.data) return;
    const base = contentBase(this.source?.context);
    const views = { ...this._views };
    new Set(Object.values(PAGES).map((p) => p.kind)).forEach((kind) => {
      const view = toView(kind, record.data, base);
      if (isShowable(kind, view)) views[kind] = view;
    });
    this._views = views;
  }

  _onError(error) {
    this._status = 'error';
    this._error = error;
  }

  render() {
    const { context, openUrl } = this.source ?? {};
    const unconnected = this._status === 'unconnected';
    const schemaName = this._record?.metadata?.schemaName;
    const { pages, note } = this._pages(schemaName);
    const selected = this._selected(pages, schemaName);
    const bar = editorBar({
      status: this._status,
      openUrl: openUrl && selected && pageUrl(openUrl, selected),
      pages,
      page: selected && pageKey(selected),
      onPage: (key) => this._choose(schemaName, key),
      note: unconnected ? null : note,
    });
    if (unconnected) {
      const params = new URLSearchParams(window.location.search);
      return html`${bar}<main class="stage stage-setup">${setupScreen({ appUrl: this.appUrl, params })}</main>`;
    }
    const view = selected && this._views[PAGES[selected.page].kind];
    const screen = view
      ? deviceFrame(selected, SCREENS[selected.page]({
        view,
        siteLabel: context
          ? `${context.org}/${context.site} · ${this._status === 'live' ? 'from the editor' : 'previewed'}`
          : '',
      }))
      : guidancePanel(guidanceFor({
        status: this.source?.status ?? 'connecting',
        record: this._record,
        page: selected,
        unsupported: Boolean(this._record?.data) && !selected,
        error: this._error,
        context,
        origin: window.location.origin,
      }));
    return html`
      ${bar}
      <main class="stage">${screen}</main>`;
  }
}

customElements.define('wknd-preview-app', WkndPreviewApp);
