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
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createStorage } from '../../../../../tools/apps/schema-editor/adapters/storage.js';
import { wrapSchemaHtml } from '../../../../../tools/apps/schema-editor/adapters/legacy/schema-html.js';
import { createFakeSdk, status } from '../adapters/helpers/fake-sdk.js';

const DA = 'https://admin.da.live';
const BUS = 'https://api.aem.live/acme/sites/web';
const DOC = '/.da/forms/schemas/article.html';
const SITE = { org: 'acme', site: 'web' };
const ARTICLE = { type: 'object', title: 'Article', properties: {} };
const UNLOCATED = { error: 'Couldn\'t locate the site\'s content. Try again.' };

function setup(options) {
  const fake = createFakeSdk(options);
  return { ...fake, storage: createStorage(fake.sdk, createDaApi(fake.sdk)) };
}

describe('createStorage', () => {
  it('reads and saves the schemas of a Helix 6 site on the source bus', async () => {
    const { storage, requests } = setup({
      hlx6: true,
      routes: {
        [`GET ${BUS}/source${DOC}`]: () => new Response(wrapSchemaHtml(ARTICLE)),
        [`POST ${BUS}/source${DOC}`]: status(201),
      },
    });
    assert.deepEqual((await storage.read({ ...SITE, name: 'article' })).json, ARTICLE);
    assert.deepEqual(await storage.save({ ...SITE, name: 'article', json: ARTICLE }), { ok: true });
    const { opts } = requests()[1];
    assert.equal(opts.body, wrapSchemaHtml(ARTICLE));
    assert.equal(opts.headers['Content-Type'], 'text/html');
  });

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

  it('fails without a request when the site\'s backend is unknown', async () => {
    const { storage, requests } = setup({ ping: status(503) });
    assert.deepEqual(await storage.list(SITE), UNLOCATED);
    assert.deepEqual(await storage.read({ ...SITE, name: 'article' }), UNLOCATED);
    assert.deepEqual(await storage.save({ ...SITE, name: 'article', json: ARTICLE }), UNLOCATED);
    assert.deepEqual(await storage.remove({ ...SITE, name: 'article' }), UNLOCATED);
    await assert.rejects(storage.configUrls(SITE));
    assert.equal(requests().length, 0);
  });

  it('gives the DA config docs of the site\'s backend', async () => {
    assert.deepEqual(await setup({ hlx6: true }).storage.configUrls(SITE), [`${BUS}/config/editor/da.json`]);
    assert.deepEqual(await setup({ ping: status(404) }).storage.configUrls(SITE), [
      `${DA}/config/acme/`, `${DA}/config/acme/web/`,
    ]);
  });
});
