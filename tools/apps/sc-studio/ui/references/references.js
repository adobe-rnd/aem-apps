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
 * Record mode's References view (a tool panel view), as the Content Fragment editor's: the
 * records that use this one ("Used by": what a change here reaches, such as the drugs that show
 * an ISI) and the records it uses. Read from the site's index on both tiers, so a record shows
 * up once it has been previewed or published.
 *
 * <sc-references>: `rows` is { usedBy, uses } (core/model/record-helpers.js `references`), or
 * null while loading; `hrefOf(path)` is a record's address in Studio.
 */
import { LitElement, html, nothing } from 'da-lit';
import { loadStyle } from '../shared/styles.js';
import { studioRecordUrl } from '../../adapters/shell.js';
import { tierIndex } from '../../adapters/site-data.js';
import { references } from '../../core/model/record-helpers.js';

const style = await loadStyle(import.meta.url);

class ScReferences extends LitElement {
  static properties = {
    rows: { attribute: false },
    hrefOf: { attribute: false },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
  }

  list(rows, empty) {
    if (!rows.length) return html`<p class="info-note">${empty}</p>`;
    return html`<ul class="ref-list">${rows.map((r) => html`<li>
      <a href=${this.hrefOf?.(r.path) ?? nothing} target="_top" title=${r.path}>${r.name}</a>
      <span class="ref-model">${r.model}</span>
    </li>`)}</ul>`;
  }

  render() {
    if (!this.rows) return html`<p class="info-note">Loading…</p>`;
    const { usedBy, uses } = this.rows;
    return html`
      <h3 class="ref-head">Used by (${usedBy.length})</h3>
      <p class="info-note">A change here reaches these records when they show this one.</p>
      ${this.list(usedBy, 'No other record uses this one.')}
      <h3 class="ref-head">Uses (${uses.length})</h3>
      ${this.list(uses, 'This record uses no other record.')}
      <p class="info-note">From the site's index: records appear once previewed or published.</p>`;
  }
}

if (!customElements.get('sc-references')) customElements.define('sc-references', ScReferences);

/**
 * @param {object} o
 * @param {{ org: string, site: string, path: string }} o.doc
 * @param {() => object} o.draft the record's data as it is now
 * @returns {{ render: (container: HTMLElement) => Promise<void> }}
 */
export default function startReferences({ doc, draft }) {
  const { org, site, path } = doc;

  /** Draws the view into the tool panel's container, each time it is shown. */
  async function render(container) {
    let view = container.querySelector('sc-references');
    if (!view) {
      view = Object.assign(document.createElement('sc-references'), {
        hrefOf: (p) => studioRecordUrl(org, site, p),
      });
      container.replaceChildren(view);
    }
    view.rows = null;
    const [preview, live] = await Promise.all(['preview', 'live'].map((tier) => tierIndex({ org, site }, tier)));
    view.rows = references([...preview, ...live], path, draft());
  }

  return { render };
}
