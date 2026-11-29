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
import { createDaSource } from '../../../../../tools/apps/schema-editor/adapters/da-source.js';
import { jsonFormat } from '../../../../../tools/apps/schema-editor/adapters/schema-json.js';
import { createSchemaRepository } from '../../../../../tools/apps/schema-editor/adapters/schemas.js';
import { createSourceBus } from '../../../../../tools/apps/schema-editor/adapters/source-bus.js';
import { SchemaCatalog, parseImport } from '../../../../../tools/apps/schema-editor/core/catalog.js';
import { createFakeSdk, status } from './helpers/fake-sdk.js';

const SCHEMAS = 'https://api.aem.live/acme/sites/web/source/.da/forms/schemas';
const SITE = { org: 'acme', site: 'web' };
const ARTICLE = {
  type: 'object',
  title: 'Article',
  properties: { body: { $ref: '#/$defs/Body' } },
  $defs: { Body: { type: 'string', title: 'Body' } },
};

// A Helix 6 schema repository whose source bus keeps the files it is given.
function setup() {
  const files = new Map();
  const { sdk, requests } = createFakeSdk({ hlx6: true });
  const daFetch = async (url, opts = {}) => {
    const method = opts.method ?? 'GET';
    if (method === 'POST') files.set(url, opts.body);
    if (method === 'GET' && files.has(url)) return new Response(files.get(url));
    return sdk.actions.daFetch(url, opts).then((resp) => (method === 'POST' ? status(201)() : resp));
  };
  const { request } = createDaApi({ ...sdk, actions: { daFetch } });
  const repository = createSchemaRepository(createDaSource(request, createSourceBus()), jsonFormat);
  return { repository, files, requests };
}

const stored = (files, name) => JSON.parse(files.get(`${SCHEMAS}/${name}.json`));

describe('jsonFormat', () => {
  it('saves a schema as the document schema of its name and reads it back', async () => {
    const { repository, files, requests } = setup();
    assert.deepEqual(await repository.save({ ...SITE, name: 'article', json: ARTICLE }), { ok: true });
    const text = files.get(`${SCHEMAS}/article.json`);
    const file = JSON.parse(text);
    assert.equal(text, JSON.stringify(file, null, 2));
    assert.deepEqual(Object.keys(file.properties), ['metadata', 'data']);
    assert.deepEqual(file.properties.metadata.properties.schemaName.enum, ['article']);
    assert.deepEqual(file.$defs, ARTICLE.$defs);
    assert.equal(requests()[0].opts.headers['Content-Type'], 'application/json');

    const read = await repository.read({ ...SITE, name: 'article' });
    assert.deepEqual(read.json, ARTICLE);
    assert.deepEqual(read.file, file);
    assert.equal(read.raw, text);
  });

  it('names the schema of a duplicate, a new schema and an import after its file', async () => {
    const { repository, files } = setup();
    const catalog = new SchemaCatalog({ ...SITE, repository });
    await repository.save({ ...SITE, name: 'article', json: ARTICLE });
    assert.deepEqual(await catalog.duplicate({ from: 'article', name: 'news' }), { ok: true });
    assert.deepEqual(stored(files, 'news').properties.metadata.properties.schemaName.enum, ['news']);
    assert.deepEqual(stored(files, 'news').properties.data.properties, ARTICLE.properties);
    await catalog.create({ name: 'blank', title: 'Blank' });
    assert.deepEqual(stored(files, 'blank').properties.metadata.properties.schemaName.enum, ['blank']);
    const { json } = parseImport(files.get(`${SCHEMAS}/article.json`));
    assert.deepEqual(json, ARTICLE);
    await catalog.create({ name: 'copy', json });
    assert.deepEqual(stored(files, 'copy').properties.metadata.properties.schemaName.enum, ['copy']);
    assert.deepEqual(stored(files, 'copy').$defs, ARTICLE.$defs);
  });

  it('removes the .json file of a schema', async () => {
    const { repository, requests } = setup();
    await repository.remove({ ...SITE, name: 'article' });
    assert.deepEqual(requests().map(({ method, url }) => `${method} ${url}`), [
      `DELETE ${SCHEMAS}/article.json`,
    ]);
  });

  it('fails a file that is not JSON or not a document schema, with its text', () => {
    assert.match(jsonFormat.parse('{').error, /not valid JSON/);
    assert.equal(jsonFormat.parse('{').raw, '{');
    assert.match(jsonFormat.parse(JSON.stringify(ARTICLE)).error, /no metadata and data schema/);
    assert.match(jsonFormat.parse('null').error, /no metadata and data schema/);
  });
});
