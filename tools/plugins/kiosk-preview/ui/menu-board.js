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
 * A landscape menu board in the café: the same record as the product screen, read from across
 * the room. Big name and price, the image on one side.
 * @param {object} opts
 * @param {ReturnType<import('../content/record.js').toProduct>} opts.product
 * @param {string} opts.siteLabel
 */
export function menuBoard({ product, siteLabel }) {
  const image = product.image
    ? html`<img class="board-image" src=${product.image} alt=${product.imageAlt} decoding="async">`
    : html`<div class="board-image placeholder" role="img" aria-label="No image yet"></div>`;
  return html`
    <div class="board">
      ${image}
      <div class="board-body">
        <header class="board-head">
          <img class="logo" src="./img/logo.svg" alt="Fréscopa" width="200" height="48">
          <p class="board-kicker">${product.featured ? 'Roast of the week' : 'On the bar today'}</p>
        </header>
        ${product.subtitle ? html`<p class="eyebrow">${product.subtitle}</p>` : nothing}
        <h1>${product.name}</h1>
        ${product.notes.length
    ? html`<p class="board-notes">${product.notes.join(' · ')}</p>`
    : nothing}
        <p class="board-price">
          ${product.price === null ? 'Ask our baristas' : money(product.price)}
          ${product.bagSize ? html`<span>${product.bagSize}</span>` : nothing}
        </p>
      </div>
    </div>
    <p class="site-pill">${siteLabel} · demo menu</p>`;
}
