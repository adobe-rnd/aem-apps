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
import { addTranslationRules } from '../../../../../tools/apps/sc-studio/scripts/translation-rules.mjs';

const config = {
  ':names': ['config'],
  ':type': 'multi-sheet',
  config: { data: [{ key: 'translation.service.name', value: 'Google' }] },
};

test('addTranslationRules: adds the custom-doc-rules sheet and keeps the other sheets', () => {
  const { cfg, changes } = addTranslationRules(config, [{ block: 'da-form', rule: 'do not translate' }]);
  assert.deepEqual(cfg[':names'], ['config', 'custom-doc-rules']);
  assert.deepEqual(cfg.config, config.config);
  assert.deepEqual(cfg['custom-doc-rules'].data, [{ block: 'da-form', rule: 'do not translate' }]);
  assert.deepEqual(changes, ['da-form | do not translate']);
});

test('addTranslationRules: only adds rows that are missing, once each, after the site\'s own', () => {
  const own = { block: 'hero', rule: 'dnt row 1' };
  const site = { ...config, ':names': ['config', 'custom-doc-rules'], 'custom-doc-rules': { data: [own, { block: 'da-form', rule: 'do not translate' }] } };
  const rows = [{ block: 'da-form', rule: 'do not translate' }, { block: 'offer', rule: 'dnt col 1' }, { block: 'offer', rule: 'dnt col 1' }];
  const { cfg, changes } = addTranslationRules(site, rows);
  assert.deepEqual(cfg['custom-doc-rules'].data, [own, { block: 'da-form', rule: 'do not translate' }, { block: 'offer', rule: 'dnt col 1' }]);
  assert.deepEqual(changes, ['offer | dnt col 1']);
  assert.deepEqual(addTranslationRules(cfg, rows).changes, [], 'nothing to add the second time');
});
