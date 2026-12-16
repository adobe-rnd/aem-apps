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
import { SchemaStore } from '../../../../../tools/apps/schema-editor/core/session/store.js';
import { createNode } from '../../../../../tools/apps/schema-editor/core/model/elements.js';
import { insertNode } from '../../../../../tools/apps/schema-editor/core/model/commands.js';
import {
  serializeSchema, stringifySchema,
} from '../../../../../tools/apps/schema-editor/core/model/serialize.js';
import { isDocumentSchema } from '../../../../../tools/apps/schema-editor/core/model/sdk.js';
import { toDocumentSchema, validateSchema } from '../../../../../tools/deps/da-sc-sdk/dist/index.js';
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
  it('stores the document schema as the editor has it and reads the file back as is', async () => {
    const { repository, files, requests } = setup();
    const doc = toDocumentSchema({ schema: ARTICLE });
    assert.deepEqual(await repository.save({ ...SITE, name: 'article', json: doc }), { ok: true });
    const text = files.get(`${SCHEMAS}/article.json`);
    assert.equal(text, JSON.stringify(doc, null, 2));
    assert.equal(requests()[0].opts.headers['Content-Type'], 'application/json');

    const read = await repository.read({ ...SITE, name: 'article' });
    assert.deepEqual(read, { json: doc, raw: text, document: true });
  });

  it('gives a new schema, a duplicate and an import the metadata the specification defines', async () => {
    const { repository, files } = setup();
    const catalog = new SchemaCatalog({ ...SITE, repository });
    const metadata = (name) => stored(files, name).properties.metadata;
    const adobe = toDocumentSchema({ schema: { type: 'object' } }).properties.metadata;

    assert.deepEqual(await catalog.create({ name: 'blank', title: 'Blank' }), { ok: true });
    const blank = stored(files, 'blank');
    assert.equal(isDocumentSchema(blank), true);
    assert.deepEqual(Object.keys(blank.properties), ['metadata', 'data']);
    assert.deepEqual(metadata('blank'), adobe);
    assert.deepEqual(blank.properties.data.properties, {});

    await catalog.create({ name: 'article', title: 'Article', json: ARTICLE });
    assert.deepEqual(metadata('article'), adobe);
    assert.deepEqual(stored(files, 'article').properties.data.properties, ARTICLE.properties);
    assert.deepEqual(stored(files, 'article').$defs, ARTICLE.$defs);

    assert.deepEqual(await catalog.duplicate({ from: 'article', name: 'news' }), { ok: true });
    assert.deepEqual(stored(files, 'news'), stored(files, 'article'));

    const { json } = parseImport(files.get(`${SCHEMAS}/article.json`));
    assert.deepEqual(json, stored(files, 'article'));
    await catalog.create({ name: 'copy', json });
    assert.deepEqual(stored(files, 'copy'), stored(files, 'article'));
    ['blank', 'article', 'news', 'copy'].forEach((name) => {
      assert.equal(validateSchema({ schema: stored(files, name) }).valid, true, name);
    });
  });

  it('shows in the canvas exactly the file it saves', async () => {
    const { repository, files } = setup();
    const catalog = new SchemaCatalog({ ...SITE, repository });
    await catalog.create({ name: 'article', title: 'Article', json: ARTICLE });
    const file = () => files.get(`${SCHEMAS}/article.json`);
    const store = new SchemaStore({ ...SITE, name: 'article', repository });
    assert.equal(await store.load(), true);
    assert.equal(store.document, true);
    assert.equal(stringifySchema(store.model), file());
    assert.deepEqual(store.model.root.children.map((child) => child.key), ['metadata', 'data']);

    const data = store.model.root.children[1];
    const node = createNode('text', { title: 'Lead', siblingKeys: ['body'] });
    assert.equal(store.dispatch(insertNode, { parentId: data.id, node }).ok, true);
    assert.deepEqual(await store.save(), { ok: true });
    assert.equal(file(), stringifySchema(store.model));
    assert.deepEqual(Object.keys(stored(files, 'article').properties.data.properties), ['body', 'lead']);
  });

  it('opens a document schema the SDK wrote without changing it', async () => {
    const { repository, files } = setup();
    const doc = toDocumentSchema({ schema: ARTICLE });
    files.set(`${SCHEMAS}/article.json`, JSON.stringify(doc, null, 2));
    const store = new SchemaStore({ ...SITE, name: 'article', repository });
    await store.load();
    assert.deepEqual(serializeSchema(store.model), doc);
    assert.deepEqual(store.issues.filter((issue) => issue.severity === 'error'), []);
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
    const older = /only supports schemas with the shared Metadata/;
    assert.match(jsonFormat.parse(JSON.stringify(ARTICLE)).error, older);
    assert.match(jsonFormat.parse('null').error, older);
    const plainMetadata = {
      type: 'object',
      required: ['metadata', 'data'],
      properties: { metadata: { type: 'object', properties: {} }, data: ARTICLE },
    };
    assert.match(jsonFormat.parse(JSON.stringify(plainMetadata)).error, older);
  });
});
