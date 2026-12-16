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
import { createSchemaRepository } from '../../../../../tools/apps/schema-editor/adapters/schemas.js';
import { createSourceBus } from '../../../../../tools/apps/schema-editor/adapters/source-bus.js';
import { createFakeSdk, json, status } from './helpers/fake-sdk.js';
import fakeApiClock from '../../../../fixtures/api-clock.js';

beforeEach(fakeApiClock);

const BUS = 'https://api.aem.live/acme/sites/web';
const SCHEMAS = `${BUS}/source/.da/forms/schemas`;
const SITE = { org: 'acme', site: 'web' };
const ARTICLE = { type: 'object', title: 'Article', properties: {} };

// A format of the repository's port; the storage switch picks the real one.
const FORMAT = {
  ext: 'json',
  serialize: (value, name) => JSON.stringify({ name, value }),
  parse: (text) => ({ json: JSON.parse(text), raw: text }),
};

function setup(options) {
  const fake = createFakeSdk({ hlx6: true, ...options });
  const source = createDaSource(createDaApi(fake.sdk).request, createSourceBus());
  return { ...fake, repository: createSchemaRepository(source, FORMAT) };
}

describe('createSchemaRepository', () => {
  it('lists the schema documents of a site in its format', async () => {
    const { repository } = setup({
      routes: {
        [`GET ${SCHEMAS}/`]: json([
          { name: 'article.json', 'content-type': 'application/json', 'last-modified': 'Tue, 03 Nov 2026 10:00:00 GMT' },
          { name: 'notes.html', 'content-type': 'text/html' },
          { name: 'drafts/', 'content-type': 'application/folder' },
        ]),
      },
    });
    assert.deepEqual(await repository.list(SITE), {
      items: [{ name: 'article', lastModified: Date.UTC(2026, 10, 3, 10) }],
    });
  });

  it('lists a site without a schemas folder as empty, and fails on other errors', async () => {
    const withContent = setup({
      routes: {
        [`GET ${BUS}/source/`]: json(
          [{ name: 'index.html', 'content-type': 'text/html' }],
          { headers: { 'da-continuation-token': 'next' } },
        ),
      },
    });
    assert.deepEqual(await withContent.repository.list(SITE), { items: [] });
    // Its first page tells the site has content.
    assert.equal(withContent.requests().filter(({ url }) => url === `${BUS}/source/`).length, 1);
    const { repository } = setup({ routes: { [`GET ${SCHEMAS}/`]: status(403) } });
    assert.deepEqual(await repository.list(SITE), { error: 'Request failed.', denied: true });
  });

  it('flags a site that has no content at all as missing', async () => {
    assert.deepEqual(await setup().repository.list(SITE), { items: [], siteMissing: true });
    const empty = setup({ routes: { [`GET ${BUS}/source/`]: json([]) } });
    assert.deepEqual(await empty.repository.list(SITE), { items: [], siteMissing: true });
  });

  it('reads a schema out of its document', async () => {
    const { repository } = setup({
      routes: { [`GET ${SCHEMAS}/article.json`]: () => new Response(JSON.stringify(ARTICLE)) },
    });
    const { json: read } = await repository.read({ ...SITE, name: 'article' });
    assert.deepEqual(read, ARTICLE);
    assert.deepEqual(await repository.read({ ...SITE, name: 'gone' }), { error: 'Not found', missing: true });
  });

  it('saves a schema as a document of its format', async () => {
    const { repository, requests } = setup({ routes: { [`POST ${SCHEMAS}/article.json`]: status(201) } });
    assert.deepEqual(await repository.save({ ...SITE, name: 'article', json: ARTICLE }), { ok: true });
    const { opts } = requests()[0];
    assert.equal(opts.body, JSON.stringify({ name: 'article', value: ARTICLE }));
    assert.equal(opts.headers['Content-Type'], 'application/json');
  });

  it('removes a schema document', async () => {
    const { repository } = setup({ routes: { [`DELETE ${SCHEMAS}/article.json`]: status(204) } });
    assert.deepEqual(await repository.remove({ ...SITE, name: 'article' }), { ok: true });
  });

  it('tells whether a schema is stored, and when the site is too busy to tell', async () => {
    const { repository } = setup({
      routes: {
        [`GET ${SCHEMAS}/article.json`]: () => new Response(JSON.stringify(ARTICLE)),
        [`GET ${SCHEMAS}/busy.json`]: status(429),
      },
    });
    assert.deepEqual(await repository.exists({ ...SITE, name: 'article' }), { exists: true });
    assert.deepEqual(await repository.exists({ ...SITE, name: 'gone' }), { exists: false });
    assert.deepEqual(
      await repository.exists({ ...SITE, name: 'busy' }),
      { error: 'The site is busy. Try again in a minute.' },
    );
  });
});
