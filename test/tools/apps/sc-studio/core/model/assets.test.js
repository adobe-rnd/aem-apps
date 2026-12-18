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
import isImageField, { damFolder } from '../../../../../../tools/apps/sc-studio/core/model/assets.js';

test('isImageField: image-like names, not their alt text', () => {
  assert.equal(isImageField('image'), true);
  assert.equal(isImageField('heroImage'), true);
  assert.equal(isImageField('src'), true);
  assert.equal(isImageField('imageAlt'), false);
  assert.equal(isImageField('title'), false);
});

test('damFolder: the AEM folder an image URL points into', () => {
  assert.equal(damFolder('https://delivery.example.com/adobe/assets/urn:aaid:aem:1/as/photo.jpg'), null);
  assert.equal(damFolder('https://author.example.com/content/dam/wknd/trips/patagonia/hero.jpg'), '/content/dam/wknd/trips/patagonia');
  assert.equal(damFolder('https://author.example.com/content/dam/wknd/hero.PNG/jcr:content/renditions/web.png'), '/content/dam/wknd');
  assert.equal(damFolder('/content/dam/wknd/hero.jpg'), null, 'not an absolute URL');
  assert.equal(damFolder(''), null);
  assert.equal(damFolder(undefined), null);
});
