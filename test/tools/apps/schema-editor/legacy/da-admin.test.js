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
// LEGACY(step 1): tests of the legacy backend; retirement step 1 deletes them — see
// compatibility-and-retirement.md
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createDaSource } from '../../../../../tools/apps/schema-editor/adapters/da-source.js';
import { createDaAdmin } from '../../../../../tools/apps/schema-editor/adapters/legacy/da-admin.js';
import { createFakeSdk, json, status } from '../adapters/helpers/fake-sdk.js';

const DA = 'https://admin.da.live';
const SCHEMAS = '/acme/web/.da/forms/schemas';
const DOC = '/acme/web/.da/forms/schemas/article.html';

function setup(options) {
  const fake = createFakeSdk(options);
  return { ...fake, store: createDaSource(createDaApi(fake.sdk).request, createDaAdmin(fake.sdk)) };
}

describe('createDaAdmin', () => {
  it('locates a path on the shell\'s DA admin', async () => {
    const { sdk } = createFakeSdk({ daOrigin: 'https://stage-admin.da.live' });
    assert.deepEqual(await createDaAdmin(sdk).locate(DOC), {
      source: `https://stage-admin.da.live/source${DOC}`,
      list: `https://stage-admin.da.live/list${DOC}`,
    });
  });

  it('uses admin.da.live when the shell names no known DA admin', async () => {
    const unknown = createFakeSdk({ daOrigin: 'https://example.com' });
    assert.equal((await createDaAdmin(unknown.sdk).locate('/acme/web')).list, `${DA}/list/acme/web`);
    const missing = createFakeSdk({ daOrigin: undefined });
    assert.equal((await createDaAdmin(missing.sdk).locate('/acme/web')).list, `${DA}/list/acme/web`);
  });

  it('reads the DA config docs of the org and the site', async () => {
    const { sdk } = createFakeSdk();
    assert.deepEqual(await createDaAdmin(sdk).configUrls({ org: 'acme', site: 'web' }), [
      `${DA}/config/acme/`, `${DA}/config/acme/web/`,
    ]);
  });
});

describe('createDaSource on the DA admin', () => {
  it('lists every page of a folder, or only the first', async () => {
    const first = [{ name: 'a', ext: 'html', path: `${SCHEMAS}/a.html` }];
    const second = [{ name: 'old', path: `${SCHEMAS}/old` }];
    const { store, requests } = setup({
      routes: {
        [`GET ${DA}/list${SCHEMAS}`]: ({ headers }) => (headers['da-continuation-token'] === 'next'
          ? Response.json(second)
          : Response.json(first, { headers: { 'da-continuation-token': 'next' } })),
      },
    });
    assert.deepEqual(await store.list({ path: SCHEMAS }), { items: [...first, ...second] });
    assert.equal(requests().length, 2);
    assert.deepEqual(await store.list({ path: SCHEMAS, firstPage: true }), { items: first });
    assert.equal(requests().length, 3);
  });

  it('fails a listing with its status', async () => {
    const { store } = setup({ routes: { [`GET ${DA}/list/acme/web/odd`]: json({ not: 'a list' }) } });
    assert.deepEqual(await store.list({ path: '/acme/web/missing' }), { error: 'Request failed.', status: 404 });
    assert.deepEqual(await store.list({ path: '/acme/web/odd' }), { error: 'Request failed.', status: 200 });
  });

  it('reads a document, or fails with its status', async () => {
    const { store } = setup({ routes: { [`GET ${DA}/source${DOC}`]: () => new Response('<main></main>') } });
    assert.deepEqual(await store.read({ path: DOC }), { text: '<main></main>' });
    assert.deepEqual(await store.read({ path: `${SCHEMAS}/gone.html` }), { error: 'Request failed.', status: 404 });
  });

  it('writes a document as a form upload', async () => {
    const { store, requests } = setup({ routes: { [`POST ${DA}/source${DOC}`]: status(201) } });
    assert.deepEqual(await store.write({ path: DOC, text: '<main>x</main>', type: 'text/html' }), { ok: true });
    const { body } = requests()[0].opts;
    const data = body.get('data');
    assert.equal(data.type, 'text/html');
    assert.equal(await data.text(), '<main>x</main>');
  });

  it('removes a document, or fails with its status', async () => {
    const { store } = setup({ routes: { [`DELETE ${DA}/source${DOC}`]: status(204) } });
    assert.deepEqual(await store.remove({ path: DOC }), { ok: true });
    assert.deepEqual(await store.remove({ path: `${SCHEMAS}/gone.html` }), { error: 'Request failed.', status: 404 });
  });
});
