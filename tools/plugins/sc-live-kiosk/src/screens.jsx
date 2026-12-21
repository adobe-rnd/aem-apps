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
import { useState } from 'react';
import { imageSrc, money } from './record.js';
import { roastLink } from './route.js';

/**
 * The kiosk's screens. Demo only: the basket changes nothing outside the screen and no order is
 * ever submitted.
 *
 * `data-sc-path` marks the element that shows a record, `data-sc-pointer` the elements that show
 * one of its fields. They cost nothing in production; in the editor's preview they let the
 * author click a field on the page to find it in the form (see `preview.js`).
 */

const MAX_QTY = 9;

function Chrome({ back = false, children }) {
  return (
    <>
      <p className="demo-banner">Demo kiosk · no payments or orders</p>
      <header className="bar">
        <a className="logo" href="#/">
          <img src="./img/logo.svg" alt="Fréscopa, back to the menu" width="200" height="48" />
        </a>
        {back && <a className="pill" href="#/">← Menu</a>}
      </header>
      {children}
    </>
  );
}

function MenuRow({ item }) {
  const src = imageSrc(item.image, 480);
  return (
    <li data-sc-path={item.path}>
      <a href={roastLink(item.path)}>
        {src
          ? <img src={src} alt="" width="160" height="160" loading="lazy" decoding="async" />
          : <span className="thumb-empty" aria-hidden="true" />}
        <span className="row-text">
          <span className="row-name">{item.name || 'Untitled roast'}</span>
          <span className="row-meta">{[item.origin, item.roastLevel].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="row-price">
          {typeof item.price === 'number' ? money(item.price) : ''}
          {item.bagSize && <small>{item.bagSize}</small>}
        </span>
      </a>
    </li>
  );
}

/** The menu: every roast in the site's list. */
export function Menu({ items }) {
  return (
    <Chrome>
      <section className="menu" aria-labelledby="menu-title">
        <h1 id="menu-title">Today’s roasts</h1>
        {items.length
          ? <ul className="roasts">{items.map((item) => <MenuRow key={item.path} item={item} />)}</ul>
          : <p className="empty">No roasts on the menu yet.</p>}
      </section>
    </Chrome>
  );
}

function Stepper({ qty, onQty }) {
  return (
    <div className="stepper" role="group" aria-label="Quantity">
      <button type="button" aria-label="One less" disabled={qty <= 1} onClick={() => onQty(qty - 1)}>−</button>
      <output aria-live="polite">{qty}</output>
      <button type="button" aria-label="One more" disabled={qty >= MAX_QTY} onClick={() => onQty(qty + 1)}>+</button>
    </div>
  );
}

/**
 * One roast.
 * @param {{ path: string, product: ReturnType<import('./record.js').toProduct> }} props
 */
export function Product({ path, product }) {
  const [qty, setQty] = useState(1);
  const onQty = (n) => setQty(Math.min(MAX_QTY, Math.max(1, n)));
  const facts = [
    product.origin && <span key="origin" data-sc-pointer="/origin">{product.origin}</span>,
    product.roastLevel && <span key="roast" data-sc-pointer="/roastLevel">{product.roastLevel} roast</span>,
  ].filter(Boolean);
  const forSale = product.price !== null;
  return (
    <Chrome back>
      <article className="product" data-sc-path={path}>
        {product.image
          ? <img className="hero" data-sc-pointer="/image" src={product.image} alt={product.imageAlt} decoding="async" />
          : <div className="hero empty" data-sc-pointer="/image" role="img" aria-label="No photo yet" />}
        <div className="product-body">
          <h1 data-sc-pointer="/name">{product.name || 'Untitled roast'}</h1>
          {facts.length > 0 && (
            <p className="facts">{facts.flatMap((fact, i) => (i ? [' · ', fact] : [fact]))}</p>
          )}
          {product.notes.length > 0 && (
            <ul className="notes" data-sc-pointer="/tastingNotes" aria-label="Tasting notes">
              {product.notes.map((note) => (
                <li key={note.index} data-sc-pointer={`/tastingNotes/${note.index}`}>{note.text}</li>
              ))}
            </ul>
          )}
          {product.description && <p className="desc" data-sc-pointer="/description">{product.description}</p>}
          <div className="buy">
            <p className="price">
              <strong data-sc-pointer="/price">{forSale ? money(product.price) : 'Price soon'}</strong>
              {product.bagSize && <span data-sc-pointer="/bagSize">{product.bagSize} bag</span>}
            </p>
            <Stepper qty={qty} onQty={onQty} />
            <button type="button" className="primary" disabled={!forSale}>
              {forSale ? `Add to order · ${money(product.price * qty)}` : 'Not for sale yet'}
            </button>
          </div>
        </div>
      </article>
    </Chrome>
  );
}

/** A roast path with no published record. */
export function Missing() {
  return (
    <Chrome back>
      <section className="notice">
        <h1>This roast isn’t on the menu</h1>
        <p>It may have been removed, or not be published yet.</p>
        <a className="primary" href="#/">See today’s roasts</a>
      </section>
    </Chrome>
  );
}

/** Content that could not be loaded. */
export function LoadError({ onRetry }) {
  return (
    <Chrome>
      <section className="notice">
        <h1>The menu didn’t load</h1>
        <p>Check the connection, then try again.</p>
        <button type="button" className="primary" onClick={onRetry}>Try again</button>
      </section>
    </Chrome>
  );
}
