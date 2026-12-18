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
import { fragmentFields } from '../../../../../../tools/apps/sc-studio/core/model/fragments.js';

const matches = (patterns, pointer) => patterns.some((p) => p.test(pointer));

test('fragmentFields: a field marked format "fragment", by its pointer', () => {
  const schema = {
    type: 'object',
    properties: {
      announcement: { type: 'string', format: 'fragment' },
      title: { type: 'string' },
    },
  };
  const patterns = fragmentFields(schema);
  assert.equal(matches(patterns, '/data/announcement'), true);
  assert.equal(matches(patterns, '/data/title'), false);
});

test('fragmentFields: inside lists and objects, at every index', () => {
  const schema = {
    type: 'object',
    properties: {
      tabs: { type: 'array', items: { type: 'object', properties: { opens: { type: 'string', format: 'fragment' } } } },
      hero: { type: 'object', properties: { cta: { type: 'string', format: 'fragment' } } },
    },
  };
  const patterns = fragmentFields(schema);
  assert.equal(matches(patterns, '/data/tabs/0/opens'), true);
  assert.equal(matches(patterns, '/data/tabs/12/opens'), true);
  assert.equal(matches(patterns, '/data/hero/cta'), true);
  assert.equal(matches(patterns, '/data/tabs/x/opens'), false);
  assert.equal(matches(patterns, '/data/hero/opens'), false);
});

test('fragmentFields: follows local $refs, and stops at a cycle', () => {
  const schema = {
    type: 'object',
    properties: { link: { $ref: '#/$defs/link' }, tree: { $ref: '#/$defs/node' } },
    $defs: {
      link: { type: 'object', properties: { page: { type: 'string', format: 'fragment' } } },
      node: { type: 'object', properties: { child: { $ref: '#/$defs/node' }, label: { type: 'string' } } },
    },
  };
  const patterns = fragmentFields(schema);
  assert.equal(matches(patterns, '/data/link/page'), true);
  assert.equal(matches(patterns, '/data/tree/label'), false);
});

test('fragmentFields: a key with "/" or "." is matched literally', () => {
  const schema = { type: 'object', properties: { 'a.b': { type: 'string', format: 'fragment' } } };
  const patterns = fragmentFields(schema);
  assert.equal(matches(patterns, '/data/a.b'), true);
  assert.equal(matches(patterns, '/data/axb'), false);
});
