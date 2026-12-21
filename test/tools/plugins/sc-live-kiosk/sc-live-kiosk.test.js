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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createContent } from '../../../../tools/plugins/sc-live-kiosk/src/content.js';
import { toListItem, toProduct } from '../../../../tools/plugins/sc-live-kiosk/src/record.js';
import { roastLink, route } from '../../../../tools/plugins/sc-live-kiosk/src/route.js';
import { closestPointer, listWithDraft, sdkUrl } from '../../../../tools/plugins/sc-live-kiosk/src/preview.js';

const ROOT = 'https://cdn.example';
const decaf = { name: 'Atelier Decaf', price: 18, origin: 'Huila' };

function fakeFetch(docs) {
  const calls = [];
  const fetchJson = async (url) => {
    calls.push(url);
    if (docs[url] instanceof Error) throw docs[url];
    return docs[url] ?? null;
  };
  return { calls, fetchJson };
}

describe('website record mapping', () => {
  it('maps an incomplete draft without failing', () => {
    const product = toProduct({ name: ' Decaf ', price: -1, tastingNotes: ['Cocoa', ' ', 3] });
    assert.equal(product.name, 'Decaf');
    assert.equal(product.price, null);
    assert.deepEqual(product.notes, ['Cocoa']);
    assert.equal(product.image, '');
    assert.equal(toProduct(null).name, '');
  });

  it('resizes AEM media and drops non-https images', () => {
    const media = 'https://main--x--y.aem.live/media/media_1a2b.jpg';
    assert.match(toProduct({ image: media }).image, /width=1200&format=webply&optimize=medium$/);
    assert.equal(toProduct({ image: 'http://example.com/a.jpg' }).image, '');
  });

  it('builds a menu row from a full record', () => {
    assert.deepEqual(toListItem('/roasts/decaf', decaf), {
      path: '/roasts/decaf', name: 'Atelier Decaf', origin: 'Huila', roastLevel: '', price: 18, bagSize: '', image: '', imageAlt: '',
    });
  });
});

describe('website routes', () => {
  it('reads the menu and roast routes from the hash', () => {
    assert.deepEqual(route(''), { view: 'menu' });
    assert.deepEqual(route('#/roast'), { view: 'menu' });
    assert.deepEqual(route('#/roast/roasts/morning%20ritual'), { view: 'product', path: '/roasts/morning ritual' });
  });
});

describe('website content', () => {
  it('shows the menu for a malformed hash, and encodes roast links', () => {
    assert.deepEqual(route('#/roast/%E0%A4%A'), { view: 'menu' });
    assert.equal(roastLink('/roasts/café #1'), '#/roast/roasts/caf%C3%A9%20%231');
    assert.deepEqual(route(roastLink('/roasts/café #1')), { view: 'product', path: '/roasts/café #1' });
  });

  it('reads the published list and records', async () => {
    const { fetchJson } = fakeFetch({
      [`${ROOT}/query-index.json`]: { data: [{ path: '/roasts/decaf' }] },
      [`${ROOT}/roasts/decaf.json`]: { data: decaf },
    });
    const content = createContent({ root: ROOT, fetchJson });
    assert.deepEqual(await content.list(), [{ path: '/roasts/decaf' }]);
    assert.deepEqual(await content.record('/roasts/decaf'), decaf);
    assert.equal(await content.record('/roasts/new'), null);
  });

  it('retries a record that failed to load', async () => {
    const docs = { [`${ROOT}/roasts/decaf.json`]: new Error('offline') };
    const { calls, fetchJson } = fakeFetch(docs);
    const content = createContent({ root: ROOT, fetchJson });
    await assert.rejects(content.record('/roasts/decaf'));
    docs[`${ROOT}/roasts/decaf.json`] = { data: decaf };
    assert.deepEqual(await content.record('/roasts/decaf'), decaf);
    assert.equal(calls.length, 2);
  });

  it('puts a source in front of the published content and follows its changes', async () => {
    const { fetchJson } = fakeFetch({ [`${ROOT}/query-index.json`]: { data: [{ path: '/a' }] } });
    const content = createContent({ root: ROOT, fetchJson });
    let changes = 0;
    content.onChange(() => { changes += 1; });
    let notifySource;
    content.use({
      record: (path) => (path === '/draft' ? { name: 'Draft' } : undefined),
      list: (items) => [...items, { path: '/draft' }],
      subscribe: (onChange) => { notifySource = onChange; return () => {}; },
    });
    assert.deepEqual(await content.record('/draft'), { name: 'Draft' });
    assert.deepEqual(await content.list(), [{ path: '/a' }, { path: '/draft' }]);
    notifySource();
    assert.equal(changes, 2);
  });
});

describe('preview adapter', () => {
  it('loads the SDK from da.live unless the page asks for a da-nx branch', () => {
    const path = '/nx/public/sc-preview/v1/index.js';
    assert.equal(sdkUrl(''), `https://da.live${path}`);
    assert.equal(sdkUrl('?nx=local'), `http://localhost:6456${path}`);
    assert.equal(sdkUrl('?nx=sclive'), `https://sclive--da-nx--adobe.aem.live${path}`);
    assert.equal(sdkUrl('?nx=evil.example/x'), `https://da.live${path}`);
  });

  const normalizePath = (path) => path;
  const overlayWith = (draft) => (items, { merge }) => items
    .map((item) => (item.path === draft.path ? merge(item, draft.data) : item));

  it('replaces the edited roast in the menu', () => {
    const draft = { path: '/roasts/decaf', data: { ...decaf, name: 'Decaf (new)' } };
    const items = [{ path: '/roasts/decaf', name: 'Atelier Decaf' }, { path: '/roasts/b', name: 'B' }];
    const list = listWithDraft(items, draft, { overlay: overlayWith(draft), normalizePath });
    assert.deepEqual(list.map((item) => item.name), ['Decaf (new)', 'B']);
  });

  it('adds a roast that was never published', () => {
    const draft = { path: '/roasts/new', data: { name: 'New' } };
    const items = [{ path: '/roasts/b', name: 'B' }];
    const list = listWithDraft(items, draft, { overlay: overlayWith(draft), normalizePath });
    assert.deepEqual(list.map((item) => item.name), ['B', 'New']);
    assert.equal(listWithDraft(items, null, { overlay: overlayWith(draft), normalizePath }), items);
  });

  it('finds the element that shows a pointer, or its nearest parent field', () => {
    const shown = ['/name', '/tastingNotes', '/tastingNotes/1'];
    assert.equal(closestPointer(shown, '/tastingNotes/1'), '/tastingNotes/1');
    assert.equal(closestPointer(shown, '/tastingNotes/2'), '/tastingNotes');
    assert.equal(closestPointer(shown, '/names'), null);
  });
});
