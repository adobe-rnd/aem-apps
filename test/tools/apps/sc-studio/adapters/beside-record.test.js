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
import { convertJsonToHtml } from '../../../../../tools/deps/da-sc-sdk/dist/index.js';
import { ensureRecord, readInternalMetadata, saveInternalMetadata } from '../../../../../tools/apps/sc-studio/adapters/beside-record.js';
import { createFakeFetch, status } from './helpers/fake-fetch.js';

const doc = { org: 'acme', site: 'shop', path: '/offers/spring' };
const html = (data) => new Response(convertJsonToHtml({ json: { metadata: { schemaName: 'offer' }, data } }).html);
const INTERNAL = 'https://admin.da.live/source/acme/shop/.metadata/offers/spring.html';
const RECORD = 'https://admin.da.live/source/acme/shop/offers/spring.html';

describe('readInternalMetadata', () => {
  it('reads the data of the record\'s metadata document', async () => {
    const fake = createFakeFetch([[INTERNAL, () => html({ owner: 'ana' })]]);
    assert.deepEqual(await readInternalMetadata(fake.fetch, doc), { owner: 'ana' });
    assert.equal(fake.calls[0].opts.cache, 'no-store');
  });

  it('is {} when there is none yet (404), and throws for any other refusal', async () => {
    const none = createFakeFetch([[INTERNAL, status(404)]]);
    assert.deepEqual(await readInternalMetadata(none.fetch, doc), {});
    const denied = createFakeFetch([[INTERNAL, status(403)]]);
    await assert.rejects(readInternalMetadata(denied.fetch, doc), /internal metadata \(403\)/);
  });
});

describe('saveInternalMetadata', () => {
  it('writes the document with the model\'s name, and says whether DA took it', async () => {
    const fake = createFakeFetch([[INTERNAL, status(201)]]);
    const saved = await saveInternalMetadata(fake.fetch, doc, 'offer', { owner: 'ana' });
    assert.deepEqual(saved, { ok: true, status: 201 });
    assert.equal(fake.calls[0].opts.method, 'POST');
    assert.match(await fake.calls[0].opts.body.get('data').text(), /ana/);
    const refused = createFakeFetch([[INTERNAL, status(500)]]);
    assert.deepEqual(await saveInternalMetadata(refused.fetch, doc, 'offer', {}), { ok: false, status: 500 });
  });

  it('is not ok, with no status, when offline', async () => {
    const fake = createFakeFetch([[INTERNAL, () => { throw new Error('offline'); }]]);
    assert.deepEqual(await saveInternalMetadata(fake.fetch, doc, 'offer', {}), { ok: false, status: undefined });
  });
});

describe('ensureRecord', () => {
  it('leaves a record that is there', async () => {
    const fake = createFakeFetch([[RECORD, () => html({})]]);
    await ensureRecord(fake.fetch, doc, 'offer');
    assert.equal(fake.calls.length, 1);
  });

  it('creates an empty record of the model when there is none (404)', async () => {
    const answer = (url, opts) => new Response(null, { status: opts.method === 'POST' ? 201 : 404 });
    const fake = createFakeFetch([[RECORD, answer]]);
    await ensureRecord(fake.fetch, doc, 'offer');
    const post = fake.calls.find((c) => c.opts.method === 'POST');
    assert.match(await post.opts.body.get('data').text(), /offer/);
  });

  it('throws when it can\'t read or create it', async () => {
    const denied = createFakeFetch([[RECORD, status(403)]]);
    await assert.rejects(ensureRecord(denied.fetch, doc, 'offer'), /Couldn't read \/offers\/spring \(403\)/);
    const refused = createFakeFetch([[RECORD, (url, opts) => new Response(null, { status: opts.method === 'POST' ? 500 : 404 })]]);
    await assert.rejects(ensureRecord(refused.fetch, doc, 'offer'), /Couldn't create \/offers\/spring \(500\)/);
  });
});
