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
import { fileName, recordTitle, siblings } from '../../../../../../tools/apps/sc-studio/core/model/record-helpers.js';

test('a record is named by its title, name or headline, else its file name', () => {
  assert.equal(recordTitle({ metadata: { title: ' Leave No Trace ' }, data: { title: 'x' } }, 'f'), 'Leave No Trace');
  assert.equal(recordTitle({ metadata: {}, data: { title: 'Fire ban' } }, 'f'), 'Fire ban');
  assert.equal(recordTitle({ data: { name: 'Corvanta' } }, 'f'), 'Corvanta');
  assert.equal(recordTitle({ data: { headline: 'Go' } }, 'f'), 'Go');
  assert.equal(recordTitle({ data: { title: '  ' } }, 'leave-no-trace'), 'leave-no-trace');
  assert.equal(recordTitle(undefined, 'f'), 'f');
  // DA titles a record it created by its file name: the fields name it better
  assert.equal(recordTitle({ metadata: { title: 'sample-offer' }, data: { headline: 'Welcome to simplified offers' } }, 'sample-offer'), 'Welcome to simplified offers');
  assert.equal(recordTitle({ metadata: { title: 'sample-offer' }, data: {} }, 'sample-offer'), 'sample-offer');
  assert.equal(recordTitle({ data: { heading: 'Go' } }, 'f'), 'Go');
});

test('the folder\'s records: HTML documents only, by name, with their paths', () => {
  const listing = [
    { name: 'torres', ext: 'html' },
    { name: 'images', path: '/x/images' }, // a folder
    { name: 'leave-no-trace', ext: 'html' },
    { name: 'map', ext: 'png' },
    { ext: 'html' },
  ];
  assert.deepEqual(siblings(listing, '/wknd-next/alerts'), [
    { name: 'leave-no-trace', path: '/wknd-next/alerts/leave-no-trace' },
    { name: 'torres', path: '/wknd-next/alerts/torres' },
  ]);
  assert.deepEqual(siblings(null, '/x'), []);
  const helix6 = [{ name: 'torres', ext: 'json' }, { name: 'index', ext: 'html' }];
  assert.deepEqual(siblings(helix6, '/a', 'json'), [{ name: 'torres', path: '/a/torres' }], 'a Helix 6 site\'s .json records');
});

test('fileName: as EW\'s New names a file, without hyphens at the ends', () => {
  assert.equal(fileName('Summer Escape!'), 'summer-escape');
  assert.equal(fileName('  Café  à la  carte '), 'caf-la-carte');
  assert.equal(fileName('***'), '');
});
