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
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  changedMetadata, dataSchemaOf, documentSchemaOf, isDocumentSchema, metadataFieldsOf,
  metadataValues, splitMetadata,
} from '../../../../../../tools/apps/sc-studio/core/model/metadata-schema.js';

const META = 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0';
const regulatory = {
  type: 'object',
  title: 'Regulatory',
  required: ['jobCode', 'title'],
  properties: {
    jobCode: { type: 'string', title: 'Job code' },
    reviewStatus: {
      type: 'string', title: 'Review status', enum: ['draft', 'approved'], 'x-internal': true,
    },
    title: { type: 'string', title: 'Shadowing the shared title' },
  },
};
const doc = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Citizen',
  type: 'object',
  properties: {
    metadata: { title: 'Metadata', $ref: META },
    data: { title: 'Data', type: 'object', properties: { name: { type: 'string', title: 'Name' } } },
  },
  required: ['metadata', 'data'],
  additionalProperties: false,
  $defs: { regulatory },
  'x-metadata': 'regulatory',
  'x-governance': 'hls-governance',
};

test('a document schema is read as its data schema, with the root $defs and x- annotations', () => {
  assert.equal(isDocumentSchema(doc), true);
  const data = dataSchemaOf(doc);
  assert.deepEqual(Object.keys(data.properties), ['name']);
  assert.equal(data.title, 'Citizen', 'the model\'s name, not "Data"');
  assert.equal(data.$defs.regulatory, regulatory);
  assert.equal(data['x-metadata'], 'regulatory');
  assert.equal(data['x-governance'], 'hls-governance');
  assert.equal(data.additionalProperties, undefined, 'the root rules stay on the root');
});

test('a data schema is read as it is; a data that references a component is that component', () => {
  const plain = { type: 'object', properties: { a: { type: 'string' } } };
  assert.equal(isDocumentSchema(plain), false);
  assert.equal(dataSchemaOf(plain), plain);
  const byRef = { ...doc, properties: { ...doc.properties, data: { $ref: '#/$defs/page', title: 'Page' } }, $defs: { page: { type: 'object', properties: { h: { type: 'string' } } } } };
  assert.deepEqual(Object.keys(dataSchemaOf(byRef).properties), ['h']);
  assert.equal(dataSchemaOf(byRef).title, 'Citizen');
});

test('a data schema becomes a document schema and back, losing nothing', () => {
  const data = dataSchemaOf(doc);
  const again = documentSchemaOf(data);
  assert.equal(isDocumentSchema(again), true);
  assert.deepEqual(Object.keys(again.properties), ['metadata', 'data']);
  assert.deepEqual(again.required, ['metadata', 'data']);
  assert.equal(again.additionalProperties, false);
  assert.equal(again['x-metadata'], 'regulatory');
  assert.equal(again.properties.data['x-metadata'], undefined, 'annotations sit on the root');
  assert.equal(again.$defs.regulatory, regulatory);
  assert.deepEqual(dataSchemaOf(again), data);
  assert.equal(documentSchemaOf(doc), doc, 'a document schema is left as it is');
  const list = documentSchemaOf({ type: 'array', title: 'Steps', items: { type: 'string', title: 'Step' } });
  assert.equal(list.properties.data.type, 'array');
});

test('metadata fields come from the x-metadata component, without the shared keys', () => {
  const m = metadataFieldsOf(dataSchemaOf(doc));
  assert.equal(m.name, 'regulatory');
  assert.deepEqual(m.fields, [
    { key: 'jobCode', title: 'Job code', internal: false },
    { key: 'reviewStatus', title: 'Review status', internal: true },
  ]);
  assert.deepEqual(Object.keys(m.schema.properties), ['jobCode', 'reviewStatus']);
  assert.deepEqual(m.schema.required, ['jobCode']);
  assert.equal(metadataFieldsOf({ ...doc, 'x-metadata': 'missing' }), null);
  assert.equal(metadataFieldsOf({ type: 'object', properties: {} }), null);
});

test('values: delivered ones live in the record\'s metadata, internal ones in its governance record', () => {
  const { fields } = metadataFieldsOf(doc);
  const shown = metadataValues(fields, { schemaName: 'citizen', jobCode: 'US-123', reviewStatus: 'leaked?' }, { reviewStatus: 'approved' });
  assert.deepEqual(shown, { jobCode: 'US-123', reviewStatus: 'approved' });
  assert.deepEqual(splitMetadata(fields, { jobCode: 'US-124', reviewStatus: 'draft', stray: 1 }), {
    delivered: { jobCode: 'US-124' },
    internal: { reviewStatus: 'draft' },
  });
});

test('only values that differ count as changed: an equal list is not a change', () => {
  const now = { markets: ['US', 'EU'], jobCode: 'US-1', owner: 'A' };
  assert.deepEqual(changedMetadata({ markets: ['US', 'EU'], jobCode: 'US-1' }, now), [], 'same lists and text');
  assert.deepEqual(changedMetadata({ markets: ['US'], jobCode: 'US-2', owner: 'A' }, now), ['markets', 'jobCode']);
  assert.deepEqual(changedMetadata({ region: 'EMEA' }, now), ['region'], 'a new field');
});
