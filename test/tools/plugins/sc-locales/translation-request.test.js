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
// Ported from SC Studio (AEMXSC/sc-studio test/core), by Courtney Remekie.
import test from 'node:test';
import assert from 'node:assert/strict';
import { googleLang, textId, translationBatches } from '../../../../tools/plugins/sc-locales/core/translation-request.js';

test('googleLang: the base language; Chinese keeps its script', () => {
  assert.equal(googleLang('fr-CA'), 'fr');
  assert.equal(googleLang('de'), 'de');
  assert.equal(googleLang('zh-TW'), 'zh-TW');
});

test('translationBatches: one element per text, plain text escaped, at most 5000 characters a request', () => {
  assert.deepEqual(translationBatches([{ text: 'A < B\nC', rich: false }, { text: '<p>Hi</p>', rich: true }]), [
    `<div id="${textId(0)}">A &lt; B<br>C</div><div id="${textId(1)}"><p>Hi</p></div>`,
  ]);
  const long = (n) => ({ text: 'x'.repeat(n), rich: false });
  const batches = translationBatches([long(10), long(2900), long(2900), long(6000)]);
  assert.equal(batches.length, 3);
  assert.ok(batches.slice(0, 2).every((b) => b.length <= 5000));
  assert.match(batches[2], /^<div id="t3">x{6000}<\/div>$/, 'a longer text goes alone');
});
