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
import { toDocumentSchema } from '../../../../../tools/deps/da-sc-sdk/dist/index.js';
import { createFakeSdk, status } from '../adapters/helpers/fake-sdk.js';

const DA = 'https://admin.da.live';
const BUS = 'https://api.aem.live/acme/sites/web';
const DOC = '/.da/forms/schemas/article.html';
const JSON_DOC = '/.da/forms/schemas/article.json';
const SITE = { org: 'acme', site: 'web' };
const ARTICLE = { type: 'object', title: 'Article', properties: {} };
const UNKNOWN = {
  error: 'The storage of this site is not known. Try again later. Your changes are not saved.',
  storageUnknown: true,
};

function setup(options) {
  const fake = createFakeSdk(options);
  return { ...fake, storage: createStorage(fake.sdk, createDaApi(fake.sdk)) };
}

describe('createStorage', () => {
  it('reads and saves the .json schemas of a Helix 6 site on the source bus', async () => {
    const file = JSON.stringify(toDocumentSchema({ name: 'article', schema: ARTICLE }), null, 2);
    const { storage, requests } = setup({
      hlx6: true,
      routes: {
        [`GET ${BUS}/source${JSON_DOC}`]: () => new Response(file),
        [`POST ${BUS}/source${JSON_DOC}`]: status(201),
      },
    });
    assert.deepEqual((await storage.read({ ...SITE, name: 'article' })).json, ARTICLE);
    assert.deepEqual(await storage.save({ ...SITE, name: 'article', json: ARTICLE }), { ok: true });
    const { opts } = requests()[1];
    assert.equal(opts.body, file);
    assert.equal(opts.headers['Content-Type'], 'application/json');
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

  [500, 503].forEach((code) => {
    it(`gives the ping message and writes nothing when the ping fails with ${code}`, async () => {
      const { storage, requests, pings } = setup({ ping: status(code) });
      assert.deepEqual(await storage.list(SITE), UNKNOWN);
      assert.deepEqual(await storage.read({ ...SITE, name: 'article' }), UNKNOWN);
      assert.deepEqual(
        await storage.save({ ...SITE, name: 'article', json: ARTICLE }),
        { ok: false, ...UNKNOWN },
      );
      assert.deepEqual(await storage.remove({ ...SITE, name: 'article' }), { ok: false, ...UNKNOWN });
      await assert.rejects(storage.configUrls(SITE));
      assert.equal(requests().length, 0);
      assert.equal(pings().length, 5);
    });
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

  it('gives the DA config docs of the site\'s backend', async () => {
    assert.deepEqual(await setup({ hlx6: true }).storage.configUrls(SITE), [`${BUS}/config/editor/da.json`]);
    assert.deepEqual(await setup({ ping: status(404) }).storage.configUrls(SITE), [
      `${DA}/config/acme/`, `${DA}/config/acme/web/`,
    ]);
  });
});
