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
import { createEngine, convertHtmlToJson, convertJsonToHtml } from '../../../../../../tools/deps/da-sc-sdk/dist/index.js';
import { parseRecordJson, recordExt, recordJson } from '../../../../../../tools/apps/sc-studio/core/model/record-json.js';

test('recordExt: json on Helix 6, html elsewhere', () => {
  assert.equal(recordExt(true), 'json');
  assert.equal(recordExt(false), 'html');
});

test('recordJson leaves out empty data values, as the HTML writer does', () => {
  const document = {
    metadata: { schemaName: 'demo', note: '' },
    data: {
      name: 'Mug',
      blank: ' ',
      none: null,
      count: 0,
      draft: false,
      tags: ['', 'red', { label: '' }],
      links: [{ label: '', url: '' }],
      hero: { src: '', alt: 'A mug' },
    },
  };
  assert.deepEqual(JSON.parse(recordJson(document)), {
    metadata: { schemaName: 'demo', note: '' },
    data: {
      name: 'Mug', count: 0, draft: false, tags: ['red'], hero: { alt: 'A mug' },
    },
  });
});

test('recordJson keeps an empty data object for a record without values', () => {
  const document = { metadata: { schemaName: 'demo' }, data: { rows: [{ label: '' }] } };
  assert.deepEqual(JSON.parse(recordJson(document)), { metadata: { schemaName: 'demo' }, data: {} });
});

test('recordJson saves the same data as a round trip through the SDK HTML writer', () => {
  const link = { type: 'object', properties: { label: { type: 'string' }, url: { type: 'string' } } };
  const strings = { type: 'array', items: { type: 'string' } };
  const schema = {
    type: 'object',
    properties: {
      name: { type: 'string' },
      blank: { type: 'string' },
      count: { type: 'number' },
      draft: { type: 'boolean' },
      day: { type: 'string', format: 'date' },
      none: strings,
      blanks: strings,
      tags: strings,
      empty: link,
      half: link,
      links: { type: 'array', items: link },
      nested: { type: 'object', properties: { inner: link } },
    },
  };
  const json = {
    metadata: { schemaName: 'demo' },
    data: {
      name: 'Mug',
      blank: ' ',
      count: 0,
      draft: false,
      day: '',
      none: [],
      blanks: [''],
      tags: ['', 'red', ''],
      empty: { label: '', url: '' },
      half: { label: '', url: '/x' },
      links: [{ label: '', url: '' }, { label: 'a', url: '' }],
      nested: { inner: { label: '', url: '' } },
    },
  };
  const { model } = createEngine({ schema, document: json }).getState();
  const { html } = convertJsonToHtml({ json, model });
  assert.deepEqual(JSON.parse(recordJson(json)).data, convertHtmlToJson({ html }).json.data);
});

test('parseRecordJson reads a record, and refuses what isn\'t one', () => {
  assert.deepEqual(parseRecordJson('{"metadata":{"schemaName":"offer"},"data":{}}'), {
    metadata: { schemaName: 'offer' }, data: {},
  });
  assert.throws(() => parseRecordJson('<html>'), /isn't valid JSON/);
  assert.throws(() => parseRecordJson('[1]'), /isn't a structured content record/);
  assert.throws(() => parseRecordJson('null'), /isn't a structured content record/);
});
