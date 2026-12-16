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
// templates/blocks/da-form: reading a record back from the page Edge Delivery renders for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { readRecord, linkedBlocks, formValue } from '../../../../../tools/apps/sc-studio/templates/blocks/da-form/sc-record.js';

const row = (key, value) => `<div><div><h3>${key}</h3></div><div>${value}</div></div>`;
const list = (...items) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;

// As aem.page renders a channel doc with an object (cta) and a list of objects (stats), wrappers
// included
const APP = `<main><div class="section">
  <div class="da-form-wrapper"><div class="da-form">${row('x-schema-name', 'channel-app')}${row('title', 'App version: Help desk')}</div></div>
  <div class="channel-app-wrapper"><div class="channel-app">
    ${row('title', 'App version: Help desk')}
    ${row('order', list('hp-hero', 'hp-stats'))}
    ${row('hp-hero-image', 'https://example.com/hero.jpg')}
    ${row('hp-hero-cta', 'self://#hp-hero-cta-1')}
    ${row('hp-stats-items', list('self://#hp-stats-items-2', 'self://#hp-stats-items-3'))}
  </div></div>
  <div class="hp-hero-cta-wrapper"><div class="hp-hero-cta hp-hero-cta-1">${row('label', 'Try for free')}${row('url', 'https://example.com/register')}</div></div>
  <div class="hp-stats-items-wrapper"><div class="hp-stats-items hp-stats-items-2">${row('value', '22K+')}${row('label', 'AI customers')}</div></div>
  <div class="hp-stats-items-wrapper"><div class="hp-stats-items hp-stats-items-3">${row('value', '830M')}${row('label', 'AI interactions')}</div></div>
</div></main>`;

const load = (html) => parseHTML(`<!doctype html><html><body>${html}</body></html>`).document;

test('readRecord resolves objects and lists of objects, and keeps plain lists and strings', () => {
  const doc = load(APP);
  const data = readRecord(doc.querySelector('.channel-app'));
  assert.deepEqual(data, {
    title: 'App version: Help desk',
    order: ['hp-hero', 'hp-stats'],
    'hp-hero-image': 'https://example.com/hero.jpg',
    'hp-hero-cta': { label: 'Try for free', url: 'https://example.com/register' },
    'hp-stats-items': [{ value: '22K+', label: 'AI customers' }, { value: '830M', label: 'AI interactions' }],
  });
});

test('readRecord removes the blocks it read, wrappers included, and leaves the record block', () => {
  const doc = load(APP);
  readRecord(doc.querySelector('.channel-app'));
  assert.equal(doc.querySelectorAll('.hp-hero-cta, .hp-stats-items, .hp-stats-items-wrapper').length, 0);
  assert.ok(doc.querySelector('.channel-app'));
});

test('linkedBlocks finds every block a record links to, and nothing else', () => {
  const doc = load(APP);
  const names = linkedBlocks(doc.querySelector('main')).map((b) => b.className.split(' ')[1]).sort();
  assert.deepEqual(names, ['hp-hero-cta-1', 'hp-stats-items-2', 'hp-stats-items-3']);
});

test('a flat record reads as it is', () => {
  const doc = load(`<main><div><div class="roast">${row('name', 'Morning Ritual')}${row('tastingNotes', list('Caramel', 'Almond'))}${row('price', '16')}</div></div></main>`);
  assert.deepEqual(readRecord(doc.querySelector('.roast')), { name: 'Morning Ritual', tastingNotes: ['Caramel', 'Almond'], price: '16' });
});

test('an image cell gives its src; a link to a missing block gives null; a self-link does not loop', () => {
  const doc = load(`<main><div><div class="loop loop-1">
    ${row('image', '<picture><img src="./media_abc.jpg"></picture>')}
    ${row('missing', 'self://#gone-9')}
    ${row('me', 'self://#loop-1')}
  </div></div></main>`);
  const block = doc.querySelector('.loop');
  const data = readRecord(block);
  assert.equal(data.image, './media_abc.jpg');
  assert.equal(data.missing, null);
  assert.equal(data.me?.me ?? null, null);
});

test('formValue reads the da-form rows', () => {
  const doc = load(APP);
  const form = doc.querySelector('.da-form');
  assert.equal(formValue(form, 'title'), 'App version: Help desk');
  assert.equal(formValue(form, 'x-schema-name'), 'channel-app');
  assert.equal(formValue(form, 'nope'), '');
});
