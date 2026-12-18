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
// The index and the sheets are cached per site for the page's life: each test uses its own site.
import {
  afterEach, beforeEach, describe, it,
} from 'node:test';
import assert from 'node:assert/strict';
import {
  publishedRecords, recordNames, referenceChoices, taxonomySheet, tierIndex,
} from '../../../../../tools/apps/sc-studio/adapters/site-data.js';
import { SC_API } from '../../../../../tools/apps/sc-studio/core/routes.js';
import { createFakeFetch, json, status } from './helpers/fake-fetch.js';

const INDEX = {
  data: [
    { path: '/alerts/torres', metadata: { schemaName: 'trail-alert' }, data: { title: 'Torres del Paine open' } },
    { path: '/adventures/w-trek', metadata: { schemaName: 'adventure' }, data: { headline: 'Walk the W', image: 'https://x/y.jpg' } },
    { path: '/adventures/alps', metadata: { schemaName: 'adventure' }, data: { headline: 'Alpine huts' } },
  ],
};

let fake;
const realFetch = global.fetch;
beforeEach(() => {
  fake = createFakeFetch([[/\/live\/acme\/index-/, json(INDEX)], [/\/live\/acme\/down\//, status(500)]]);
  global.fetch = fake.fetch;
});
afterEach(() => { global.fetch = realFetch; });

describe('the site\'s published records', () => {
  it('load once per site from the Structured Content API\'s live index', async () => {
    const doc = { org: 'acme', site: 'index-once' };
    assert.equal((await publishedRecords(doc)).length, 3);
    await recordNames(doc);
    await referenceChoices(doc, { schemas: [] });
    assert.deepEqual(fake.calls.map((c) => c.url), [`${SC_API}/live/acme/index-once/query.json?limit=1000`]);
  });

  it('are none when the index can\'t be read', async () => {
    assert.deepEqual(await publishedRecords({ org: 'acme', site: 'down' }), []);
  });

  it('name each record by its title-like field', async () => {
    const names = await recordNames({ org: 'acme', site: 'index-names' });
    assert.equal(names.get('/alerts/torres'), 'Torres del Paine open');
    assert.equal(names.get('/adventures/w-trek'), 'Walk the W');
  });
});

describe('referenceChoices', () => {
  it('lists the records of the models a field allows, by name', async () => {
    const choices = await referenceChoices({ org: 'acme', site: 'index-refs' }, { schemas: ['adventure'] });
    assert.deepEqual(choices.map((c) => c.value), ['/adventures/alps', '/adventures/w-trek']);
    assert.equal(choices[0].label, 'Alpine huts  ·  /adventures/alps');
  });

  it('lists every record when the field names no model', async () => {
    assert.equal((await referenceChoices({ org: 'acme', site: 'index-all' }, { schemas: [] })).length, 3);
  });
});

describe('taxonomySheet', () => {
  it('reads the sheet from EW once per path, with the author\'s sign-in', async () => {
    const rows = [{ tag: 'hiking', title: 'Hiking', category: 'topic' }];
    const da = createFakeFetch([['https://admin.da.live/source/acme/tags/taxonomy.json', json({ data: rows })]]);
    const doc = { org: 'acme', site: 'tags' };
    assert.deepEqual(await taxonomySheet(doc, da.fetch, '/taxonomy'), rows);
    await taxonomySheet(doc, da.fetch, '/taxonomy');
    assert.equal(da.calls.length, 1);
    assert.equal(da.calls[0].opts.cache, 'no-store');
  });

  it('is empty when the sheet is missing', async () => {
    const da = createFakeFetch([]);
    assert.deepEqual(await taxonomySheet({ org: 'acme', site: 'no-tags' }, da.fetch, '/taxonomy'), []);
  });
});

describe('tierIndex', () => {
  const site = { org: 'acme', site: 'tiers' };

  it('reads a tier\'s index from the Structured Content API, never from the cache', async () => {
    const served = createFakeFetch([[`${SC_API}/preview/acme/tiers/query.json?limit=1000`, json(INDEX)]]);
    assert.deepEqual(await tierIndex(site, 'preview', served.fetch), INDEX.data);
    assert.equal(served.calls[0].opts.cache, 'no-store');
  });

  it('is empty when the index can\'t be read: refused, offline, or without data', async () => {
    assert.deepEqual(await tierIndex(site, 'live', createFakeFetch([[/query/, status(404)]]).fetch), []);
    const offline = createFakeFetch([[/query/, () => { throw new Error('offline'); }]]);
    assert.deepEqual(await tierIndex(site, 'live', offline.fetch), []);
    assert.deepEqual(await tierIndex(site, 'live', createFakeFetch([[/query/, json({})]]).fetch), []);
  });
});
