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
  ancestors, crawl, folderHint, matching,
} from '../../../../../../tools/apps/sc-studio/core/model/browse.js';

const SITE = {
  '': [{ name: 'about', path: '/about', folder: false }, { name: 'news', path: '/news', folder: true }],
  '/news': [{ name: '2026', path: '/news/2026', folder: true }, { name: 'index', path: '/news/index', folder: false }],
  '/news/2026': [{ name: 'launch', path: '/news/2026/launch', folder: false }],
};

test('ancestors: the folders on the way to a page, root first', () => {
  assert.deepEqual(ancestors('/news/2026/launch'), ['', '/news', '/news/2026']);
  assert.deepEqual(ancestors('/about'), ['']);
  assert.deepEqual(ancestors(''), ['']);
});

test('folderHint: a result\'s folder, without the root', () => {
  assert.equal(folderHint('/news/2026/launch'), 'news/2026');
  assert.equal(folderHint('/about'), '');
});

test('matching: names containing the term, case ignored; nothing for an empty term', () => {
  const files = [{ name: 'Launch' }, { name: 'about' }];
  assert.deepEqual(matching(files, 'LAU'), [{ name: 'Launch' }]);
  assert.deepEqual(matching(files, '  '), []);
});

test('crawl: reports every file of the site, folder by folder', async () => {
  const found = [];
  await crawl(async (folder) => SITE[folder] ?? [], { onFiles: (files) => found.push(...files) });
  assert.deepEqual(found.map((f) => f.path).sort(), ['/about', '/news/2026/launch', '/news/index']);
});

test('crawl: a folder that fails to list is skipped; cancelling stops it', async () => {
  const found = [];
  const list = async (folder) => {
    if (folder === '/news') throw new Error('403');
    return SITE[folder] ?? [];
  };
  await crawl(list, { onFiles: (files) => found.push(...files) });
  assert.deepEqual(found.map((f) => f.path), ['/about']);

  let calls = 0;
  const counting = async (folder) => { calls += 1; return SITE[folder]; };
  await crawl(counting, { onFiles: () => {}, cancelled: () => calls > 0 });
  assert.equal(calls, 1);
});
