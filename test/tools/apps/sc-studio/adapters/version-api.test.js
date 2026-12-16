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
// The Source Bus check is cached per site for the page's life: each test uses its own site.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { convertJsonToHtml } from '../../../../../tools/deps/da-sc-sdk/dist/index.js';
import versionApi, { isSourceBus } from '../../../../../tools/apps/sc-studio/adapters/version-api.js';
import { createFakeFetch, json, status } from './helpers/fake-fetch.js';

const HELIX6 = { 'x-api-upgrade-available': 'true' };
const ping = (site, headers = {}) => [`https://admin.hlx.page/ping/acme/${site}`, status(200, headers)];

describe('isSourceBus', () => {
  it('is true when AEM\'s ping offers the upgrade header, asking once per site', async () => {
    const fake = createFakeFetch([ping('bus-yes', HELIX6), ping('bus-no')]);
    assert.equal(await isSourceBus(fake.fetch, 'acme', 'bus-yes'), true);
    assert.equal(await isSourceBus(fake.fetch, 'acme', 'bus-yes'), true);
    assert.equal(await isSourceBus(fake.fetch, 'acme', 'bus-no'), false);
    assert.equal(fake.calls.length, 2);
  });

  it('is false when the ping fails, and asks again next time instead of keeping that answer', async () => {
    const offline = createFakeFetch([[/ping/, () => { throw new Error('offline'); }]]);
    assert.equal(await isSourceBus(offline.fetch, 'acme', 'bus-flaky'), false);
    const serverError = createFakeFetch([[/ping/, status(503)]]);
    assert.equal(await isSourceBus(serverError.fetch, 'acme', 'bus-flaky'), false);
    const back = createFakeFetch([ping('bus-flaky', HELIX6)]);
    assert.equal(await isSourceBus(back.fetch, 'acme', 'bus-flaky'), true);
    assert.equal(back.calls.length, 1);
  });

  it('keeps a 404 (AEM doesn\'t know the site) as its answer', async () => {
    const fake = createFakeFetch([[/ping/, status(404)]]);
    assert.equal(await isSourceBus(fake.fetch, 'acme', 'unknown'), false);
    assert.equal(await isSourceBus(fake.fetch, 'acme', 'unknown'), false);
    assert.equal(fake.calls.length, 1);
  });
});

describe('versionApi on a DA site', () => {
  const doc = { org: 'acme', site: 'da-site', path: '/offers/spring' };

  it('lists from DA\'s version list, or null when it can\'t be read', async () => {
    const list = [{ timestamp: 1, users: [{ email: 'a@b.c' }], label: 'Published' }];
    const ok = createFakeFetch([ping('da-site'), ['https://admin.da.live/versionlist/acme/da-site/offers/spring.html', json(list)]]);
    assert.deepEqual(await versionApi({ ...doc, daFetch: ok.fetch }).list(), list);
    const down = createFakeFetch([ping('da-site'), [/versionlist/, status(500)]]);
    assert.equal(await versionApi({ ...doc, daFetch: down.fetch }).list(), null);
  });

  it('creates a version with its label, and says whether it was saved', async () => {
    const fake = createFakeFetch([ping('da-site'), [/versionsource/, status(201)]]);
    assert.equal(await versionApi({ ...doc, daFetch: fake.fetch }).create('Published'), true);
    const call = fake.calls.find((c) => /versionsource/.test(c.url));
    assert.equal(call.url, 'https://admin.da.live/versionsource/acme/da-site/offers/spring.html');
    assert.deepEqual(JSON.parse(call.opts.body), { label: 'Published' });
    const failing = createFakeFetch([ping('da-site'), [/versionsource/, status(500)]]);
    assert.equal(await versionApi({ ...doc, daFetch: failing.fetch }).create(), false);
  });

  it('restores by posting the HTML to the record\'s source', async () => {
    const fake = createFakeFetch([ping('da-site'), [/\/source\//, status(201)]]);
    await versionApi({ ...doc, daFetch: fake.fetch }).write('<main></main>');
    const call = fake.calls.at(-1);
    assert.equal(call.url, 'https://admin.da.live/source/acme/da-site/offers/spring.html');
    assert.equal(call.opts.method, 'POST');
    assert.equal(await call.opts.body.get('data').text(), '<main></main>');
  });

  it('reads a saved version\'s HTML as the record it keeps', async () => {
    const { html } = convertJsonToHtml({ json: { metadata: { schemaName: 'offer' }, data: { headline: 'Then' } } });
    const fake = createFakeFetch([ping('da-site'), [/\/versionsource\//, () => new Response(html)]]);
    const { data } = await versionApi({ ...doc, daFetch: fake.fetch }).record('/versionsource/acme/da-site/x');
    assert.equal(data.headline, 'Then');
  });
});

describe('versionApi on a Helix 6 site', () => {
  const doc = { org: 'acme', site: 'bus-site', path: '/offers/spring' };
  const bus = 'https://api.aem.live/acme/sites/bus-site/source/offers/spring.json';

  it('creates a version on the Source Bus, the label as its comment', async () => {
    const fake = createFakeFetch([ping('bus-site', HELIX6), [/\.versions/, status(201)]]);
    assert.equal(await versionApi({ ...doc, daFetch: fake.fetch }).create('Before the launch'), true);
    const call = fake.calls.at(-1);
    assert.equal(call.url, `${bus}/.versions?comment=Before+the+launch`);
    assert.equal(call.opts.method, 'POST');
  });

  it('restores with a PUT of the record\'s JSON', async () => {
    const fake = createFakeFetch([ping('bus-site', HELIX6), [bus, status(200)]]);
    await versionApi({ ...doc, daFetch: fake.fetch }).write('{"data":{}}');
    const call = fake.calls.at(-1);
    assert.equal(call.url, bus);
    assert.equal(call.opts.method, 'PUT');
    assert.equal(call.opts.headers['Content-Type'], 'application/json');
    assert.equal(call.opts.body, '{"data":{}}');
  });

  it('reads a saved version as the record it keeps', async () => {
    const saved = `${bus}/.versions/01ABC`;
    const record = { metadata: { schemaName: 'offer' }, data: { headline: 'Then' } };
    const fake = createFakeFetch([ping('bus-site', HELIX6), [saved, json(record)]]);
    assert.deepEqual(await versionApi({ ...doc, daFetch: fake.fetch }).record(saved), record);
  });

  it('lists null when either half of the history can\'t be read', async () => {
    const fake = createFakeFetch([ping('bus-site', HELIX6), [/\.versions$/, json([])], [/\.history$/, status(500)]]);
    assert.equal(await versionApi({ ...doc, daFetch: fake.fetch }).list(), null);
  });
});
