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
import { metadataRows } from '../../../../../../tools/apps/sc-studio/core/model/page-metadata.js';

test('metadataRows: the head\'s values in order, each with the fields that show it', () => {
  const head = {
    description: 'Glaciers',
    title: 'Patagonia',
    robots: '',
    sources: { title: [{ path: '/lp/patagonia', field: 'title', label: 'Page title' }, { path: '/hero/x', field: 'h', label: 'Headline' }] },
  };
  const rows = metadataRows(head, [{ path: '/lp/patagonia', label: 'Patagonia season' }]);
  assert.deepEqual(rows.map((r) => r.key), ['title', 'description'], 'empty values left out');
  assert.deepEqual(rows[0].from.map((f) => f.text), ['Patagonia season › Page title', 'x › Headline']);
  assert.deepEqual(rows[1].from, []);
  assert.deepEqual(metadataRows(null), []);
});
