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
import { fieldSnippet, recordLabel, siblingPositions } from '../../../../../../tools/apps/sc-studio/core/model/page-outline.js';

test('fieldSnippet: an image\'s file name, text on one line', () => {
  assert.equal(fieldSnippet({ kind: 'media', media: 'https://x.test/media/hero.jpg?width=750' }), 'hero.jpg');
  assert.equal(fieldSnippet({ kind: 'media', text: '/img/a.png' }), 'a.png', 'no media: its text');
  assert.equal(fieldSnippet({ kind: 'text', text: '  Skin up,\n  ski   down ' }), 'Skin up, ski down');
  assert.equal(fieldSnippet({ kind: 'richtext' }), '');
  assert.equal(fieldSnippet(undefined), '');
});

test('recordLabel: the label, or the path\'s last part', () => {
  assert.equal(recordLabel({ label: 'Hero', path: '/hero/default' }), 'Hero');
  assert.equal(recordLabel({ path: '/hero/default' }), 'default');
  assert.equal(recordLabel(undefined), '');
});

test('siblingPositions: counted among the records under the same parent', () => {
  const at = (...depths) => siblingPositions(depths.map((depth) => ({ depth })))
    .map(({ posinset, setsize }) => `${posinset}/${setsize}`);
  assert.deepEqual(at(0, 1, 1, 0, 1), ['1/2', '1/2', '2/2', '2/2', '1/1']);
  assert.deepEqual(at(0, 0, 0), ['1/3', '2/3', '3/3']);
  assert.deepEqual(at(), []);
});
