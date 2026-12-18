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
 * <sc-form-fields>: Experience Workspace's <ew-form-fields>, with Studio's fields where the
 * model asks for them. EW's form draws every field itself; a reference (x-reference) it would
 * draw as a text box, so here it is EW's own picker over the site's records of the schemas it
 * allows, with Open beside it (the record, edited over this one). The rest is EW's.
 *
 * Extends EW's element by its field renderer (_renderPrimitive).
 *
 * An image the model stores on the SDK's shared Image (`$ref` …/schemas/shared/image) is
 * EW's own asset field, with the sources Studio gives it (sources.js). So is a plain text field
 * that holds an image URL (named image, photo…, or an asset by the model's annotation), as older
 * models have: its URL is the field's value, and the alt text field beside it, if any, its alt.
 *
 * The model's other annotations (core/model/annotations.js) come in the same way:
 * - tags (x-taxonomy, a list of strings): the taxonomy sheet's tags as EW's switches;
 * - x-unique: a warning under the field when another published record of the model has the value;
 * - x-translatable: a Translatable badge by the label;
 * - "format": "fragment" (core/model/fragments.js): Choose beside the field, the AEM Apps
 *   fragment picker (ui/form/fragment-picker.js).
 *
 * Adds `fields` (annotatedFields(schema)), `choices` (Map field → [{ value, label }]),
 * `onOpen` (path → open that record), `images` (ui/form/image-source.js imageSource), `taxonomies`
 * (Map tag field → the sheet's rows), `records` (the site's published records, for x-unique),
 * `schemaName` and `path` (this record's), `fragments` (pointer patterns) and
 * `chooseFragment` (label → Promise of the chosen path, or null).
 */
import { html, nothing } from 'da-lit';
import { EwFormFields } from './ew.js';
import isImageField from '../../core/model/assets.js';
import { tagChoices, uniqueClash } from '../../core/model/annotations.js';
import { loadStyle } from '../shared/styles.js';

const style = await loadStyle(import.meta.url);

class ScFormFields extends EwFormFields {
  static properties = {
    fields: { attribute: false },
    choices: { attribute: false },
    onOpen: { attribute: false },
    images: { attribute: false },
    taxonomies: { attribute: false },
    records: { attribute: false },
    schemaName: { attribute: false },
    path: { attribute: false },
    fragments: { attribute: false },
    chooseFragment: { attribute: false },
    compact: { type: Boolean, reflect: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [...this.shadowRoot.adoptedStyleSheets, style];
  }

  isImage(node) {
    const key = node.pointer.split('/').pop();
    return isImageField(key) || this.fields?.some((f) => f.kind === 'asset' && f.pattern.test(node.pointer));
  }

  /** A field's value in the record now, by pointer (/data/…). */
  valueAt(pointer) {
    return pointer.split('/').slice(1)
      .reduce((v, k) => (v == null ? v : v[k]), this.state?.document);
  }

  /** The model's alt text field beside an image URL field (imageAlt, or alt beside src). */
  altPointer(pointer) {
    const byPointer = this.state?.model?.byPointer ?? {};
    return [`${pointer}Alt`, pointer.endsWith('/src') ? `${pointer.slice(0, -4)}/alt` : null]
      .find((a) => a && byPointer[a]);
  }

  /** Saves the image's URL and its alt text, as EW's asset field gives them. */
  onImage(node, field, altPointer) {
    this._mutate((editor) => {
      editor.setField(node.pointer, field.value || undefined);
      if (altPointer) editor.setField(altPointer, field.altText || undefined);
    });
  }

  /**
   * The asset sources for one field: EW's, told the field's image as it is when one is chosen
   * from (EW's own request carries only the asset type). Kept per field, so the widget isn't
   * given new sources on every draw.
   */
  sourcesFor(pointer) {
    if (this._sourcesOf?.base !== this.assetSources) {
      this._sourcesOf = { base: this.assetSources, byField: new Map() };
    }
    const { base, byField } = this._sourcesOf;
    if (!byField.has(pointer)) {
      byField.set(pointer, base?.map((source) => ({
        ...source,
        select: (request) => source.select({ ...request, value: this.valueAt(pointer) }),
      })));
    }
    return byField.get(pointer);
  }

  /** An image URL field (an older model's): EW's own asset field, as the shared Image has it. */
  renderImage(node, hideLabel) {
    const altPointer = this.altPointer(node.pointer);
    return html`<ew-form-asset
      data-pointer=${node.pointer}
      .label=${hideLabel ? '' : node.label ?? ''}
      .required=${!hideLabel && !!node.required}
      .description=${hideLabel ? '' : node.description ?? ''}
      .error=${this._error(node.pointer)}
      .value=${this._primitiveValue(node) || ''}
      .altText=${altPointer ? this.valueAt(altPointer) ?? '' : ''}
      .assetType=${'image'}
      .acceptsAltText=${!!altPointer}
      .sources=${this.sourcesFor(node.pointer)}
      .previewOrigin=${this.previewOrigin}
      ?disabled=${!!node.readonly}
      @change=${(e) => this.onImage(node, e.target, altPointer)}
    ></ew-form-asset>`;
  }

  /** The model's annotated field this node is, of a kind (test), if any. */
  annotation(node, test) {
    return this.fields?.find((f) => test(f) && f.pattern.test(node.pointer));
  }

  reference(node) {
    return this.annotation(node, (f) => f.kind === 'reference');
  }

  // EW's own renderers, overridden: their names are da-live's
  /* eslint-disable no-underscore-dangle */
  _renderArray(node) {
    const field = this.annotation(node, (f) => f.kind === 'tags');
    if (!field) return super._renderArray(node);
    return this.annotate(node, this.renderTags(node, field), false);
  }

  _renderPrimitive(node, options = {}) {
    const text = node?.kind === 'string' && !node.enumValues;
    const hideLabel = options.hideLabel ?? false;
    if (text && this.images && this.isImage(node)) {
      return this.annotate(node, this.renderImage(node, hideLabel), hideLabel);
    }
    const reference = text ? this.reference(node) : null;
    const fragment = text && this.fragments?.some((p) => p.test(node.pointer));
    let out;
    if (reference) out = this.renderReference(node, reference, hideLabel);
    else if (fragment) out = this.renderFragment(node, options);
    else out = super._renderPrimitive(node, options);
    return this.annotate(node, out, hideLabel);
  }

  /**
   * The Translatable badge and the x-unique warning around a field. A field the model marks
   * is always wrapped, so its markup keeps one shape while the author types.
   */
  annotate(node, out, hideLabel) {
    const unique = this.annotation(node, (f) => f.unique);
    const translatable = !hideLabel && this.annotation(node, (f) => f.translatable);
    if (!unique && !translatable) return out;
    const value = this._primitiveValue(node);
    const clash = unique && this.records && typeof value === 'string' ? uniqueClash(this.records, {
      schemaName: this.schemaName, path: this.path, key: unique.key, value,
    }) : null;
    const warning = clash
      ? `${String(value).trim()} is already used by ${clash}. ${node.label ?? 'This field'} must be unique.`
      : '';
    return html`<div class="sc-field">
      ${translatable ? html`<span class="sc-badge">Translatable</span>` : nothing}
      ${out}
      <p class="sc-warning" role="status">${warning}</p>
    </div>`;
  }

  /** A tag field: the taxonomy's tags in its category, each an EW switch. */
  renderTags(node, field) {
    const selected = this.valueAt(node.pointer) ?? [];
    const rows = this.taxonomies?.get(field);
    const choices = rows ? tagChoices(rows, field, selected) : null;
    const error = this._error(node.pointer);
    const where = `${field.taxonomy}${field.category ? ` for ${field.category}` : ''}`;
    const activate = (event) => this._onGroupActivate(node.pointer, event);
    let body = html`<p class="sc-help">Loading tags…</p>`;
    if (choices?.length) {
      body = html`<div class="sc-tags" role="group" aria-label=${node.label ?? 'Tags'}>
        ${choices.map((c) => html`<ew-form-checkbox
          ?checked=${selected.includes(c.value)}
          ?disabled=${!!node.readonly}
          title=${c.value}
          @change=${(e) => this.onTag(node, c.value, e.target.checked)}
        >${c.label}</ew-form-checkbox>`)}
      </div>`;
    } else if (choices) body = html`<p class="sc-help">No tags in ${where}.</p>`;
    return html`<section
      class="form-node${this._activeClass(node.pointer)}${error ? ' has-error' : ''}"
      data-pointer=${node.pointer}
      @click=${activate}
      @focusin=${activate}
    >
      <div class="form-node-header">
        <p class="form-node-title">
          ${node.label}${node.required ? html`<span class="is-required">*</span>` : nothing}
        </p>
      </div>
      ${error ? html`<p class="form-node-error">${error}</p>` : nothing}
      ${!error && node.description ? html`<p class="form-node-description">${node.description}</p>` : nothing}
      ${body}
    </section>`;
  }

  /** A fragment field: EW's text field, with Choose (the AEM Apps fragment picker) beside it. */
  renderFragment(node, options) {
    const label = node.label ?? node.pointer;
    const help = options.hideLabel ? '' : node.description;
    const input = super._renderPrimitive({ ...node, description: undefined }, options);
    return html`
      <div class="sc-row">
        ${input}
        <button type="button" class="sc-open" ?disabled=${!!node.readonly || !this.chooseFragment}
          aria-label=${`Choose: ${label}`} @click=${() => this.onFragment(node, label)}>Choose</button>
      </div>
      ${help ? html`<p class="sc-help">${help}</p>` : nothing}`;
  }
  /* eslint-enable no-underscore-dangle */

  /** Adds or removes one tag. */
  onTag(node, tag, on) {
    const now = this.valueAt(node.pointer) ?? [];
    this._mutate((editor) => {
      if (on && !now.includes(tag)) {
        editor.addItem(node.pointer);
        editor.setField(`${node.pointer}/${now.length}`, tag);
      } else if (!on && now.includes(tag)) {
        editor.removeItem(`${node.pointer}/${now.indexOf(tag)}`);
      }
    });
  }

  async onFragment(node, label) {
    const path = await this.chooseFragment?.(label);
    if (path) this._mutate((editor) => editor.setField(node.pointer, path));
  }

  /** A reference: EW's picker over the site's records of the schemas it allows, with Open. */
  renderReference(node, field, hideLabel) {
    const value = this._primitiveValue(node) || '';
    const choices = this.choices?.get(field);
    const prompt = field.schemas.length ? `Choose a ${field.schemas.join(' or ')}…` : 'Choose a record…';
    // EW's picker takes its options once, when they arrive (it moves them into its <select>):
    // so the list keeps one shape (prompt, the value if it isn't a choice, the choices), and a
    // new picker replaces this one when the choices load
    const unknown = value && !choices?.some((c) => c.value === value);
    const picker = (list) => html`
      <ew-form-picker
        data-pointer=${node.pointer}
        .label=${hideLabel ? '' : node.label ?? ''}
        .required=${!hideLabel && !!node.required}
        .error=${this._error(node.pointer)}
        .value=${value}
        ?disabled=${!!node.readonly}
        @change=${(event) => this._onSelectInput(node, event)}
      >
        <option value="" ?selected=${!value}>${prompt}</option>
        <option value=${unknown ? value : ''} ?hidden=${!unknown} ?selected=${unknown}>${value} (not published, or another schema)</option>
        ${list.map((c) => html`<option value=${c.value} ?selected=${c.value === value}>${c.label}</option>`)}
      </ew-form-picker>`;
    return html`
      <div class="sc-reference">
        <div class="sc-row">
          ${choices ? picker(choices) : html`<div class="sc-loading">${picker([])}</div>`}
          <button type="button" class="sc-open" ?disabled=${!value} title="Open the referenced record"
            @click=${() => this.onOpen?.(value)}>Open</button>
        </div>
        ${!hideLabel && node.description ? html`<p class="sc-help">${node.description}</p>` : nothing}
      </div>`;
  }
}

if (!customElements.get('sc-form-fields')) customElements.define('sc-form-fields', ScFormFields);
