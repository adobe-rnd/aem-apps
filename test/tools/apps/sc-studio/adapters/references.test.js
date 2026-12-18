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
import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveredRecords, deliveryUrl } from '../../../../../tools/apps/sc-studio/adapters/references.js';
import { DA_SC } from '../../../../../tools/apps/sc-studio/core/routes.js';
import { createFakeFetch, json, status } from './helpers/fake-fetch.js';

test('deliveredRecords: reads a record from delivery on its tier, once per path', async () => {
  const fake = createFakeFetch([
    [`${DA_SC}/preview/acme/offers/alerts/spring%20sale`, json({ metadata: { schemaName: 'alert' }, data: { title: 'Spring' } })],
  ]);
  const read = deliveredRecords({ org: 'acme', site: 'offers' }, 'preview', fake.fetch);
  assert.equal((await read('/alerts/spring sale')).data.title, 'Spring');
  await read('/alerts/spring sale');
  assert.equal(fake.calls.length, 1);
});

test('deliveredRecords: missing, failing or non-path values are null, with no request for a non-path', async () => {
  const fake = createFakeFetch([[/\/down$/, status(500)]]);
  const read = deliveredRecords({ org: 'acme', site: 'offers' }, 'live', fake.fetch);
  assert.equal(await read('/gone'), null);
  assert.equal(await read('/down'), null);
  assert.equal(await read('https://evil.example/x'), null);
  assert.equal(fake.calls.length, 2);
  const offline = deliveredRecords({ org: 'acme', site: 'offers' }, 'live', async () => { throw new Error('offline'); });
  assert.equal(await offline('/x'), null);
});

test('deliveryUrl: Helix 5 sites read through da-sc, unchanged; Helix 6 sites read their own .json', () => {
  const site = { org: 'acme', site: 'offers' };
  assert.equal(deliveryUrl(site, 'live', '/alerts/a b', false), `${DA_SC}/live/acme/offers/alerts/a%20b`);
  assert.equal(deliveryUrl(site, 'live', '/alerts/a b', true), 'https://main--offers--acme.aem.live/alerts/a%20b.json');
  assert.equal(deliveryUrl(site, 'preview', '/alerts/x', true), 'https://main--offers--acme.aem.page/alerts/x.json');
});

test('deliveredRecords: a site the probe finds on Helix 6 reads <path>.json; the default stays on da-sc', async () => {
  const record = json({ metadata: { schemaName: 'alert' }, data: { title: 'A' } });
  const fake = createFakeFetch([['https://main--offers--acme.aem.live/alerts/x.json', record], [`${DA_SC}/live/acme/offers/alerts/x`, record]]);
  const helix6 = deliveredRecords({ org: 'acme', site: 'offers' }, 'live', fake.fetch, Promise.resolve(true));
  assert.equal((await helix6('/alerts/x')).data.title, 'A');
  const helix5 = deliveredRecords({ org: 'acme', site: 'offers' }, 'live', fake.fetch);
  assert.equal((await helix5('/alerts/x')).data.title, 'A');
  assert.deepEqual(fake.calls.map((c) => c.url), ['https://main--offers--acme.aem.live/alerts/x.json', `${DA_SC}/live/acme/offers/alerts/x`]);
});
