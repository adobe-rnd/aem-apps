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
// Models and the Source Bus check are cached per site: each test uses its own site.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { convertJsonToHtml } from '../../../../../tools/deps/da-sc-sdk/dist/index.js';
import { createRecordRepository } from '../../../../../tools/apps/sc-studio/adapters/record-repository.js';
import { createFakeFetch, json, status } from './helpers/fake-fetch.js';

const SCHEMA = { type: 'object', title: 'Offer', properties: { headline: { type: 'string' } } };
const RECORD = { metadata: { schemaName: 'offer', title: 'Spring sale' }, data: { headline: 'Spring sale' } };
const html = (body) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
const pings = [/\/ping\/acme\/bus-/, status(200, { 'x-api-upgrade-available': 'true' })];
const daPing = [/\/ping\//, status(200)];
const repo = (site, rules) => {
  const fake = createFakeFetch([pings, daPing, ...rules]);
  return {
    fake,
    repository: createRecordRepository({
      org: 'acme', site, path: '/offers/spring', daFetch: fake.fetch, token: 'ims-token',
    }),
  };
};

describe('createRecordRepository: the record', () => {
  it('loads the record from its source, through the SDK\'s HTML codec', async () => {
    const { html: source } = convertJsonToHtml({ json: RECORD });
    const { repository, fake } = repo('rec-load', [[/\/source\/acme\/rec-load\/offers\/spring\.html$/, html(source)]]);
    assert.deepEqual((await repository.loadRecord()).data, RECORD.data);
    assert.equal(fake.calls.at(-1).opts.cache, 'no-store');
  });

  it('says a missing record must be created first, and gives other failures their status', async () => {
    const missing = repo('rec-404', []).repository;
    await assert.rejects(missing.loadRecord(), /isn't in Experience Workspace yet/);
    const failing = repo('rec-500', [[/\/source\//, status(500)]]).repository;
    await assert.rejects(failing.loadRecord(), /\(500\)/);
  });

  it('saves the record\'s HTML to its source', async () => {
    const { repository, fake } = repo('rec-save', [[/\/source\//, status(201)]]);
    assert.deepEqual(await repository.saveRecord(RECORD), { ok: true, status: 201 });
    const call = fake.calls.at(-1);
    assert.equal(call.url, 'https://admin.da.live/source/acme/rec-save/offers/spring.html');
    assert.match(await call.opts.body.get('data').text(), /Spring sale/);
  });

  it('reads when EW last saved it from its folder\'s list', async () => {
    const list = [{ name: 'spring', ext: 'html', lastModified: 42 }, { name: 'spring', ext: 'json', lastModified: 7 }];
    const { repository } = repo('rec-list', [['https://admin.da.live/list/acme/rec-list/offers', json(list)]]);
    assert.equal(await repository.lastEdited(), 42);
  });

  it('loads a Helix 6 record from its .json on the Source Bus, as is', async () => {
    const bus = 'https://api.aem.live/acme/sites/bus-load/source/offers/spring.json';
    const { repository, fake } = repo('bus-load', [[bus, json(RECORD)]]);
    assert.deepEqual(await repository.loadRecord(), RECORD);
    assert.equal(fake.calls.at(-1).opts.cache, 'no-store');
  });

  it('reads a missing or empty Helix 6 record as a new one (null), as EW\'s form does', async () => {
    assert.equal(await repo('bus-404', []).repository.loadRecord(), null);
    const empty = repo('bus-empty', [[/spring\.json$/, json({})]]).repository;
    assert.equal(await empty.loadRecord(), null);
  });

  it('lists the Helix 6 models a new record can use: document schemas only, by title', async () => {
    // the shape the Schema Editor saves: the SDK's shared metadata, and the record's data
    const doc = (title) => ({
      title,
      type: 'object',
      properties: {
        metadata: { title: 'Metadata', $ref: 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0' },
        data: { title: 'Data', type: 'object', properties: { headline: { title: 'Headline', type: 'string' } } },
      },
      required: ['metadata', 'data'],
    });
    const bus = 'https://api.aem.live/acme/sites/bus-models/source/.da/forms/schemas';
    const { repository } = repo('bus-models', [
      ['https://admin.da.live/list/acme/bus-models/.da/forms/schemas', json([
        { name: 'offer', ext: 'json' }, { name: 'alert', ext: 'json' }, { name: 'old', ext: 'json' },
        { name: 'legacy', ext: 'html' },
      ])],
      [`${bus}/offer.json`, json(doc('Hotel offer'))],
      [`${bus}/alert.json`, json(doc('Alert'))],
      [`${bus}/old.json`, json({ type: 'object', properties: { headline: { type: 'string' } } })],
    ]);
    assert.deepEqual(await repository.listModels(), [
      { name: 'alert', title: 'Alert' }, { name: 'offer', title: 'Hotel offer' },
    ]);
  });

  it('saves a Helix 6 record as JSON, without its empty values, as EW\'s form does', async () => {
    const { repository, fake } = repo('bus-save', [[/\/source\//, status(201)]]);
    const document = { ...RECORD, data: { headline: 'Spring sale', body: '', tags: [] } };
    assert.deepEqual(await repository.saveRecord(document), { ok: true, status: 201 });
    const call = fake.calls.at(-1);
    assert.equal(call.url, 'https://api.aem.live/acme/sites/bus-save/source/offers/spring.json');
    assert.equal(call.opts.method, 'POST');
    assert.equal(call.opts.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(call.opts.body), RECORD);
  });

  it('reads when a Helix 6 record was last saved from its .json in the list', async () => {
    const list = [{ name: 'spring', ext: 'html', lastModified: 42 }, { name: 'spring', ext: 'json', lastModified: 7 }];
    const { repository } = repo('bus-list', [['https://admin.da.live/list/acme/bus-list/offers', json(list)]]);
    assert.equal(await repository.lastEdited(), 7);
  });

  it('says it couldn\'t read the list (null), which is not "never saved" (0)', async () => {
    const empty = repo('rec-empty', [['https://admin.da.live/list/acme/rec-empty/offers', json([])]]);
    assert.equal(await empty.repository.lastEdited(), 0);
    const down = repo('rec-down', [[/\/list\//, status(503)]]);
    assert.equal(await down.repository.lastEdited(), null);
  });
});

describe('createRecordRepository: the model', () => {
  const doc = `<body><main><div><pre><code>${JSON.stringify(SCHEMA)}</code></pre></div></main></body>`;

  it('reads a model from its .html document, then from the cache, as copies', async () => {
    const { repository, fake } = repo('model-html', [[/\.da\/forms\/schemas\/offer\.html$/, html(doc)]]);
    const first = await repository.loadSchema('offer');
    assert.deepEqual(first, SCHEMA);
    first.title = 'changed';
    assert.equal((await repository.loadSchema('offer')).title, 'Offer');
    assert.equal(fake.calls.filter((c) => /schemas/.test(c.url)).length, 1);
  });

  it('reads a Helix 6 model from the Source Bus as JSON', async () => {
    const { repository } = repo('bus-model', [[/api\.aem\.live\/acme\/sites\/bus-model\/source\/\.da\/forms\/schemas\/offer\.json$/, json(SCHEMA)]]);
    assert.deepEqual(await repository.loadSchema('offer'), SCHEMA);
  });

  it('reads a model again after a failed read', async () => {
    let code = 500;
    const { repository } = repo('model-retry', [[/schemas\/offer\.html$/, () => (code === 500 ? new Response(null, { status: 500 }) : html(doc))]]);
    await assert.rejects(repository.loadSchema('offer'), /\(500\)/);
    code = 200;
    assert.deepEqual(await repository.loadSchema('offer'), SCHEMA);
  });
});

describe('createRecordRepository: AEM', () => {
  it('asks AEM\'s admin API for the status, with the content source token', async () => {
    const { repository, fake } = repo('aem-status', [[/admin\.hlx\.page\/status\//, json({ preview: { status: 200 }, live: { status: 404 } })]]);
    const result = await repository.status();
    assert.deepEqual(result, {
      ok: true, status: 200, preview: { status: 200 }, live: { status: 404 },
    });
    const call = fake.calls.at(-1);
    assert.equal(call.url, 'https://admin.hlx.page/status/acme/aem-status/main/offers/spring');
    assert.equal(call.opts.method, 'GET');
    assert.equal(call.opts.headers['x-content-source-authorization'], 'Bearer ims-token');
  });

  it('previews through api.aem.live on a Helix 6 site', async () => {
    const { repository, fake } = repo('bus-preview', [[/api\.aem\.live\/acme\/sites\/bus-preview\/preview/, status(200)]]);
    assert.deepEqual(await repository.run('preview'), { ok: true, status: 200 });
    assert.equal(fake.calls.at(-1).url, 'https://api.aem.live/acme/sites/bus-preview/preview/offers/spring.json');
    assert.equal(fake.calls.at(-1).opts.method, 'POST');
  });
});
