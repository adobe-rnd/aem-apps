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
  FORM, STUDIO, addEditorPaths, addSiteSettings, asMultiSheet, except, folderPath, fromRows,
  parseChannel, sheetRows,
} from '../../../../../tools/apps/sc-studio/scripts/setup-site.mjs';

const multi = (sheets) => ({ ...Object.fromEntries(Object.entries(sheets).map(([k, rows]) => [k, { total: rows.length, data: rows }])), ':names': Object.keys(sheets), ':type': 'multi-sheet' });

test('folderPath normalises slashes', () => {
  assert.equal(folderPath('offers/'), '/offers');
  assert.equal(folderPath('/a/b'), '/a/b');
});

test('parseChannel: a row, a default device, and errors', () => {
  assert.deepEqual(parseChannel('offer|App|https://x.app/?tier={tier}|phone'), {
    schema: 'offer', label: 'App', url: 'https://x.app/?tier={tier}', device: 'phone',
  });
  assert.equal(parseChannel('|Every record|https://x.app').device, 'desktop');
  assert.ok(parseChannel('offer|App|http://x.app|desktop') instanceof Error);
  assert.ok(!(parseChannel('offer|Local|http://localhost:3000/|desktop') instanceof Error));
  assert.ok(parseChannel('offer|App|https://x.app|watch') instanceof Error);
  assert.ok(parseChannel('offer||https://x.app') instanceof Error);
});

test('asMultiSheet: none, one sheet, several', () => {
  assert.deepEqual(asMultiSheet(null)[':names'], []);
  const one = asMultiSheet({ ':type': 'sheet', data: [{ key: 'a', value: '1' }] });
  assert.equal(one[':type'], 'multi-sheet');
  assert.deepEqual(one.data.data, [{ key: 'a', value: '1' }]);
});

test('addEditorPaths adds, keeps, and re-points only its own folders', () => {
  const org = multi({
    data: [
      { key: 'editor.path', value: `/o/s/kept=${STUDIO}` },
      { key: 'editor.path', value: '/o/s/old=https://da.live/form#' },
      { key: 'editor.path', value: '/o/other/x=https://da.live/canvas#' },
    ],
    permissions: [{ path: '/s/ + **', groups: 'a@b.c', actions: 'write' }],
  });
  const { cfg, changes } = addEditorPaths(org, 'o', 's', ['/kept', 'old', '/new/']);
  const values = cfg.data.data.map((r) => r.value);
  assert.deepEqual(values, [`/o/s/kept=${STUDIO}`, `/o/s/old=${STUDIO}`, '/o/other/x=https://da.live/canvas#', `/o/s/new=${STUDIO}`]);
  assert.equal(changes.length, 2);
  assert.match(changes[0], /re-point/);
  assert.equal(except(cfg, ['data']), except(org, ['data']), 'permissions untouched');
  assert.equal(org.data.data[1].value, '/o/s/old=https://da.live/form#', 'input not mutated');
});

test('addEditorPaths: nothing to do', () => {
  const org = multi({ data: [{ key: 'editor.path', value: `/o/s/a=${STUDIO}` }] });
  assert.deepEqual(addEditorPaths(org, 'o', 's', ['/a']).changes, []);
});

test('addSiteSettings: new site gets channels', () => {
  const { cfg, changes } = addSiteSettings(null, [parseChannel('offer|App|https://x.app|desktop')]);
  assert.deepEqual(cfg[':names'], ['channels']);
  assert.equal(cfg.channels.data[0].label, 'App');
  assert.equal(changes.length, 1);
});

test('addSiteSettings: an existing channels-first config gets its data sheet first, and says so', () => {
  const channelsFirst = {
    ':names': ['channels', 'data'], ':type': 'multi-sheet', channels: { data: [] }, data: { data: [{ key: 'k', value: 'v' }] },
  };
  const { cfg, changes } = addSiteSettings(channelsFirst, []);
  assert.deepEqual(cfg[':names'], ['data', 'channels']);
  assert.equal(changes.length, 1);
  assert.deepEqual(cfg.data.data, [{ key: 'k', value: 'v' }], 'its rows are untouched');
  assert.deepEqual(addSiteSettings(cfg, []).changes, [], 'already data first: nothing to do');
});

test('addSiteSettings: uses an existing previews sheet, skips duplicates, keeps other data', () => {
  const site = multi({
    previews: [{
      schema: 'offer', label: 'Old', url: 'https://x.app', device: 'desktop',
    }],
    data: [{ key: 'aem.repositoryId', value: 'r' }, { key: 'sc-studio.form', value: 'headless' }],
    other: [{ a: 1 }],
  });
  const { cfg, changes } = addSiteSettings(site, [parseChannel('offer|Same|https://x.app|desktop'), parseChannel('|Any|https://y.app|phone')]);
  assert.equal(cfg.channels, undefined);
  assert.equal(cfg.previews.data.length, 2);
  assert.equal(changes.length, 2, 'the new row, and the data sheet moved first');
  assert.equal(cfg[':names'][0], 'data');
  assert.equal(except(cfg, ['previews']), except(site, ['previews']));
});

test('editor.path rows are relative, so Studio opens on the host Experience Workspace runs on', () => {
  assert.equal(STUDIO, '/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio#');
  const org = multi({ data: [{ key: 'editor.path', value: '/o/s/abs=https://da.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio#' }] });
  const { cfg, changes } = addEditorPaths(org, 'o', 's', ['abs']);
  assert.equal(cfg.data.data[0].value, '/o/s/abs=/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio#', 'an absolute Studio row is re-pointed');
  assert.match(changes[0], /re-point/);
});

test('Helix 6: a site config\'s rows round-trip, in sheet order, editor.path first', () => {
  const stored = { channels: [{ label: 'Web', url: 'https://x.app', device: 'desktop' }], locations: [{ path: '/' }] };
  const { cfg, changes } = addEditorPaths(fromRows(stored), 'o', 's', ['offers'], { editor: FORM, where: 'site' });
  assert.deepEqual(changes, ['site data: add editor.path /o/s/offers=/form#']);
  const next = addSiteSettings(cfg, []).cfg;
  assert.deepEqual(Object.keys(sheetRows(next)), ['data', 'channels', 'locations'], 'data first, where EW reads editor.path');
  assert.deepEqual(sheetRows(next).locations, stored.locations, 'other sheets kept');
  assert.equal(fromRows(null), null, 'no config yet');
});
