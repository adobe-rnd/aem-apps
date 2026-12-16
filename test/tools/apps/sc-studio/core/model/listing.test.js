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
// Browse's listing, from DA or the Source Bus (core/model/listing.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listingItems } from '../../../../../../tools/apps/sc-studio/core/model/listing.js';

test('Browse lists Source Bus folders and documents by name, without dot folders', () => {
  const items = listingItems([
    { name: '.da/', 'content-type': 'application/folder' },
    { name: 'index.html', 'content-type': 'text/html' },
    { name: 'shop/', 'content-type': 'application/folder' },
    { name: 'logo.png', 'content-type': 'image/png' },
  ], '', true);
  assert.deepEqual(items, [
    {
      name: 'index', path: '/index', folder: false, ext: 'html',
    },
    {
      name: 'shop', path: '/shop', folder: true, ext: '',
    },
  ]);
});

test('Browse lists DA folders and documents the same way', () => {
  const items = listingItems([
    { path: '/o/s/nav.html', name: 'nav', ext: 'html' },
    { path: '/o/s/records', name: 'records' },
    { path: '/o/s/media/a.jpg', name: 'a', ext: 'jpg' },
  ], '/x', false);
  assert.deepEqual(items.map((i) => [i.path, i.folder]), [['/x/nav', false], ['/x/records', true]]);
});
