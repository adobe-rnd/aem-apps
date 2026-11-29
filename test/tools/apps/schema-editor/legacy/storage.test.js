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
/* global globalThis */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createStorage } from '../../../../../tools/apps/schema-editor/adapters/storage.js';
import { wrapSchemaHtml } from '../../../../../tools/apps/schema-editor/adapters/legacy/schema-html.js';
import { createFakeSdk, status } from '../adapters/helpers/fake-sdk.js';
import { stubSampleRum } from '../adapters/helpers/fake-rum.js';

const DA = 'https://admin.da.live';
const DOC = '/.da/forms/schemas/article.html';
const SITE = { org: 'acme', site: 'web' };
const ARTICLE = { type: 'object', title: 'Article', properties: {} };

function setup(options) {
  const fake = createFakeSdk(options);
  return { ...fake, storage: createStorage(fake.sdk, createDaApi(fake.sdk)) };
}

// The storage switch with the legacy backend. The Helix 6 cases are in
// ../adapters/storage.test.js, the migration check in storage-migration.test.js.
describe('createStorage (legacy)', () => {
  afterEach(() => { delete globalThis.window; });

  it('uses the DA admin for a site the AEM admin doesn\'t know, and pings it again', async () => {
    const { storage, requests, pings } = setup({
      ping: status(404),
      routes: { [`GET ${DA}/source/acme/web${DOC}`]: () => new Response(wrapSchemaHtml(ARTICLE)) },
    });
    assert.deepEqual((await storage.read({ ...SITE, name: 'article' })).json, ARTICLE);
    await storage.remove({ ...SITE, name: 'article' });
    assert.deepEqual(requests().map(({ method, url }) => `${method} ${url}`), [
      `GET ${DA}/source/acme/web${DOC}`,
      `DELETE ${DA}/source/acme/web${DOC}`,
    ]);
    assert.equal(pings().length, 2);
  });

  it('uses the storage of the site once a failed ping succeeds', async () => {
    let ping = status(500);
    const { storage, requests } = setup({
      ping: (...args) => ping(...args),
      routes: { [`POST ${DA}/source/acme/web${DOC}`]: status(201) },
    });
    assert.equal((await storage.save({ ...SITE, name: 'article', json: ARTICLE })).ok, false);
    ping = status(404);
    assert.deepEqual(await storage.save({ ...SITE, name: 'article', json: ARTICLE }), { ok: true });
    assert.deepEqual(requests().map(({ method, url }) => `${method} ${url}`), [
      `POST ${DA}/source/acme/web${DOC}`,
    ]);
  });

  it('gives the DA config docs of a legacy site', async () => {
    assert.deepEqual(await setup({ ping: status(404) }).storage.configUrls(SITE), [
      `${DA}/config/acme/`, `${DA}/config/acme/web/`,
    ]);
  });

  it('sends sc-legacy-backend one time for each legacy site and page load', async () => {
    const sent = stubSampleRum();
    const { storage } = setup({ ping: status(404) });
    await storage.list(SITE);
    await storage.read({ ...SITE, name: 'article' });
    await storage.list({ org: 'acme', site: 'blog' });
    assert.deepEqual(sent, [
      ['sc-legacy-backend', { source: 'schema-editor', target: '/acme/web' }],
      ['sc-legacy-backend', { source: 'schema-editor', target: '/acme/blog' }],
    ]);
  });
});
