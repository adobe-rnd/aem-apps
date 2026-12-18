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
import test from 'node:test';
import assert from 'node:assert/strict';
import { localizedRecords, readLocales, siteLocations } from '../../../../../tools/apps/sc-studio/adapters/locales.js';
import { createFakeFetch, json, status } from './helpers/fake-fetch.js';

const CONFIG = {
  ':names': ['locations'],
  locations: {
    data: [
      { path: '/en', language: 'en', label: 'English' },
      {
        path: '/fr', language: 'fr', label: 'French', source: '/en', missingPages: 'linked', actions: 'translate',
      },
      {
        path: '/de', language: 'de', label: 'German', source: '/en',
      },
      {
        path: '/it', language: 'it', label: 'Italian', source: '/en',
      },
    ],
  },
};
const doc = { org: 'acme', site: `locales-${Math.random().toString(36).slice(2)}`, path: '/en/offers/spring' };
const configAt = (site) => `https://admin.da.live/config/acme/${site}`;

test('siteLocations: the locations sheet, or none when the config has none or fails', async () => {
  const ok = createFakeFetch([[configAt(doc.site), json(CONFIG)]]);
  assert.deepEqual((await siteLocations(doc, 't', ok.fetch)).map((l) => l.path), ['/en', '/fr', '/de', '/it']);
  const down = createFakeFetch([[configAt(doc.site), status(500)]]);
  assert.deepEqual(await siteLocations(doc, 't', down.fetch), []);
});

test('readLocales: each location\'s copy: its own, inherited from the source, or missing', async () => {
  const config = createFakeFetch([[configAt(doc.site), json(CONFIG)]]);
  const da = createFakeFetch([
    [/admin\.hlx\.page\/ping/, status(200)],
    [/\/source\/acme\/.*\/it\/offers\/spring\.html$/, status(200)],
  ]);
  const locales = await readLocales({
    doc, daFetch: da.fetch, token: 't', request: config.fetch,
  });
  assert.deepEqual(locales.map((l) => [l.path, l.state, l.current]), [
    ['/en/offers/spring', 'own', true],
    ['/fr/offers/spring', 'inherited', false],
    ['/de/offers/spring', 'missing', false],
    ['/it/offers/spring', 'own', false],
  ]);
  assert.deepEqual(locales[1].from, { path: '/en/offers/spring', language: 'en' }, 'French translates from English');
  assert.equal(locales[2].from, undefined, 'German doesn\'t translate');
  const none = createFakeFetch([[configAt(doc.site), json({})]]);
  assert.equal(await readLocales({
    doc, daFetch: da.fetch, token: 't', request: none.fetch,
  }), null);
});

test('readLocales: a translated copy older than its source can be translated again', async () => {
  const config = createFakeFetch([[configAt(doc.site), json(CONFIG)]]);
  const listing = (lastModified) => json([{ name: 'spring', ext: 'html', lastModified }]);
  const da = (fr) => createFakeFetch([
    [/admin\.hlx\.page\/ping/, status(200)],
    [/\/source\/acme\/.*\/fr\/offers\/spring\.html$/, status(200)],
    [`https://admin.da.live/list/acme/${doc.site}/en/offers`, listing(200)],
    [`https://admin.da.live/list/acme/${doc.site}/fr/offers`, fr],
  ]);
  const french = async (fr) => (await readLocales({
    doc, daFetch: da(fr).fetch, token: 't', request: config.fetch,
  }))[1];
  assert.deepEqual(await french(listing(100)), {
    label: 'French',
    language: 'fr',
    path: '/fr/offers/spring',
    current: false,
    state: 'own',
    via: 'translate',
    source: 'English',
    from: { path: '/en/offers/spring', language: 'en' },
    stale: true,
  });
  assert.equal((await french(listing(300))).from, undefined, 'saved after the source');
  assert.equal((await french(status(500))).from, undefined, 'its folder can\'t be read');
});

test('readLocales with publishing: each own copy\'s publish state, from AEM\'s status', async () => {
  const config = createFakeFetch([[configAt(doc.site), json(CONFIG)]]);
  const at = (t) => ({ lastModified: new Date(t).toUTCString() });
  const da = createFakeFetch([
    [/admin\.hlx\.page\/ping/, status(200)],
    [/\/source\/acme\/.*\/it\/offers\/spring\.html$/, status(200)],
    [/admin\.hlx\.page\/status\/acme\/.*\/en\/offers\/spring/, json({ preview: at(2000), live: at(2000) })],
    [/admin\.hlx\.page\/status\/acme\/.*\/it\/offers\/spring/, status(500)],
  ]);
  const rows = await readLocales({
    doc, daFetch: da.fetch, token: 't', request: config.fetch, publishing: true,
  });
  // English is published; Italian's status fails (500), so it shows none, not Draft; the rest
  // have no copy
  assert.deepEqual(rows.map((l) => l.publish?.label), ['Published', undefined, undefined, undefined]);
  const statusCalls = da.calls.filter((c) => /admin\.hlx\.page\/status/.test(c.url));
  assert.equal(statusCalls.length, 2, 'asked for own copies only');
});

test('localizedRecords: the record\'s own location first, then the source, then as stored', async () => {
  const records = { '/en/alerts/storm': { data: { title: 'Storm' } }, '/fr/alerts/storm': { data: { title: 'Tempête' } } };
  const reads = [];
  const recordOf = async (p) => { reads.push(p); return records[p] ?? null; };
  const locations = siteLocations(doc, 't', createFakeFetch([[configAt(doc.site), json(CONFIG)]]).fetch);
  const fromFr = localizedRecords(recordOf, locations, '/fr/offers/spring');
  assert.deepEqual(await fromFr('/en/alerts/storm'), { data: { title: 'Tempête' }, path: '/fr/alerts/storm' });
  const fromDe = localizedRecords(recordOf, locations, '/de/offers/spring');
  assert.deepEqual(await fromDe('/en/alerts/storm'), { data: { title: 'Storm' } }, 'no German copy: the source\'s, at its own path');
  assert.deepEqual(reads, ['/fr/alerts/storm', '/de/alerts/storm', '/en/alerts/storm']);
});
