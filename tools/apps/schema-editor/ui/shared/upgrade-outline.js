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
import { shared, loadStyle } from './styles.js';

const style = await loadStyle(import.meta.url);

/** Fields listed under a node before the rest are counted. */
const SHOWN = 3;

const row = (label, added = false) => html`
  <span class="row ${added ? 'is-added' : ''}">
    <span class="row-label">${label}</span>
    ${added ? html`<span class="badge">Added</span>` : nothing}
  </span>`;

function children(entries) {
  if (!entries.length) return nothing;
  const more = entries.length - SHOWN;
  return html`<ul>
    ${entries.slice(0, SHOWN).map((entry) => html`<li>${row(entry)}</li>`)}
    ${more > 0 ? html`<li class="more">${more} more ${more === 1 ? 'field' : 'fields'}</li>` : nothing}
  </ul>`;
}

const card = (id, title, caption, tree, className = '') => html`
  <section class="card ${className}" aria-labelledby=${id}>
    <header>
      <h3 id=${id}>${title}</h3>
      <span class="caption">${caption}</span>
    </header>
    <ul class="tree">${tree}</ul>
  </section>`;

/** A schema's structure before and after its upgrade; `outline` is `upgradeOutline(model)`. */
class SeUpgradeOutline extends LitElement {
  static properties = { outline: { attribute: false } };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [shared, style];
  }

  render() {
    if (!this.outline) return nothing;
    const { root, metadata, data } = this.outline;
    return html`
      ${card('before', 'Before', 'Fields at the root', html`
        <li>${row(root)}${children(data.fields)}</li>`)}
      ${card('after', 'After', 'Metadata and Data at the root', html`
        <li>${row(root)}<ul>
          <li>${row(metadata.label, true)}${children(metadata.fields)}</li>
          <li>${row(data.label, true)}${children(data.fields)}</li>
        </ul></li>`, 'is-after')}
    `;
  }
}

if (!customElements.get('se-upgrade-outline')) {
  customElements.define('se-upgrade-outline', SeUpgradeOutline);
}
