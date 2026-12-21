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
/* eslint-disable import/no-unresolved */
import { LitElement, html, nothing } from 'da-lit';
import { imageSrc, money } from './record.js';

/**
 * The kiosk's screens. Demo only: the basket changes nothing outside the screen and no order is
 * ever submitted.
 *
 * `data-sc-path` marks the element that shows a record, `data-sc-pointer` the elements that show
 * one of its fields. They cost nothing in production; in the editor's preview they let the
 * author click a field on the page to find it in the form (see `preview.js`).
 */

const MAX_QTY = 9;

const logo = html`<a class="logo" href="#/"><img src="./img/logo.svg" alt="Fréscopa, back to the menu" width="200" height="48"></a>`;

const demoBanner = html`<p class="demo-banner">Demo kiosk · no payments or orders</p>`;

const roastLink = (path) => `#/roast${path}`;

function menuRow(item) {
  const src = imageSrc(item.image, 480);
  return html`
    <li data-sc-path=${item.path}>
      <a href=${roastLink(item.path)}>
        ${src
    ? html`<img src=${src} alt="" width="160" height="160" loading="lazy" decoding="async">`
    : html`<span class="thumb-empty" aria-hidden="true"></span>`}
        <span class="row-text">
          <span class="row-name">${item.name || 'Untitled roast'}</span>
          <span class="row-meta">${[item.origin, item.roastLevel].filter(Boolean).join(' · ')}</span>
        </span>
        <span class="row-price">${typeof item.price === 'number' ? money(item.price) : ''}
          ${item.bagSize ? html`<small>${item.bagSize}</small>` : nothing}</span>
      </a>
    </li>`;
}

/** The menu: every roast in the site's list. */
export function menuView(items) {
  return html`
    ${demoBanner}
    <header class="bar">${logo}</header>
    <section class="menu" aria-labelledby="menu-title">
      <h1 id="menu-title">Today’s roasts</h1>
      ${items.length
    ? html`<ul class="roasts">${items.map(menuRow)}</ul>`
    : html`<p class="empty">No roasts on the menu yet.</p>`}
    </section>`;
}

function stepper(qty, onQty) {
  return html`
    <div class="stepper" role="group" aria-label="Quantity">
      <button type="button" aria-label="One less" ?disabled=${qty <= 1} @click=${() => onQty(qty - 1)}>−</button>
      <output aria-live="polite">${qty}</output>
      <button type="button" aria-label="One more" ?disabled=${qty >= MAX_QTY} @click=${() => onQty(qty + 1)}>+</button>
    </div>`;
}

/**
 * One roast.
 * @param {object} opts
 * @param {string} opts.path the record's site path
 * @param {ReturnType<import('./record.js').toProduct>} opts.product
 * @param {number} opts.qty
 * @param {(qty: number) => void} opts.onQty
 */
export function productView({
  path, product, qty, onQty,
}) {
  const setQty = (n) => onQty(Math.min(MAX_QTY, Math.max(1, n)));
  const hero = product.image
    ? html`<img class="hero" data-sc-pointer="/image" src=${product.image} alt=${product.imageAlt} decoding="async">`
    : html`<div class="hero empty" data-sc-pointer="/image" role="img" aria-label="No photo yet"></div>`;
  const facts = [
    product.origin && html`<span data-sc-pointer="/origin">${product.origin}</span>`,
    product.roastLevel && html`<span data-sc-pointer="/roastLevel">${product.roastLevel} roast</span>`,
  ].filter(Boolean);
  return html`
    ${demoBanner}
    <header class="bar">${logo}<a class="pill" href="#/">← Menu</a></header>
    <article class="product" data-sc-path=${path}>
      ${hero}
      <div class="product-body">
        <h1 data-sc-pointer="/name">${product.name || 'Untitled roast'}</h1>
        ${facts.length ? html`<p class="facts">${facts.map((fact, i) => html`${i ? ' · ' : ''}${fact}`)}</p>` : nothing}
        ${product.notes.length ? html`
          <ul class="notes" data-sc-pointer="/tastingNotes" aria-label="Tasting notes">
            ${product.notes.map((note, i) => html`<li data-sc-pointer=${`/tastingNotes/${i}`}>${note}</li>`)}
          </ul>` : nothing}
        ${product.description ? html`<p class="desc" data-sc-pointer="/description">${product.description}</p>` : nothing}
        <div class="buy">
          <p class="price">
            <strong data-sc-pointer="/price">${product.price === null ? 'Price soon' : money(product.price)}</strong>
            ${product.bagSize ? html`<span data-sc-pointer="/bagSize">${product.bagSize} bag</span>` : nothing}
          </p>
          ${stepper(qty, setQty)}
          <button type="button" class="primary" ?disabled=${product.price === null}>
            ${product.price === null ? 'Not for sale yet' : `Add to order · ${money(product.price * qty)}`}
          </button>
        </div>
      </div>
    </article>`;
}

/** A roast path with no published record. */
export function missingView() {
  return html`
    ${demoBanner}
    <header class="bar">${logo}<a class="pill" href="#/">← Menu</a></header>
    <section class="notice">
      <h1>This roast isn’t on the menu yet</h1>
      <p>It appears here once it’s published.</p>
      <a class="primary" href="#/">See today’s roasts</a>
    </section>`;
}

/** Content that could not be loaded. */
export function errorView(retry) {
  return html`
    ${demoBanner}
    <header class="bar">${logo}</header>
    <section class="notice">
      <h1>The menu didn’t load</h1>
      <p>Check the connection, then try again.</p>
      <button type="button" class="primary" @click=${retry}>Try again</button>
    </section>`;
}

/** Shows the screens. The shared lit bundle has no `render()`, so a light-DOM element does it. */
class KioskScreen extends LitElement {
  static properties = { view: { attribute: false } };

  createRenderRoot() { return this; }

  render() { return this.view; }
}
if (!customElements.get('fc-screen')) customElements.define('fc-screen', KioskScreen);

/** Mounts the screen in `root`; returns `show(view)`, which resolves once `view` is rendered. */
export function mount(root) {
  const screen = document.createElement('fc-screen');
  root.replaceChildren(screen);
  return (view) => {
    screen.view = view;
    return screen.updateComplete;
  };
}
