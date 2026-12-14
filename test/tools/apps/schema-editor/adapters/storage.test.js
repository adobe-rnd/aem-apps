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
import { STORAGE_UNKNOWN, createStorage } from '../../../../../tools/apps/schema-editor/adapters/storage.js';
import { toDocumentSchema } from '../../../../../tools/deps/da-sc-sdk/dist/index.js';
import { createFakeSdk, json, status } from './helpers/fake-sdk.js';
import fakeApiClock from '../../../../fixtures/api-clock.js';

beforeEach(fakeApiClock);

// The storage switch on Helix 6 and with an unknown backend. These tests use the switch's own
// loaders and don't need the legacy modules, so that they also run without the legacy code
// (`npm run test:no-legacy`, `npm run test:no-legacy-step1`).
const BUS = 'https://api.aem.live/acme/sites/web';
const JSON_DOC = '/.da/forms/schemas/article.json';
const SITE = { org: 'acme', site: 'web' };
const ARTICLE = { type: 'object', title: 'Article', properties: {} };
const DOC = toDocumentSchema({ schema: ARTICLE });
const FILE = JSON.stringify(DOC, null, 2);
const UNKNOWN = {
  error: 'The storage of this site is not known. Try again later. Your changes are not saved.',
  storageUnknown: true,
};
const announce = () => new Response(null, { headers: { 'x-api-upgrade-available': 'true' } });
const failedImport = async () => { throw new TypeError('Failed to fetch dynamically imported module'); };

function setup({ loaders = {}, ...options } = {}) {
  const fake = createFakeSdk({
    hlx6: true,
    routes: {
      [`GET ${BUS}/source${JSON_DOC}`]: () => new Response(FILE),
      [`POST ${BUS}/source${JSON_DOC}`]: status(201),
    },
    ...options,
  });
  const storage = createStorage(fake.sdk, createDaApi(fake.sdk), { rum: () => {}, ...loaders });
  return { ...fake, storage };
}

const sent = (requests) => requests().map(({ method, url }) => `${method} ${url}`);

describe('createStorage (Helix 6)', () => {
  it('reads and saves the .json document schemas of a Helix 6 site on the source bus', async () => {
    const { storage, requests } = setup();
    const read = await storage.read({ ...SITE, name: 'article' });
    assert.deepEqual(read.json, DOC);
    assert.equal(read.document, true);
    assert.deepEqual(await storage.layout(SITE), { document: true });
    assert.deepEqual(await storage.save({ ...SITE, name: 'article', json: DOC }), { ok: true });
    const { opts } = requests()[1];
    assert.equal(opts.body, FILE);
    assert.equal(opts.headers['Content-Type'], 'application/json');
  });

  it('pings a Helix 6 site one time for all its actions', async () => {
    const { storage, pings } = setup();
    await storage.list(SITE);
    await storage.read({ ...SITE, name: 'article' });
    await storage.save({ ...SITE, name: 'article', json: ARTICLE });
    await storage.configUrls(SITE);
    assert.equal(pings().length, 1);
  });

  it('checks stored and missing names on the Helix 6 source bus', async () => {
    const { storage, requests } = setup();
    assert.deepEqual(await storage.exists({ ...SITE, name: 'article' }), { exists: true });
    assert.deepEqual(await storage.exists({ ...SITE, name: 'missing' }), { exists: false });
    assert.deepEqual(sent(requests), [
      `GET ${BUS}/source${JSON_DOC}`,
      `GET ${BUS}/source/.da/forms/schemas/missing.json`,
    ]);
  });

  [500, 503].forEach((code) => {
    it(`gives the ping message and writes nothing when the ping fails with ${code}`, async () => {
      const { storage, requests, pings } = setup({ ping: status(code) });
      assert.equal(STORAGE_UNKNOWN.error, UNKNOWN.error);
      assert.deepEqual(await storage.list(SITE), UNKNOWN);
      assert.deepEqual(await storage.read({ ...SITE, name: 'article' }), UNKNOWN);
      assert.deepEqual(
        await storage.save({ ...SITE, name: 'article', json: ARTICLE }),
        { ok: false, ...UNKNOWN },
      );
      assert.deepEqual(await storage.remove({ ...SITE, name: 'article' }), { ok: false, ...UNKNOWN });
      assert.deepEqual(await storage.exists({ ...SITE, name: 'article' }), UNKNOWN);
      assert.deepEqual(await storage.layout(SITE), UNKNOWN);
      await assert.rejects(storage.configUrls(SITE));
      assert.equal(requests().length, 0);
      assert.equal(pings().length, 7);
    });
  });

  it('uses the Helix 6 storage once a failed ping succeeds', async () => {
    let ping = status(500);
    const { storage, requests } = setup({ ping: (...args) => ping(...args) });
    assert.deepEqual(
      await storage.save({ ...SITE, name: 'article', json: ARTICLE }),
      { ok: false, ...UNKNOWN },
    );
    ping = announce;
    assert.deepEqual(await storage.save({ ...SITE, name: 'article', json: ARTICLE }), { ok: true });
    assert.deepEqual(sent(requests), [`POST ${BUS}/source${JSON_DOC}`]);
  });

  it('ignores the .html files of a Helix 6 site: not listed, and read as not found', async () => {
    const { storage, requests } = setup({
      routes: {
        [`GET ${BUS}/source/.da/forms/schemas/`]: json([{ name: 'book.html', 'content-type': 'text/html' }]),
        [`GET ${BUS}/source/`]: json([{ name: 'index.html', 'content-type': 'text/html' }]),
      },
    });
    assert.deepEqual(await storage.list(SITE), { items: [] });
    const read = await storage.read({ ...SITE, name: 'book' });
    assert.equal(read.error, 'Not found');
    assert.equal(read.missing, true);
    assert.ok(sent(requests).every((request) => !request.endsWith('.html')));
  });

  it('keeps a Helix 6 site working when the legacy backend doesn\'t load', async () => {
    const { storage } = setup({ loaders: { loadLegacy: failedImport } });
    assert.deepEqual((await storage.read({ ...SITE, name: 'article' })).json, DOC);
  });

  it('gives the ping message for a legacy site while the legacy backend doesn\'t load', async () => {
    const { storage, requests } = setup({
      ping: status(404), loaders: { loadLegacy: failedImport },
    });
    assert.deepEqual(await storage.read({ ...SITE, name: 'article' }), UNKNOWN);
    assert.deepEqual(await storage.save({ ...SITE, name: 'article', json: ARTICLE }), {
      ok: false, ...UNKNOWN,
    });
    assert.equal(requests().length, 0);
  });

  it('gives the DA config doc of a Helix 6 site', async () => {
    assert.deepEqual(await setup().storage.configUrls(SITE), [`${BUS}/config/editor/da.json`]);
  });
});
