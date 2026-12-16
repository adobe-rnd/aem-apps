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
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createDaSource } from '../../../../../tools/apps/schema-editor/adapters/da-source.js';
import { createSourceBus } from '../../../../../tools/apps/schema-editor/adapters/source-bus.js';
import { createFakeSdk, json, status } from './helpers/fake-sdk.js';
import fakeApiClock from '../../../../fixtures/api-clock.js';

beforeEach(fakeApiClock);

const BUS = 'https://api.aem.live/acme/sites/web';
const SCHEMAS = '/acme/web/.da/forms/schemas';
const DOC = '/acme/web/.da/forms/schemas/article.json';
const BUS_DOC = `${BUS}/source/.da/forms/schemas/article.json`;

function setup(options) {
  const fake = createFakeSdk({ hlx6: true, ...options });
  return { ...fake, store: createDaSource(createDaApi(fake.sdk).request, createSourceBus()) };
}

const OFFLINE = 'Couldn\'t reach the site. Check your connection and try again.';
const UNKNOWN_SAVE = 'The connection failed, so the change may or may not have been saved. Reload to check before trying again.';

describe('createSourceBus', () => {
  it('locates a path of a site on the source bus', () => {
    assert.deepEqual(createSourceBus().locate(DOC), {
      source: BUS_DOC,
      list: `${BUS_DOC}/`,
    });
    assert.equal(createSourceBus().locate('/acme/web').list, `${BUS}/source/`);
  });

  it('reads the DA config of a site from its editor config', () => {
    assert.deepEqual(createSourceBus().configUrls({ org: 'acme', site: 'web' }), [
      `${BUS}/config/editor/da.json`,
    ]);
  });
});

describe('createDaSource list', () => {
  it('lists every page of a folder, or only the first', async () => {
    const first = [{ name: 'a.json', 'content-type': 'application/json' }];
    const second = [{ name: 'old/', 'content-type': 'application/folder' }];
    const { store, requests } = setup({
      routes: {
        [`GET ${BUS}/source/.da/forms/schemas/`]: ({ headers }) => (headers['da-continuation-token'] === 'next'
          ? Response.json(second)
          : Response.json(first, { headers: { 'da-continuation-token': 'next' } })),
      },
    });
    const a = { name: 'a', ext: 'json', path: `${SCHEMAS}/a.json` };
    assert.deepEqual(await store.list({ path: SCHEMAS }), { items: [a, { name: 'old', path: `${SCHEMAS}/old` }] });
    assert.equal(requests().length, 2);
    assert.deepEqual(await store.list({ path: SCHEMAS, firstPage: true }), { items: [a] });
    assert.equal(requests().length, 3);
  });

  it('lists a folder as DA items, without hidden entries', async () => {
    const { store } = setup({
      routes: {
        [`GET ${BUS}/source/.da/forms/schemas/`]: json([
          { name: 'product.html', 'content-type': 'text/html', 'last-modified': 'Tue, 03 Nov 2026 10:00:00 GMT' },
          { name: 'v1.2.json', 'content-type': 'application/json' },
          { name: 'drafts/', 'content-type': 'application/folder' },
          { name: '.hidden', 'content-type': 'text/plain' },
          { 'content-type': 'text/plain' },
        ]),
      },
    });
    assert.deepEqual(await store.list({ path: SCHEMAS }), {
      items: [
        {
          name: 'product', ext: 'html', path: `${SCHEMAS}/product.html`, lastModified: Date.UTC(2026, 10, 3, 10),
        },
        { name: 'v1.2', ext: 'json', path: `${SCHEMAS}/v1.2.json` },
        { name: 'drafts', path: `${SCHEMAS}/drafts` },
      ],
    });
  });

  it('fails with the listing\'s status, or none when there was no response', async () => {
    const { store } = setup({
      routes: {
        [`GET ${BUS}/source/forbidden/`]: status(403),
        [`GET ${BUS}/source/broken/`]: () => { throw new Error('IMS'); },
        [`GET ${BUS}/source/odd/`]: json({ not: 'a list' }),
      },
    });
    assert.deepEqual(await store.list({ path: '/acme/web/missing' }), { error: 'Request failed.', status: 404 });
    assert.deepEqual(await store.list({ path: '/acme/web/forbidden' }), { error: 'Request failed.', status: 403 });
    assert.deepEqual(await store.list({ path: '/acme/web/broken' }), { error: OFFLINE, status: undefined });
    assert.deepEqual(await store.list({ path: '/acme/web/odd' }), { error: 'Request failed.', status: 200 });
  });
});

describe('createDaSource read, write and remove', () => {
  it('reads a document, or fails with its status', async () => {
    const { store } = setup({ routes: { [`GET ${BUS_DOC}`]: () => new Response('{}') } });
    assert.deepEqual(await store.read({ path: DOC }), { text: '{}' });
    assert.deepEqual(await store.read({ path: `${SCHEMAS}/gone.json` }), { error: 'Request failed.', status: 404 });
  });

  it('writes a document as is, with the media type of its extension', async () => {
    const html = `${SCHEMAS}/notes.html`;
    const { store, requests } = setup({
      routes: {
        [`POST ${BUS_DOC}`]: status(201),
        [`POST ${BUS}/source/.da/forms/schemas/notes.html`]: status(201),
      },
    });
    assert.deepEqual(await store.write({ path: DOC, text: '{"a":1}' }), { ok: true });
    assert.deepEqual(await store.write({ path: html, text: '<body></body>' }), { ok: true });
    const [data, page] = requests().map(({ opts }) => opts);
    assert.equal(data.body, '{"a":1}');
    assert.equal(data.headers['Content-Type'], 'application/json');
    assert.equal(page.headers['Content-Type'], 'text/html');
  });

  it('fails a write or remove with its status', async () => {
    const { store } = setup({ routes: { [`POST ${BUS_DOC}`]: status(403) } });
    assert.deepEqual(await store.write({ path: DOC, text: '' }), { error: 'Request failed.', status: 403 });
    assert.deepEqual(await store.remove({ path: DOC }), { error: 'Request failed.', status: 404 });
  });

  it('says a write without a response may have been saved, and to check before trying again', async () => {
    const { store } = setup({ routes: { [`POST ${BUS_DOC}`]: () => { throw new Error('IMS'); } } });
    assert.deepEqual(await store.write({ path: DOC, text: '' }), { error: UNKNOWN_SAVE, status: undefined });
    assert.deepEqual(await store.read({ path: `${SCHEMAS}/gone.json` }), { error: 'Request failed.', status: 404 });
  });

  it('removes a document', async () => {
    const { store } = setup({ routes: { [`DELETE ${BUS_DOC}`]: status(204) } });
    assert.deepEqual(await store.remove({ path: DOC }), { ok: true });
  });
});
