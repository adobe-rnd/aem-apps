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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aemAdminUrl, changedFields, lastModifiedOf, listUrl, references, sourceBusVersions, sourceUrl,
  versionRows,
} from '../../../../../../tools/apps/sc-studio/core/model/record-helpers.js';

test('admin URLs: admin.hlx.page for DA sites, api.aem.live for Source Bus sites', () => {
  const doc = { org: 'o', site: 's', path: '/alerts/fire-ban' };
  assert.equal(aemAdminUrl('preview', doc, false), 'https://admin.hlx.page/preview/o/s/main/alerts/fire-ban');
  assert.equal(aemAdminUrl('live', doc, true), 'https://api.aem.live/o/sites/s/live/alerts/fire-ban');
  assert.equal(aemAdminUrl('status', doc, true), 'https://api.aem.live/o/sites/s/status/alerts/fire-ban');
});

test('history rows: newest first, saved versions keep their copy, duplicates collapse', () => {
  const rows = versionRows([
    { timestamp: 100, users: [{ email: 'a@x' }] },
    {
      timestamp: 300, users: [{ email: 'b@x' }], url: '/versionsource/o/s/v1/f.html', label: 'Published',
    },
    {
      timestamp: 300, users: [{ email: 'b@x' }], url: '/versionsource/o/s/v1/f.html', label: 'Published',
    },
    { timestamp: 200, users: [] },
    { users: [] },
  ]);
  assert.deepEqual(rows.map((r) => [r.at, r.url ? 'saved' : 'edit', r.label, r.by]), [
    [300, 'saved', 'Published', 'b@x'],
    [200, 'edit', '', ''],
    [100, 'edit', '', 'a@x'],
  ]);
  assert.deepEqual(versionRows(null), []);
});

test('source bus versions: history entries take their snapshot\'s copy and label, lone snapshots follow', () => {
  const base = 'https://api.aem.live/o/sites/s/source/r.html/.versions';
  const list = sourceBusVersions(
    [
      {
        version: 'V1', 'version-date': '2026-12-04T10:00:00.000Z', 'version-by': 'a@x', 'version-comment': 'Published',
      },
      { version: 'V0', 'version-date': '2026-12-01T10:00:00.000Z', 'version-by': 'c@x' },
    ],
    [
      { timestamp: 300, users: ['b@x'], operation: 'edit' },
      {
        timestamp: 200, users: ['a@x'], operation: 'version', snapshot: 'V1',
      },
      { timestamp: 100, users: [], operation: 'create' },
    ],
    base,
  );
  assert.deepEqual(versionRows(list).map((r) => [r.at, r.url, r.label, r.by]), [
    [Date.parse('2026-12-01T10:00:00.000Z'), `${base}/V0`, '', 'c@x'],
    [300, '', '', 'b@x'],
    [200, `${base}/V1`, 'Published', 'a@x'],
    [100, '', '', ''],
  ]);
  assert.deepEqual(sourceBusVersions(null, undefined, base), []);
  assert.deepEqual(versionRows(sourceBusVersions([], [{ timestamp: 5, users: ['z@x'] }], base)), [{
    at: 5, by: 'z@x', emails: ['z@x'], label: '', url: '',
  }]);
});

test('compare: only the fields that changed, values as text', () => {
  assert.deepEqual(
    changedFields({ title: 'Fire ban', details: 'Same', tags: ['a'] }, {
      title: 'Fire ban!!', details: 'Same', tags: ['a', 'b'], extra: 1,
    }),
    [
      { key: 'title', then: 'Fire ban', now: 'Fire ban!!' },
      { key: 'tags', then: '["a"]', now: '["a","b"]' },
      { key: 'extra', then: '', now: '1' },
    ],
  );
  assert.deepEqual(changedFields({ a: 1 }, { a: 1 }), []);
});

test('references: who uses this record (however deep), what it uses, records only', () => {
  const isi = '/safety-info/corvanta-isi';
  const entries = [
    { path: '/drugs/corvanta', metadata: { schemaName: 'drug' }, data: { name: 'Corvanta', isi } },
    { path: '/landing-pages/heart', metadata: { schemaName: 'landing-page' }, data: { title: 'Heart month', sections: [{ type: 'isi', ref: isi }] } },
    { path: '/drugs/corvanta', metadata: { schemaName: 'drug' }, data: { name: 'older copy', isi } },
    { path: '/.da/forms/schemas/drug', metadata: {}, data: {} },
    { path: '/medication-guides/corvanta', metadata: { schemaName: 'medication-guide' }, data: { title: 'Corvanta guide' } },
    { path: isi, metadata: { schemaName: 'safety-info' }, data: { title: 'Corvanta ISI' } },
  ];
  const { usedBy, uses } = references(entries, isi, { title: 'Corvanta ISI', drug: '/drugs/corvanta', guide: '/medication-guides/corvanta' });
  assert.deepEqual(usedBy, [
    { path: '/drugs/corvanta', name: 'Corvanta', model: 'drug' },
    { path: '/landing-pages/heart', name: 'Heart month', model: 'landing-page' },
  ]);
  assert.deepEqual(uses.map((r) => r.path), ['/drugs/corvanta', '/medication-guides/corvanta']);
});

test('listing URLs: DA\'s list, or the Source Bus\'s folder for a Helix 6 site', () => {
  const site = { org: 'o', site: 's' };
  assert.equal(listUrl(site, '/offers', false), 'https://admin.da.live/list/o/s/offers');
  assert.equal(listUrl(site, '', false), 'https://admin.da.live/list/o/s');
  assert.equal(listUrl(site, '/offers', true), 'https://api.aem.live/o/sites/s/source/offers/');
});

test('lastModifiedOf: a record\'s own .html in its folder\'s listing, not a sibling or another type', () => {
  const listing = [
    { name: 'spring', ext: 'json', lastModified: 7 },
    { name: 'spring', ext: 'html', lastModified: 42 },
    { name: 'summer', ext: 'html', lastModified: 9 },
  ];
  assert.equal(lastModifiedOf(listing, '/offers/spring'), 42);
  assert.equal(lastModifiedOf(listing, '/offers/autumn'), undefined);
  assert.equal(lastModifiedOf(null, '/offers/spring'), undefined);
  assert.equal(lastModifiedOf(listing, '/spring'), 42, 'a record at the site\'s root');
  assert.equal(lastModifiedOf(listing, '/offers/spring', 'json'), 7, 'a Helix 6 record is its .json');
});

test('source URLs: DA\'s source, or the Source Bus\'s for a Helix 6 site', () => {
  const site = { org: 'o', site: 's' };
  assert.equal(sourceUrl(site, '/offers/spring.html', false), 'https://admin.da.live/source/o/s/offers/spring.html');
  assert.equal(sourceUrl(site, '/offers/spring.html', true), 'https://api.aem.live/o/sites/s/source/offers/spring.html');
});
