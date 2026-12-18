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
import { annotatedFields, tagChoices, uniqueClash } from '../../../../../../tools/apps/sc-studio/core/model/annotations.js';

const kinds = (schema) => annotatedFields(schema).map((f) => [f.key, f.kind]);

test('annotatedFields: a reference and tags by x-reference and x-taxonomy', () => {
  const schema = {
    type: 'object',
    properties: {
      isi: { type: 'string', 'x-reference': { schemas: ['safety-info'] } },
      areas: { type: 'array', 'x-taxonomy': { category: 'area' }, items: { type: 'string' } },
    },
  };
  assert.deepEqual(kinds(schema), [['isi', 'reference'], ['areas', 'tags']]);
  assert.equal(annotatedFields(schema)[1].category, 'area');
});

test('annotatedFields: older schemas with x-semantic-type still read', () => {
  const schema = {
    type: 'object',
    properties: {
      isi: { type: 'string', 'x-semantic-type': 'reference' },
      areas: { type: 'array', 'x-semantic-type': 'tags', items: { type: 'string' } },
    },
  };
  assert.deepEqual(kinds(schema), [['isi', 'reference'], ['areas', 'tags']]);
});

test('tagChoices: the sheet\'s tags in the field\'s category, named by their title', () => {
  const rows = [
    { tag: 'oncology', title: 'Oncology', category: 'area' },
    { tag: 'tablet', title: 'Tablet', category: 'form' },
    { tag: 'cardio', category: 'area' },
  ];
  assert.deepEqual(tagChoices(rows, { category: 'area' }), [
    { value: 'oncology', label: 'Oncology' },
    { value: 'cardio', label: 'cardio' },
  ]);
  assert.equal(tagChoices(rows, { category: null }).length, 3);
});

test('tagChoices: a tag the record holds that the sheet doesn\'t list stays, so it can be removed', () => {
  const rows = [{ tag: 'oncology', category: 'area' }];
  assert.deepEqual(tagChoices(rows, { category: 'area' }, ['oncology', 'retired']).map((c) => c.value), ['oncology', 'retired']);
  assert.match(tagChoices(rows, { category: 'area' }, ['retired'])[1].label, /not in the taxonomy/);
});

test('uniqueClash: another published record of the same model with the value', () => {
  const records = [
    { path: '/drugs/a', schemaName: 'drug', data: { ndc: '0001' } },
    { path: '/drugs/b', schemaName: 'drug', data: { ndc: '0002' } },
    { path: '/providers/c', schemaName: 'provider', data: { ndc: '0003' } },
  ];
  const at = (value, path = '/drugs/new') => uniqueClash(records, {
    schemaName: 'drug', path, key: 'ndc', value,
  });
  assert.equal(at('0002'), '/drugs/b');
  assert.equal(at(' 0002 '), '/drugs/b', 'trimmed, as saved');
  assert.equal(at('0002', '/drugs/b'), null, 'not the record itself');
  assert.equal(at('0003'), null, 'another model may hold it');
  assert.equal(at(''), null);
  assert.equal(at(undefined), null);
});
