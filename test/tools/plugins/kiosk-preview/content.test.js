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
import {
  imageSrc, isShowable, money, toProduct,
} from '../../../../tools/plugins/kiosk-preview/content/record.js';
import {
  contextFromSearch, fetchRecord, recordUrl, standaloneUrl,
} from '../../../../tools/plugins/kiosk-preview/content/delivery.js';

describe('record', () => {
  it('maps a roast record', () => {
    const product = toProduct({
      name: ' Atelier Decaf ',
      origin: 'Huila, Colombia',
      tastingNotes: ['Brown sugar', '', 'Orange'],
      description: 'Sweet.',
      image: 'https://main--s--o.aem.live/media/media_157d76f9a1.jpg',
      price: 18,
      bagSize: '250g',
    });
    assert.equal(product.name, 'Atelier Decaf');
    assert.equal(product.subtitle, 'Huila, Colombia');
    assert.deepEqual(product.notes, ['Brown sugar', 'Orange']);
    assert.equal(product.imageAlt, 'Atelier Decaf');
    assert.match(product.image, /\?width=1200&format=webply&optimize=medium$/);
    assert.equal(product.price, 18);
  });

  it('maps a product story record', () => {
    const product = toProduct({
      name: 'Pod', headline: 'Bold', highlights: ['Fast'], story: 'Long story',
    });
    assert.deepEqual([product.subtitle, product.notes, product.description], ['Bold', ['Fast'], 'Long story']);
  });

  it('tolerates incomplete mid-edit data', () => {
    const product = toProduct({ price: -1, image: 'data:image/png;base64,AAAA', tastingNotes: 'x' });
    assert.equal(product.price, null);
    assert.equal(product.image, '');
    assert.deepEqual(product.notes, []);
    assert.equal(isShowable(product), false);
    assert.equal(isShowable(toProduct(null)), false);
  });

  it('keeps https images only and leaves non-media images as they are', () => {
    assert.equal(imageSrc('http://example.com/a.jpg'), '');
    assert.equal(imageSrc('https://example.com/a.jpg?x=1'), 'https://example.com/a.jpg?x=1');
  });

  it('formats prices', () => {
    assert.equal(money(18), '$18.00');
  });
});

describe('delivery', () => {
  it('reads the standalone context from the URL', () => {
    assert.deepEqual(
      contextFromSearch('?org=acme&site=kiosk&path=/roasts/decaf&tier=live'),
      {
        org: 'acme', site: 'kiosk', path: '/roasts/decaf', tier: 'live',
      },
    );
    assert.equal(contextFromSearch('?org=acme&site=kiosk&path=roasts'), null);
    assert.equal(contextFromSearch('?org=../x&site=kiosk&path=/a'), null);
  });

  it('builds record and standalone URLs', () => {
    const ctx = { org: 'acme', site: 'kiosk', path: '/roasts/decaf' };
    assert.equal(recordUrl(ctx), 'https://main--kiosk--acme.aem.page/roasts/decaf.json');
    assert.equal(recordUrl({ ...ctx, tier: 'live' }), 'https://main--kiosk--acme.aem.live/roasts/decaf.json');
    assert.equal(
      standaloneUrl(ctx, 'https://app.example/kiosk.html#x'),
      'https://app.example/kiosk.html?org=acme&site=kiosk&path=%2Froasts%2Fdecaf&tier=preview',
    );
  });

  it('fetches a record and reports failures', async () => {
    const ctx = { org: 'acme', site: 'kiosk', path: '/a' };
    const ok = async () => ({ ok: true, json: async () => ({ metadata: { schemaName: 'roast' }, data: { name: 'A' } }) });
    assert.deepEqual(await fetchRecord(ctx, ok), { metadata: { schemaName: 'roast' }, data: { name: 'A' } });
    const url = 'https://main--kiosk--acme.aem.page/a.json';
    const fails = (response) => async () => {
      if (response instanceof Error) throw response;
      return response;
    };
    await assert.rejects(fetchRecord(ctx, fails({ ok: false, status: 404 })), { reason: 'not-found', status: 404, url });
    await assert.rejects(fetchRecord(ctx, fails({ ok: false, status: 503 })), { reason: 'http', status: 503 });
    await assert.rejects(fetchRecord(ctx, fails(new TypeError('Failed to fetch'))), { reason: 'blocked', url });
    const page = { ok: true, json: async () => { throw new SyntaxError('not json'); } };
    await assert.rejects(fetchRecord(ctx, fails(page)), { reason: 'invalid' });
    await assert.rejects(fetchRecord(ctx, fails({ ok: true, json: async () => ({ total: 1 }) })), { reason: 'invalid' });
  });
});
