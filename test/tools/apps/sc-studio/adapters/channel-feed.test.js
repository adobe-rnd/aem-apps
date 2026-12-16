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
import { readServed, reindexPath } from '../../../../../tools/apps/sc-studio/adapters/channel-feed.js';
import { DA_SC, SC_API } from '../../../../../tools/apps/sc-studio/core/routes.js';
import { createFakeFetch, json, status } from './helpers/fake-fetch.js';

const doc = { org: 'acme', site: 'shop', path: '/offers/spring' };

describe('readServed', () => {
  it('reads the record as the delivery serves it on a tier, never from the cache', async () => {
    const fake = createFakeFetch([[`${DA_SC}/preview/acme/shop/offers/spring`, () => new Response('{"a":1}')]]);
    assert.equal(await readServed(doc, 'preview', fake.fetch), '{"a":1}');
    assert.equal(fake.calls.at(-1).opts.cache, 'no-store');
  });

  it('is "missing:<status>" when the delivery has none, so a change from it is seen', async () => {
    const fake = createFakeFetch([[/da-sc/, status(404)]]);
    assert.equal(await readServed(doc, 'live', fake.fetch), 'missing:404');
  });

  it('throws when the request fails, for the watch to log', async () => {
    const fake = createFakeFetch([[/da-sc/, () => { throw new Error('offline'); }]]);
    await assert.rejects(readServed(doc, 'live', fake.fetch), /offline/);
  });
});

describe('reindexPath', () => {
  it('posts the path to the tier\'s index with the author\'s token', async () => {
    const fake = createFakeFetch([[`${SC_API}/live/acme/shop/query.json`, json({})]]);
    await reindexPath(doc, 'tok', 'live', '/offers/spring', fake.fetch);
    const call = fake.calls[0];
    assert.equal(call.opts.method, 'POST');
    assert.equal(call.opts.headers.Authorization, 'Bearer tok');
    assert.deepEqual(JSON.parse(call.opts.body), { paths: ['/offers/spring'] });
  });

  it('throws when the index refuses', async () => {
    const fake = createFakeFetch([[/query/, status(500)]]);
    await assert.rejects(reindexPath(doc, 't', 'live', '/x', fake.fetch), /index 500/);
  });
});

describe('readServed on Helix 6', () => {
  it('reads when AEM last served the record\'s .json on the tier, signed in', async () => {
    const fake = createFakeFetch([
      ['https://admin.hlx.page/ping/acme/bus-shop', status(200, { 'x-api-upgrade-available': 'true' })],
      ['https://api.aem.live/acme/sites/bus-shop/status/offers/spring.json', json({
        preview: { status: 200, lastModified: 'Wed, 16 Dec 2026 05:56:00 GMT' }, live: { status: 404 },
      })],
    ]);
    const bus = { ...doc, site: 'bus-shop' };
    assert.equal(await readServed(bus, 'preview', fake.fetch, 'tok'), '200:Wed, 16 Dec 2026 05:56:00 GMT');
    assert.equal(await readServed(bus, 'live', fake.fetch, 'tok'), '404:');
    assert.equal(fake.calls.at(-1).opts.headers.Authorization, 'Bearer tok');
  });
});
