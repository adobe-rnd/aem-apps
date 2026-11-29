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
// LEGACY(step 2): tests of the migration check; retirement step 2 deletes them — see
// compatibility-and-retirement.md
/* global globalThis */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createStorage } from '../../../../../tools/apps/schema-editor/adapters/storage.js';
import { createFakeSdk, json } from '../adapters/helpers/fake-sdk.js';
import { stubSampleRum } from '../adapters/helpers/fake-rum.js';

const BUS = 'https://api.aem.live/acme/sites/web';
const DOC = '/.da/forms/schemas/article.html';
const SITE = { org: 'acme', site: 'web' };
// An `.html` schema, written out so that this file doesn't need the legacy backend.
const ARTICLE_HTML = '<body><main><div><pre><code>{"type":"object","title":"Article"}'
  + '</code></pre></div></main></body>';

function setup(options) {
  const fake = createFakeSdk(options);
  return { ...fake, storage: createStorage(fake.sdk, createDaApi(fake.sdk)) };
}

// The storage switch with the migration check of a Helix 6 site.
describe('createStorage (migration check)', () => {
  afterEach(() => { delete globalThis.window; });

  it('sends sc-legacy-html one time for an .html schema that a .json schema hides', async () => {
    const sent = stubSampleRum();
    const { storage } = setup({
      hlx6: true,
      routes: {
        [`GET ${BUS}/source/.da/forms/schemas/`]: json([
          { name: 'article.json', 'content-type': 'application/json' },
          { name: 'article.html', 'content-type': 'text/html' },
        ]),
      },
    });
    assert.deepEqual((await storage.list(SITE)).items.map(({ name, mark }) => [name, mark]), [
      ['article', undefined],
    ]);
    await storage.list(SITE);
    assert.deepEqual(sent, [[
      'sc-legacy-html', { source: 'schema-editor', target: `/acme/web${DOC}` },
    ]]);
  });

  it('marks and blocks the .html schemas of a Helix 6 site, with one RUM event each', async () => {
    const sent = stubSampleRum();
    const { storage, requests } = setup({
      hlx6: true,
      routes: {
        [`GET ${BUS}/source/.da/forms/schemas/`]: json([{ name: 'article.html', 'content-type': 'text/html' }]),
        [`GET ${BUS}/source${DOC}`]: () => new Response(ARTICLE_HTML),
      },
    });
    const { items } = await storage.list(SITE);
    assert.equal(items[0].mark, 'Must be migrated');
    await storage.list(SITE);
    const blocked = await storage.read({ ...SITE, name: 'article' });
    assert.match(blocked.error, /old HTML format/);
    assert.equal((await storage.remove({ ...SITE, name: 'article' })).ok, false);
    assert.deepEqual(sent, [[
      'sc-legacy-html', { source: 'schema-editor', target: `/acme/web${DOC}` },
    ]]);
    assert.ok(requests().every(({ method, url }) => method === 'GET' && url.endsWith('/')));
  });
});
