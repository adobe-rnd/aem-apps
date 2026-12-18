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
import { modelFromHtml, modelToHtml, modelsToChange } from '../../../../../tools/apps/sc-studio/scripts/add-metadata.mjs';

test('a model survives the DA page round trip, markup in its text included', () => {
  const model = { title: 'Drug <ISI> & "label"', properties: { a: { type: 'string', pattern: '^[a-z]+$' } } };
  assert.deepEqual(modelFromHtml(modelToHtml(model)), model);
  assert.equal(modelFromHtml('<body>no code</body>'), null);
});

test('models to point at the metadata model: not itself, not ones that name one, only those asked', () => {
  const models = {
    'wknd-trail-alert': { title: 'Alert' },
    'wknd-adventure': { title: 'Adventure' },
    'wknd-metadata': { title: 'Metadata' },
    drug: { title: 'Drug', 'x-governance': 'hls-governance' },
    broken: null,
  };
  assert.deepEqual(modelsToChange(models, 'wknd-metadata'), ['wknd-trail-alert', 'wknd-adventure']);
  assert.deepEqual(modelsToChange(models, 'wknd-metadata', ['wknd-adventure', 'drug']), ['wknd-adventure']);
});
