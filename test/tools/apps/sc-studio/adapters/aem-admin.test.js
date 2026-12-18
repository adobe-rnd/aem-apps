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
import { aemAdminRequest, aemStatus } from '../../../../../tools/apps/sc-studio/adapters/aem-admin.js';
import { createFakeFetch, json, status } from './helpers/fake-fetch.js';

const HELIX6 = { 'x-api-upgrade-available': 'true' };
const ping = (site, headers = {}) => [`https://admin.hlx.page/ping/acme/${site}`, status(200, headers)];
const doc = (site) => ({ org: 'acme', site, path: '/offers/spring' });

describe('aemAdminRequest', () => {
  it('calls admin.hlx.page for a DA site, with the content source token', async () => {
    const fake = createFakeFetch([ping('admin-da'), [/status/, json({ preview: {} })]]);
    await aemAdminRequest(fake.fetch, 'tok', 'status', doc('admin-da'));
    const call = fake.calls.at(-1);
    assert.equal(call.url, 'https://admin.hlx.page/status/acme/admin-da/main/offers/spring');
    assert.equal(call.opts.method, 'GET');
    assert.equal(call.opts.headers['x-content-source-authorization'], 'Bearer tok');
  });

  it('calls api.aem.live for a Source Bus site, on the record\'s .json, with the method it is given', async () => {
    const fake = createFakeFetch([ping('admin-bus', HELIX6), [/preview/, status(200)]]);
    await aemAdminRequest(fake.fetch, 'tok', 'preview', doc('admin-bus'), { method: 'POST' });
    const call = fake.calls.at(-1);
    assert.equal(call.url, 'https://api.aem.live/acme/sites/admin-bus/preview/offers/spring.json');
    assert.equal(call.opts.method, 'POST');
  });

  it('doesn\'t ask the site when the caller already knows', async () => {
    const fake = createFakeFetch([[/status/, json({})]]);
    await aemAdminRequest(fake.fetch, 'tok', 'status', doc('admin-known'), { sourceBus: false });
    assert.equal(fake.calls.length, 1);
    assert.match(fake.calls[0].url, /admin\.hlx\.page/);
  });
});

describe('aemStatus', () => {
  const asked = { sourceBus: false };

  it('is what AEM answers', async () => {
    const fake = createFakeFetch([[/status/, json({ preview: { status: 200 } })]]);
    assert.deepEqual(await aemStatus(fake.fetch, 't', doc('s'), asked), { preview: { status: 200 } });
  });

  it('says unauthorized for a 401 or 403, and not for another refusal', async () => {
    const refusals = await Promise.all([401, 403].map((code) => aemStatus(createFakeFetch([[/status/, status(code)]]).fetch, 't', doc('s'), asked)));
    assert.deepEqual(refusals, [{ unauthorized: true }, { unauthorized: true }]);
    const broken = createFakeFetch([[/status/, status(500)]]);
    assert.deepEqual(await aemStatus(broken.fetch, 't', doc('s'), asked), { unauthorized: false });
  });

  it('is null when the request fails', async () => {
    const fake = createFakeFetch([[/status/, () => { throw new Error('offline'); }]]);
    assert.equal(await aemStatus(fake.fetch, 't', doc('s'), asked), null);
  });
});
