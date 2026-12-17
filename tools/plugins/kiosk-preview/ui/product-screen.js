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
import { html, nothing } from 'da-lit';
import { money } from '../content/record.js';

/**
 * The kiosk's product screen for one record. Demo only: the stepper and the add button change
 * nothing outside this screen, and no order is ever submitted.
 */

const MAX_QTY = 9;

function stepper(qty, onQty) {
  return html`
    <div class="stepper" role="group" aria-label="Quantity">
      <button type="button" aria-label="One less" ?disabled=${qty <= 1} @click=${() => onQty(qty - 1)}>−</button>
      <output aria-live="polite">${qty}</output>
      <button type="button" aria-label="One more" ?disabled=${qty >= MAX_QTY} @click=${() => onQty(qty + 1)}>+</button>
    </div>`;
}

/**
 * @param {object} opts
 * @param {ReturnType<import('../content/record.js').toProduct>} opts.product
 * @param {number} opts.qty
 * @param {(qty: number) => void} opts.onQty
 * @param {string} opts.siteLabel `org/site · where the content comes from`, for the status pill
 */
export function productScreen({
  product, qty, onQty, siteLabel,
}) {
  const setQty = (n) => onQty(Math.min(MAX_QTY, Math.max(1, n)));
  const total = product.price === null ? '' : ` · ${money(product.price * qty)}`;
  const hero = product.image
    ? html`<img class="hero" src=${product.image} alt=${product.imageAlt} decoding="async">`
    : html`<div class="hero placeholder" role="img" aria-label="No image yet"></div>`;
  const notes = product.notes.length
    ? html`<ul class="notes">${product.notes.map((note) => html`<li>${note}</li>`)}</ul>`
    : nothing;
  return html`
    <section class="kiosk" aria-label="Kiosk preview">
      <p class="demo-banner">Demo · no payments or orders · preview SC content</p>
      <div class="kiosk-bar">
        <img class="logo" src="./img/logo.svg" alt="Fréscopa" width="200" height="48">
        <button type="button" class="ghost" disabled>Start over</button>
      </div>
      <button type="button" class="back" disabled>← Back to menu</button>
      ${hero}
      <div class="product-body">
        ${product.subtitle ? html`<p class="eyebrow">${product.subtitle}</p>` : nothing}
        <h1>${product.name}</h1>
        ${notes}
        ${product.description ? html`<p class="desc">${product.description}</p>` : nothing}
        <p class="stock"><span class="dot" aria-hidden="true"></span>
          SC roast${product.bagSize ? ` · ${product.bagSize}` : ''} · demo basket only</p>
        <div class="buy">
          ${stepper(qty, setQty)}
          <button type="button" class="primary" ?disabled=${product.price === null}>
            ${product.price === null ? 'No price yet' : `Add to order${total}`}
          </button>
        </div>
        <p class="fine">Story and price from SC · no order will be submitted</p>
      </div>
      <p class="site-pill">${siteLabel} · demo catalogue</p>
    </section>`;
}

/** Shown before the first record arrives, or when the record has no name yet. */
export function emptyScreen(message) {
  return html`<section class="kiosk kiosk-empty" aria-label="Kiosk preview"><p>${message}</p></section>`;
}
