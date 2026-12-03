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
// Only the storage switch (storage.js) and legacy modules import legacy/ code (Helix 6
// compatibility rule L3). See .eslintrc.js.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ESLint } from 'eslint';

const eslint = new ESLint();

async function legacyImportErrors(filePath, specifier) {
  const code = `import legacy from '${specifier}';\n\nexport default legacy;\n`;
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter(({ ruleId }) => ruleId === 'no-restricted-imports').length;
}

// `no-restricted-imports` does not check a dynamic `import()`; a `no-restricted-syntax` rule does.
async function dynamicLegacyImportErrors(filePath, specifier) {
  const code = `const name = 'a';\n\nexport default () => import(${specifier});\n`;
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages
    .filter(({ ruleId, message }) => ruleId === 'no-restricted-syntax' && message.includes('legacy/'))
    .length;
}

describe('legacy imports', () => {
  it('fail the lint check outside storage.js and legacy/', async () => {
    assert.equal(await legacyImportErrors('tools/apps/any/adapters/schemas.js', './legacy/a.js'), 1);
    assert.equal(await legacyImportErrors('tools/apps/any/ui/view.js', '../adapters/legacy/a.js'), 1);
    assert.equal(await legacyImportErrors('tools/apps/graphql/core/a.js', './legacy/a.js'), 1);
    assert.equal(await legacyImportErrors('tools/apps/schema-editor/core/a.js', './legacy/a.js'), 1);
    assert.equal(
      await legacyImportErrors('test/tools/apps/any/adapters/a.test.js', '../../../../../tools/apps/any/adapters/legacy/a.js'),
      1,
    );
  });

  it('pass in storage.js, legacy/ modules and legacy tests', async () => {
    assert.equal(await legacyImportErrors('tools/apps/any/adapters/storage.js', './legacy/a.js'), 0);
    assert.equal(await legacyImportErrors('tools/apps/any/adapters/legacy/b.js', './a.js'), 0);
    assert.equal(
      await legacyImportErrors('test/tools/apps/any/legacy/a.test.js', '../../../../../tools/apps/any/adapters/legacy/a.js'),
      0,
    );
  });

  it('fail the lint check for a dynamic import outside storage.js and legacy/', async () => {
    assert.equal(await dynamicLegacyImportErrors('tools/apps/any/adapters/a.js', "'./legacy/a.js'"), 1);
    const template = ['`./legacy/$', '{name}.js`'].join('');
    assert.equal(await dynamicLegacyImportErrors('tools/apps/any/adapters/a.js', template), 1);
    assert.equal(await dynamicLegacyImportErrors('tools/apps/graphql/core/a.js', "'./legacy/a.js'"), 1);
    assert.equal(await dynamicLegacyImportErrors('tools/apps/schema-editor/ui/a.js', "'../legacy/a.js'"), 1);
    assert.equal(await dynamicLegacyImportErrors('tools/apps/any/adapters/a.js', "'./not-legacy/a.js'"), 0);
  });

  it('pass for a dynamic import in storage.js and legacy tests', async () => {
    assert.equal(await dynamicLegacyImportErrors('tools/apps/any/adapters/storage.js', "'./legacy/a.js'"), 0);
    assert.equal(
      await dynamicLegacyImportErrors('test/tools/apps/any/legacy/a.test.js', "'../../x/legacy/a.js'"),
      0,
    );
  });
});
