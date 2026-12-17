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
/* eslint-disable import/no-unresolved, import/prefer-default-export */
import { html, nothing } from 'da-lit';
import { money } from '../content/record.js';

/**
 * The record as a card in the phone app: compact, image first, one action.
 * Demo only: the button orders nothing.
 * @param {object} opts
 * @param {ReturnType<import('../content/record.js').toProduct>} opts.product
 * @param {string} opts.siteLabel
 */
export function mobileCard({ product, siteLabel }) {
  const image = product.image
    ? html`<img class="card-image" src=${product.image} alt=${product.imageAlt} decoding="async">`
    : html`<div class="card-image placeholder" role="img" aria-label="No image yet"></div>`;
  return html`
    <div class="phone-bar">
      <img class="logo" src="./img/logo.svg" alt="Fréscopa" width="200" height="48">
    </div>
    <article class="card">
      ${image}
      <div class="card-body">
        ${product.subtitle ? html`<p class="eyebrow">${product.subtitle}</p>` : nothing}
        <h1>${product.name}</h1>
        ${product.notes.length
    ? html`<ul class="notes">${product.notes.map((note) => html`<li>${note}</li>`)}</ul>`
    : nothing}
        ${product.description ? html`<p class="desc">${product.description}</p>` : nothing}
        <div class="card-buy">
          <p class="card-price">${product.price === null ? 'No price yet' : money(product.price)}
            ${product.bagSize ? html`<span>${product.bagSize}</span>` : nothing}</p>
          <button type="button" class="card-add" ?disabled=${product.price === null}>Add</button>
        </div>
      </div>
    </article>
    <p class="site-pill">${siteLabel} · demo app</p>`;
}
