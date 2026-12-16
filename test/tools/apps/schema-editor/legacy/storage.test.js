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
// LEGACY(step 1): tests of the legacy backend; retirement step 1 deletes them.
/* global globalThis */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createStorage } from '../../../../../tools/apps/schema-editor/adapters/storage.js';
import { wrapSchemaHtml } from '../../../../../tools/apps/schema-editor/adapters/legacy/schema-html.js';
import { toDocument } from '../../../../../tools/apps/schema-editor/core/model/document.js';
import { createFakeSdk, json, status } from '../adapters/helpers/fake-sdk.js';
import { stubSampleRum } from '../adapters/helpers/fake-rum.js';

const DA = 'https://admin.da.live';
const DOC = '/.da/forms/schemas/article.html';
const SITE = { org: 'acme', site: 'web' };
const ARTICLE = { type: 'object', title: 'Article', properties: {} };
const ORG_CONFIG = `GET ${DA}/config/acme/`;
const SITE_CONFIG = `GET ${DA}/config/acme/web/`;
const flags = (rows) => json({ ':type': 'multi-sheet', flags: { data: rows } });
const optOut = (value) => flags([{ key: 'sc.disableSchemaUpgrade', value }]);

function setup(options) {
  const fake = createFakeSdk(options);
  return { ...fake, storage: createStorage(fake.sdk, createDaApi(fake.sdk)) };
}

// The storage switch with the legacy backend. The Helix 6 cases are in
// ../adapters/storage.test.js.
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
      ORG_CONFIG,
      SITE_CONFIG,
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

  it('checks stored and missing names on the legacy DA backend', async () => {
    const { storage, requests } = setup({
      ping: status(404),
      routes: { [`GET ${DA}/source/acme/web${DOC}`]: () => new Response(wrapSchemaHtml(ARTICLE)) },
    });
    assert.deepEqual(await storage.exists({ ...SITE, name: 'article' }), { exists: true });
    assert.deepEqual(await storage.exists({ ...SITE, name: 'missing' }), { exists: false });
    assert.deepEqual(requests().map(({ method, url }) => `${method} ${url}`), [
      `GET ${DA}/source/acme/web${DOC}`,
      `GET ${DA}/source/acme/web/.da/forms/schemas/missing.html`,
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

  describe('with sc.disableSchemaUpgrade', () => {
    const NEWS = '/.da/forms/schemas/news.html';
    const schemas = {
      [`GET ${DA}/source/acme/web${DOC}`]: () => new Response(wrapSchemaHtml(ARTICLE)),
      [`GET ${DA}/source/acme/web${NEWS}`]: () => new Response(wrapSchemaHtml(toDocument(ARTICLE))),
    };
    const documentOf = async (storage, name) => (await storage.read({ ...SITE, name })).document;
    const configReads = (requests) => requests().filter(({ url }) => url.includes('/config/')).length;
    const legacySite = (routes) => setup({ ping: status(404), routes: { ...schemas, ...routes } });

    it('keeps data schemas, and creates them, where the org or site sets it to true', async () => {
      await Promise.all([{ [ORG_CONFIG]: optOut('true') }, { [SITE_CONFIG]: optOut(' TRUE ') }]
        .map(async (routes) => {
          const { storage, requests } = legacySite(routes);
          assert.equal(await documentOf(storage, 'article'), false);
          assert.equal(await documentOf(storage, 'news'), true);
          assert.equal(await documentOf(storage, 'missing'), false);
          assert.deepEqual(await storage.layout(SITE), { document: false });
          assert.equal(configReads(requests), 2);
        }));
    });

    it('upgrades where it is not set, or the site sets it to false over the org', async () => {
      await Promise.all([{}, { [ORG_CONFIG]: optOut('true'), [SITE_CONFIG]: optOut('false') }]
        .map(async (routes) => {
          const { storage } = legacySite(routes);
          assert.equal(await documentOf(storage, 'article'), true);
          assert.deepEqual(await storage.layout(SITE), { document: true });
        }));
    });

    it('sends sc-upgrade-disabled where it is set to true, and not where it is not', async () => {
      const sent = stubSampleRum();
      await documentOf(legacySite({ [SITE_CONFIG]: optOut('true') }).storage, 'article');
      await documentOf(legacySite({}).storage, 'article');
      assert.deepEqual(sent.filter(([checkpoint]) => checkpoint === 'sc-upgrade-disabled'), [
        ['sc-upgrade-disabled', { source: 'schema-editor', target: '/acme/web' }],
      ]);
    });

    it('upgrades nothing while the DA config can\'t be read, and reads it again', async () => {
      let config = status(403);
      const { storage, requests } = legacySite({ [ORG_CONFIG]: (...args) => config(...args) });
      assert.equal(await documentOf(storage, 'article'), false);
      assert.deepEqual(await storage.layout(SITE), { document: false });
      config = status(404);
      assert.equal(await documentOf(storage, 'article'), true);
      assert.equal(await documentOf(storage, 'article'), true);
      assert.equal(configReads(requests), 6);
    });

    it('doesn\'t apply on a Helix 6 site', async () => {
      const BUS = 'https://api.aem.live/acme/sites/web';
      const { storage, requests } = setup({
        hlx6: true,
        routes: {
          [`GET ${BUS}/source/.da/forms/schemas/article.json`]:
            () => new Response(JSON.stringify(toDocument(ARTICLE))),
          [`GET ${BUS}/config/editor/da.json`]: optOut('true'),
        },
      });
      assert.equal(await documentOf(storage, 'article'), true);
      assert.deepEqual(await storage.layout(SITE), { document: true });
      assert.equal(configReads(requests), 0);
    });
  });
});
