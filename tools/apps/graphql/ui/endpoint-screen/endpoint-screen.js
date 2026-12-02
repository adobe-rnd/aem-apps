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
/* eslint-disable no-underscore-dangle, import/no-unresolved */
import { html, LitElement, nothing } from 'da-lit';
import { loadStyle } from 'https://da.live/nx2/utils/utils.js';
import { showToast, VARIANT_ERROR } from 'https://da.live/nx2/blocks/shared/toast/toast.js';
import 'https://da.live/nx2/blocks/shared/search/search.js';
import 'https://da.live/nx2/blocks/shared/switch/switch.js';
import { core } from '../../adapters/index.js';
import { getSchemaEditorHref } from '../utils/route.js';
import { endpointSaved } from '../utils/messages.js';
import {
  createDraft, getSaveBlocker, getSaveState, isDirty, selectSchemas,
} from './helpers/draft.js';
import { getIncludedOptions, getSchemaOptions } from '../schemas-panel/helpers/options.js';
import { canvasStyle } from '../shared/canvas/canvas.js';
import { headerStyle, renderHeader } from '../header/header.js';
import { inlineAlertStyle, renderReadOnlyAlert } from '../shared/inline-alert/inline-alert.js';
import '../schemas-panel/schemas-panel.js';

const [buttonStyle, style] = await Promise.all([
  loadStyle('https://da.live/nx2/styles/buttons.css'),
  loadStyle(import.meta.url),
]);

const EL_NAME = 'gql-endpoint-screen';

const RESAVE_TITLE = 'Regenerate the SDL from the current schemas, then save and publish it again';
const HOLD_SHIFT_TITLE = 'No unsaved changes. Hold Shift to resave';
// Pointer events carry Shift too, for when the canvas frame doesn't have the keyboard focus.
const SHIFT_EVENTS = ['keydown', 'keyup', 'pointermove', 'blur'];

// One endpoint's screen; `isNew` starts an unsaved endpoint called `name`. The bar holds the
// schemas' search and filter (All first) and the save actions; the schemas scroll under it.
// Emits `change-site`, `endpoints-change` (after creating) and `route-change`. The endpoint loads
// alongside the site (`site.loading`); the screen shows its loading state until both are in.
class EndpointScreen extends LitElement {
  static properties = {
    site: { attribute: false },
    name: { type: String },
    isNew: { type: Boolean },
    _config: { state: true },
    _draft: { state: true },
    _schemas: { state: true },
    _busy: { state: true },
    _shift: { state: true },
    _filter: { state: true },
    _query: { state: true },
  };

  constructor() {
    super();
    this._shift = false;
    this._filter = 'all';
    this._query = '';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [
      buttonStyle, canvasStyle, headerStyle, inlineAlertStyle, style,
    ];
    SHIFT_EVENTS.forEach((type) => window.addEventListener(type, this.trackShift));
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    SHIFT_EVENTS.forEach((type) => window.removeEventListener(type, this.trackShift));
  }

  // Holding Shift enables a saved endpoint's Save without changes, to resave it.
  trackShift = (event) => {
    this._shift = !!event.shiftKey;
  };

  get saveState() {
    return getSaveState({
      draft: this._draft,
      blocker: this.blocker,
      dirty: this.dirty,
      busy: this.busy,
      shift: this._shift,
    });
  }

  get dirty() {
    return isDirty({ draft: this._draft, config: this._config });
  }

  // Saving locks the screen; only Save stays focusable, in its pending state.
  get busy() {
    return !!this._busy;
  }

  get ready() {
    return !!this._draft && !this.site.loading;
  }

  get blocker() {
    return getSaveBlocker({
      draft: this._draft, preview: this._preview, existing: this.site.endpoints,
    });
  }

  willUpdate(props) {
    if (props.has('site') || props.has('name')) this.load();
    if (!['_draft', '_schemas', '_config'].some((prop) => props.has(prop))) return;
    const draft = this._draft;
    this._preview = draft
      ? this._sdlModule.buildSdl({ schemaIds: draft.schemas, schemas: this._schemas })
      : undefined;
    this._options = draft
      ? getSchemaOptions({
        draft, schemas: this._schemas, saved: draft.isNew ? undefined : this._config?.schemas,
      })
      : [];
  }

  navigate(route) {
    this.dispatchEvent(new CustomEvent('route-change', { detail: { route, replace: true } }));
  }

  async confirm(request) {
    await import('../shared/confirm/confirm.js');
    return this.shadowRoot.querySelector('gql-confirm').ask(request);
  }

  async load() {
    const { org, site } = this.site;
    const key = `${org}/${site}/${this.name}`;
    if (key === this._key) return;
    this._key = key;
    this._config = undefined;
    this._draft = undefined;
    this._filter = 'all';
    this._query = '';
    const [result, loaded, sdlModule] = await Promise.all([
      this.isNew ? {} : core.loadEndpoint({ org, site, name: this.name }),
      core.loadSchemas({ org, site }),
      import('../../core/sdl.js'),
    ]);
    // A site that turns out missing or failing replaces the screen, which then reports nothing.
    if (key !== this._key || !this.isConnected) return;
    const failed = [result, loaded].find(({ error }) => error);
    if (failed) {
      showToast({ text: failed.error, variant: VARIANT_ERROR });
      this.navigate({ org, site });
      return;
    }
    this._sdlModule = sdlModule;
    this._schemas = loaded.schemas;
    this._config = result.config;
    this._draft = createDraft({ config: result.config, name: this.name });
  }

  async confirmLeave() {
    if (!this.dirty) return true;
    return this.confirm({
      title: 'Discard unsaved changes?',
      body: html`<p>Your changes to <strong>${this._draft.name}</strong> have not been saved.
        Leaving this page discards them.</p>`,
      confirmLabel: 'Discard',
      negative: true,
    });
  }

  discard() {
    const { org, site } = this.site;
    if (this._draft.isNew) this.navigate({ org, site });
    else this._draft = createDraft({ config: this._config });
  }

  async save() {
    const { org, site, canWrite } = this.site;
    const draft = this._draft;
    if (!canWrite || !this.saveState.canSave) return;
    this._busy = true;
    // Saving reloads the schemas, so the preview follows them even when the save fails.
    const result = await core.saveEndpoint({ org, site, config: draft });
    this._busy = undefined;
    this._schemas = result.schemas ?? this._schemas;
    if (result.error) {
      showToast({ text: result.error, variant: VARIANT_ERROR });
      return;
    }
    const { config } = result;
    if (draft.isNew) {
      const endpoints = [...this.site.endpoints, config.name].sort();
      this.dispatchEvent(new CustomEvent('endpoints-change', { detail: { endpoints } }));
    }
    this._config = config;
    this._draft = createDraft({ config });
    showToast({ text: endpointSaved(config.name) });
    // A new endpoint stays open as a saved one.
    if (draft.isNew) this.navigate({ org, site, endpoint: config.name });
  }

  renderActions() {
    const draft = this._draft;
    if (!this.site.canWrite) return nothing;
    const { busy } = this;
    const {
      canSave, pending, resave, hint,
    } = this.saveState;
    let saveTitle = nothing;
    if (resave) saveTitle = RESAVE_TITLE;
    else if (!pending && !busy) saveTitle = HOLD_SHIFT_TITLE;
    return html`
      ${hint ? html`<span class="hint" title=${hint}>${hint}</span>` : nothing}
      <button type="button" class="nx-action-btn discard" ?disabled=${!pending || busy}
        @click=${this.discard}>${draft.isNew ? 'Cancel' : 'Discard'}</button>
      <button type="button" class="nx-btn-accent save" ?disabled=${!canSave && !busy}
        title=${saveTitle} aria-disabled=${busy ? 'true' : nothing}
        aria-busy=${busy ? 'true' : nothing}
        @click=${this.save}><span class="save-label">Save</span>${busy ? html`
          <svg class="spinner" role="progressbar" aria-label="Saving" viewBox="0 0 18 18">
            <circle class="track" cx="9" cy="9" r="8"></circle>
            <circle class="arc" cx="9" cy="9" r="8" pathLength="100"></circle>
          </svg>` : nothing}</button>`;
  }

  // As the Schema Editor's: a dot and "Unsaved changes" beside the title.
  renderStatus() {
    const unsaved = this.site.canWrite && !this._draft.isNew && this.saveState.pending;
    return html`
      <span class="status" role="status">${unsaved ? html`
        <span class="dot" aria-hidden="true"></span>
        <span class="status-text">Unsaved changes</span>` : nothing}</span>`;
  }

  // As browse's "Group by type": off shows all schemas. Its count follows the check boxes;
  // read-only shows the endpoint's schemas only.
  renderFilter() {
    if (!this.site.canWrite) return nothing;
    const count = getIncludedOptions(this._options).length;
    return html`
      <nx-switch label="Included only (${count})" .checked=${this._filter === 'included'}
        @change=${({ detail }) => { this._filter = detail.checked ? 'included' : 'all'; }}>
      </nx-switch>`;
  }

  // Centered in the bar, as on the endpoint list; there once the site has schemas.
  renderSearch() {
    if (!this._options?.length) return undefined;
    return html`
      <nx-search variant="field" size="m" placeholder="Search schemas" label="Search schemas"
        .value=${this._query}
        @input=${({ target }) => { this._query = target.value ?? ''; }}></nx-search>`;
  }

  renderBar() {
    const { org, site } = this.site;
    const loaded = this.ready;
    return renderHeader({
      org,
      site,
      endpoint: this.name,
      onChangeSite: () => this.dispatchEvent(new Event('change-site')),
      status: loaded ? this.renderStatus() : undefined,
      search: loaded ? this.renderSearch() : undefined,
      controls: loaded && this._options.length ? this.renderFilter() : undefined,
      end: loaded && this.site.canWrite ? this.renderActions() : undefined,
      locked: this.busy,
    });
  }

  renderPanel() {
    const { canWrite } = this.site;
    return html`
      <gql-schemas-panel .options=${this._options}
        ?readonly=${!canWrite}
        filter=${this._filter} query=${this._query}
        schemaEditorHref=${getSchemaEditorHref({ ...this.site, origin: 'https://da.live' })}
        @schemas-select=${this.handleSelect}
        @filter-change=${({ detail }) => { this._filter = detail.value; }}>
      </gql-schemas-panel>`;
  }

  handleSelect({ detail }) {
    this._draft = selectSchemas({ draft: this._draft, ...detail });
  }

  renderContent() {
    if (!this.ready) {
      const readonly = !this.site.loading && !this.site.canWrite;
      return html`
        ${readonly ? renderReadOnlyAlert() : nothing}
        <gql-schemas-panel loading ?readonly=${readonly}></gql-schemas-panel>`;
    }
    return html`
      ${this.site.canWrite ? nothing : renderReadOnlyAlert()}
      ${this.renderPanel()}`;
  }

  render() {
    return html`
      ${this.renderBar()}
      <div class="content" ?inert=${this.busy}>
        <section class="browse" aria-label="Schemas">${this.renderContent()}</section>
      </div>
      <gql-confirm></gql-confirm>`;
  }
}

customElements.define(EL_NAME, EndpointScreen);
