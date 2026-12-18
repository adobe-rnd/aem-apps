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
 * <sc-form>: the record's form is Experience Workspace's own: da-live's <ew-form-fields>
 * (blocks/form/views/editor.js), loaded from da.live as Studio loads nx2, on Studio's SDK
 * engine. It wires the element as EW's <ew-form-editor> does: the engine, its state after
 * every change, the selection (`nav`, a counter so the same field can be selected again) and
 * the site's asset sources (EW's, on Studio's token: sources.js) and the origin media bus
 * images preview from. Saving stays Studio's (core/session/store.js listens to the same
 * engine). Studio's own fields (a reference's picker with Open) come in through
 * <sc-form-fields>, EW's element extended (form-fields.js).
 *
 * `engine`: the record's SDK engine; `doc`: { org, site, path }; `fields`: the model's annotated
 * fields (core/model/annotations.js); `onOpen`: (path) => open a referenced record; `images`: the
 * image sources (ui/form/image-source.js imageSource); `schemaName`: the record's model;
 * `loadTaxonomy`: (sheet path) => its rows; `fragments`: the fragment fields' pointer patterns;
 * `chooseFragment`: (label) => the chosen fragment's path, or null. Fires `select` ({ pointer,
 * origin }) when a field is selected. `refresh()` after the engine changed; `select(pointer)` to go
 * to a field; `reveal(pointer)` to go to it and focus it (the Outline's jump).
 */
import { LitElement, html, nothing } from 'da-lit';
import { NAV_ORIGIN } from './ew.js';
import assetSources from './sources.js';
import './form-fields.js';
import { publishedRecords, referenceChoices } from '../../adapters/site-data.js';

/**
 * The origin a media bus path (./media_…) previews from: the site's public aem.page. EW's form
 * uses the site's preview.da.live after setting its cookie, which its gimme_cookie endpoints
 * allow from da.live only (they answer CORS with *, so no credentials from Studio's frame).
 */
const previewOrigin = ({ org, site }) => `https://main--${site}--${org}.aem.page`;

class ScForm extends LitElement {
  static properties = {
    engine: { attribute: false },
    doc: { attribute: false },
    fields: { attribute: false },
    onOpen: { attribute: false },
    images: { attribute: false },
    schemaName: { attribute: false },
    loadTaxonomy: { attribute: false },
    fragments: { attribute: false },
    chooseFragment: { attribute: false },
    compact: { type: Boolean },
    _state: { state: true },
    _choices: { state: true },
    _taxonomies: { state: true },
    _records: { state: true },
    _nav: { state: true },
    _sources: { state: true },
  };

  // the form's fields are EW's, in its own shadow root: this element adds none of its own
  createRenderRoot() { return this; }

  willUpdate(changed) {
    if (changed.has('engine') && this.engine) {
      this._state = this.engine.getState();
      this._nav = { pointer: '/data', origin: null, seq: 0 };
    }
    if ((changed.has('doc') || changed.has('images')) && this.doc && this.images) {
      this._sources = assetSources(this.doc, this.images);
    }
    if ((changed.has('doc') || changed.has('fields')) && this.doc && this.fields) {
      this.loadChoices();
      this.loadTags();
      if (this.fields.some((f) => f.unique)) {
        publishedRecords(this.doc).then((all) => { this._records = all; });
      }
    }
  }

  /** Each tag field's taxonomy sheet, once per form. */
  async loadTags() {
    const tags = this.fields.filter((f) => f.kind === 'tags');
    if (!tags.length || !this.loadTaxonomy) return;
    const sheets = await Promise.all(tags.map((f) => this.loadTaxonomy(f.taxonomy)));
    this._taxonomies = new Map(tags.map((f, i) => [f, sheets[i]]));
  }

  /** Each reference field's records, once per form. */
  async loadChoices() {
    const refs = this.fields.filter((f) => f.kind === 'reference');
    const lists = await Promise.all(refs.map((f) => referenceChoices(this.doc, f)));
    this._choices = new Map(refs.map((f, i) => [f, lists[i]]));
  }

  /** The engine changed (a field, undo, a value typed in the app): draw its new state. */
  refresh() {
    if (this.engine) this._state = this.engine.getState();
  }

  /** Selects a field, as EW's Outline does. */
  select(pointer, origin = NAV_ORIGIN.OUTLINE) {
    if (!pointer) return;
    this._nav = { pointer, origin, seq: (this._nav?.seq ?? 0) + 1 };
    this.dispatchEvent(new CustomEvent('select', { bubbles: true, detail: { pointer, origin } }));
  }

  /**
   * Goes to a field and focuses it, as Studio's Outline did: EW's form scrolls only to a field
   * out of view and marks only groups, so a field already on screen showed nothing.
   */
  async reveal(pointer) {
    this.select(pointer);
    const fields = this.querySelector('sc-form-fields');
    await fields?.updateComplete;
    const el = fields?.shadowRoot?.querySelector(`[data-pointer="${CSS.escape(pointer)}"]`);
    el?.scrollIntoView({ block: 'center' });
    el?.focus?.(); // EW's fields focus their own input
  }

  render() {
    if (!this.engine || !this._state) return nothing;
    return html`<sc-form-fields
      .editor=${this.engine}
      .state=${this._state}
      .nav=${this._nav}
      .onSelect=${(pointer, origin) => this.select(pointer, origin)}
      .assetSources=${this._sources}
      .previewOrigin=${this.doc ? previewOrigin(this.doc) : undefined}
      .fields=${this.fields}
      .choices=${this._choices}
      .onOpen=${this.onOpen}
      .images=${this.images}
      .taxonomies=${this._taxonomies}
      .records=${this._records}
      .schemaName=${this.schemaName}
      .path=${this.doc?.path}
      .fragments=${this.fragments}
      .chooseFragment=${this.chooseFragment}
      ?compact=${this.compact}
    ></sc-form-fields>`;
  }
}

if (!customElements.get('sc-form')) customElements.define('sc-form', ScForm);
