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
import {
  counterparts, localizedPaths, locationOf, parseLocations, sourceChain,
} from '../../../../../../tools/apps/sc-studio/core/model/locations.js';

const SHEET = [
  { path: '/en-us', language: 'en-US', label: 'United States' },
  {
    path: '/en-ca/', language: 'en-CA', source: '/en-us', actions: 'rollout', missingPages: 'linked',
  },
  {
    path: 'fr-ca', language: 'fr-CA', label: 'Canada (French)', source: '/en-ca', actions: 'translate',
  },
  { path: '/ja', language: 'ja', source: 'other-site:/en' },
  { path: '/broken', label: 'no language' },
];
const locs = parseLocations(SHEET);

test('parseLocations: rows as Multi-site Management reads them', () => {
  assert.deepEqual(locs.map((l) => l.path), ['/en-us', '/en-ca', '/fr-ca', '/ja']);
  assert.equal(locs[1].source, '/en-us');
  assert.equal(locs[1].linked, true);
  assert.deepEqual(locs[2].actions, ['translate']);
  assert.equal(locs[1].label, 'en-CA', 'no label: the language');
  assert.equal(locs[3].source, '', 'another site: not followed');
  assert.deepEqual(parseLocations(undefined), []);
});

test('locationOf: the longest folder that holds the path; a root location holds the rest', () => {
  assert.equal(locationOf('/fr-ca/offers/spring', locs).path, '/fr-ca');
  assert.equal(locationOf('/en-usa/offers', locs), null, 'a folder prefix is not a match');
  const withRoot = parseLocations([{ path: '/', language: 'en' }, { path: '/fr', language: 'fr', source: '/' }]);
  assert.equal(locationOf('/offers/spring', withRoot).path, '/');
  assert.equal(locationOf('/fr/offers/spring', withRoot).path, '/fr');
});

test('counterparts: the same record path in every location', () => {
  assert.deepEqual(counterparts('/en-ca/offers/spring', locs).map((c) => c.path), [
    '/en-us/offers/spring', '/en-ca/offers/spring', '/fr-ca/offers/spring', '/ja/offers/spring',
  ]);
  assert.deepEqual(counterparts('/elsewhere/x', locs), []);
});

test('sourceChain: up the sources, cycle-safe', () => {
  assert.deepEqual(sourceChain(locs[2], locs).map((l) => l.path), ['/fr-ca', '/en-ca', '/en-us']);
  const loop = parseLocations([{ path: '/a', language: 'a', source: '/b' }, { path: '/b', language: 'b', source: '/a' }]);
  assert.deepEqual(sourceChain(loop[0], loop).map((l) => l.path), ['/a', '/b']);
});

test('localizedPaths: the reference in the record\'s location first, then its sources, then as stored', () => {
  assert.deepEqual(localizedPaths('/en-us/alerts/storm', '/fr-ca/offers/spring', locs), [
    '/fr-ca/alerts/storm', '/en-ca/alerts/storm', '/en-us/alerts/storm',
  ]);
  assert.deepEqual(localizedPaths('/alerts/storm', '/fr-ca/offers/spring', locs), ['/alerts/storm'], 'outside every location');
  assert.deepEqual(localizedPaths('/en-us/a', '/en-us/b', locs), ['/en-us/a']);
  assert.deepEqual(localizedPaths('/en-us/a', '/fr-ca/b', []), ['/en-us/a'], 'no locations');
});

test('localeStates: each copy\'s state, whether its source changed, and what can be translated', async () => {
  const { localeStates } = await import('../../../../../../tools/apps/sc-studio/core/model/locations.js');
  const sheet = parseLocations([
    { path: '/en', language: 'en', label: 'English' },
    {
      path: '/fr', language: 'fr', label: 'French', source: '/en', actions: 'translate', missingPages: 'linked',
    },
    {
      path: '/de', language: 'de', label: 'German', source: '/en', actions: 'translate',
    },
    {
      path: '/it', language: 'it', label: 'Italian', source: '/en', actions: 'rollout',
    },
    {
      path: '/es', language: 'es', label: 'Spanish', source: '/en', actions: 'translate',
    },
  ]);
  const copy = (i, own, edited = null) => ({
    location: sheet[i], path: `${sheet[i].path}/offers/spring`, own, edited,
  });
  const en = { path: '/en/offers/spring', language: 'en' };
  const rows = localeStates([copy(0, true, 200), copy(1, false), copy(2, true, 100), copy(3, true, 100), copy(4, true, 300)], '/en/offers/spring');
  assert.deepEqual(rows.map(({ label, ...r }) => [label, r.state, r.current, r.stale, r.from]), [
    ['English', 'own', true, undefined, undefined],
    ['French', 'inherited', false, undefined, en],
    ['German', 'own', false, true, en],
    ['Italian', 'own', false, true, undefined],
    ['Spanish', 'own', false, undefined, undefined],
  ]);
  const opened = localeStates([copy(0, true, 200), copy(2, true, 100)], '/de/offers/spring');
  assert.equal(opened[1].from, undefined, 'the open record is never replaced');
  assert.equal(opened[1].stale, true, 'but it says its source changed after it');
  const unknown = localeStates([copy(0, true, 200), copy(2, true, null)], '/en/offers/spring');
  assert.equal(unknown[1].stale, undefined, 'a copy whose save time is unknown isn\'t flagged');
  assert.deepEqual(rows.map((r) => [r.via, r.source]), [
    ['', undefined], ['translate', 'English'], ['translate', 'English'], ['rollout', 'English'],
    ['translate', 'English'],
  ], 'how each location gets its copies, and from where');
});

test('localeStates: a location whose source has no copy either waits for it', async () => {
  const { localeStates } = await import('../../../../../../tools/apps/sc-studio/core/model/locations.js');
  // fr-ca translates from en-ca, which rolls out from en-us: en-ca has no copy yet
  const copies = [[0, true, 100], [1, false], [2, false]].map(([i, own, edited = null]) => ({
    location: locs[i], path: `${locs[i].path}/offers/spring`, own, edited,
  }));
  const [, enCa, frCa] = localeStates(copies, '/en-us/offers/spring');
  assert.equal(enCa.waiting, undefined, 'its source has a copy: it can be rolled out');
  assert.equal(frCa.waiting, true);
  assert.equal(frCa.from, undefined, 'nothing to translate from yet');
  assert.equal(frCa.source, 'en-CA');
});

test('localeBadge: what each row is called, and what to do about it', async () => {
  const { localeBadge } = await import('../../../../../../tools/apps/sc-studio/core/model/locations.js');
  const row = (more) => ({
    current: false, state: 'own', via: 'translate', source: 'English', ...more,
  });
  const from = { path: '/en/offers/spring', language: 'en' };
  assert.deepEqual(localeBadge(row({ current: true })), { label: 'This record', tone: 'info' });
  assert.deepEqual(localeBadge(row({ current: true, stale: true })), { label: 'This record', tone: 'info', hint: 'English changed after this copy' });
  assert.deepEqual(localeBadge(row({})), { label: 'Translated', tone: 'ok' });
  assert.deepEqual(localeBadge(row({ via: 'rollout' })), { label: 'Rolled out', tone: 'ok' });
  assert.deepEqual(localeBadge(row({ via: '', source: undefined })), { label: 'Source', tone: 'ok' });
  assert.deepEqual(localeBadge(row({ via: '' })), { label: 'Own copy', tone: 'ok' });
  assert.deepEqual(localeBadge(row({ stale: true, from })), { label: 'Out of date', tone: 'warn', hint: 'English changed after this copy' });
  assert.deepEqual(localeBadge(row({ stale: true, via: 'rollout' })), { label: 'Out of date', tone: 'warn', hint: 'Roll it out again in Multi-site Management' });
  assert.deepEqual(localeBadge(row({ stale: true })), { label: 'Out of date', tone: 'warn', hint: 'Translate it again in Multi-site Management' }, 'Studio can\'t (a source in another site)');
  assert.deepEqual(localeBadge(row({ stale: true, via: '' })), { label: 'Out of date', tone: 'warn', hint: 'English changed after this copy' }, 'neither translates nor rolls out');
  assert.deepEqual(localeBadge(row({ state: 'inherited' })), { label: 'Uses English', tone: 'muted' });
  assert.deepEqual(localeBadge(row({ state: 'inherited', waiting: true })), { label: 'Not translated', tone: 'muted', hint: 'Needs English first' }, 'its source has nothing to serve');
  assert.deepEqual(localeBadge(row({ state: 'inherited', source: undefined, from })), { label: 'Not translated', tone: 'muted' }, 'no source: not "Uses undefined"');
  assert.deepEqual(localeBadge(row({ state: 'missing' })), { label: 'Not translated', tone: 'muted', hint: 'Translate in Multi-site Management' }, 'Studio can\'t translate it (a source in another site)');
  assert.deepEqual(localeBadge(row({ state: 'missing', from })), { label: 'Not translated', tone: 'muted' });
  assert.deepEqual(localeBadge(row({ state: 'missing', waiting: true })), { label: 'Not translated', tone: 'muted', hint: 'Needs English first' });
  assert.deepEqual(localeBadge(row({ state: 'missing', via: 'rollout' })), { label: 'Not rolled out', tone: 'muted', hint: 'Roll out in Multi-site Management' });
  assert.deepEqual(localeBadge(row({ state: 'missing', via: '' })), { label: 'Not created', tone: 'muted' });
});

test('outOfDateTab: the Locales tab\'s badge and what it says, or nothing', async () => {
  const { outOfDateTab } = await import('../../../../../../tools/apps/sc-studio/core/model/locations.js');
  assert.deepEqual(outOfDateTab([{ stale: true }, {}]), { badge: '1', alert: '1 copy out of date' });
  assert.deepEqual(
    outOfDateTab([{ stale: true }, { stale: true }]),
    { badge: '2', alert: '2 copies out of date' },
  );
  assert.deepEqual(outOfDateTab([{}]), { badge: '', alert: '' });
  assert.deepEqual(outOfDateTab(null), { badge: '', alert: '' }, 'no locales');
});
