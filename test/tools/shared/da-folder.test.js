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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DA_FOLDER_REFUSAL, isDaFolderPath } from '../../../tools/shared/da-folder.js';

// The publish-requests worker refuses requests for these paths (400
// path-not-allowed) with the same message, and matches them the same way.
describe('paths in a .da folder', () => {
  [
    '/.da/publish-workflow-requests.json',
    '/.da',
    '/.da/',
    '/foo/.da/x',
    '/foo/.da',
    '/.DA/x',
    '/foo/.Da/bar.json',
    '/%2Eda/x',
    '/%2eDA/x',
    '/.da%2Fx',
    '\\.da\\x',
  ].forEach((path) => {
    it(`finds the .da segment in ${path}`, () => {
      assert.equal(isDaFolderPath(path), true);
    });
  });

  [
    '/data', '/report.data.json', '/canada', '/drafts/x.da', '/drafts/.dax/y', '/drafts/da/y', '/', '',
    '/.d/a', '/%E0%A4%A', '/drafts/%2Edax',
  ].forEach((path) => {
    it(`leaves ${JSON.stringify(path)} alone`, () => {
      assert.equal(isDaFolderPath(path), false);
    });
  });

  it('ignores what is not a path', () => {
    [null, undefined, 42, {}, ['/.da/x']].forEach((value) => assert.equal(isDaFolderPath(value), false));
  });

  it('refuses with the worker\'s message', () => {
    assert.equal(
      DA_FOLDER_REFUSAL,
      "Request Publish doesn't handle paths in a .da folder: they hold site configuration and workflow data, which must not be previewed or published.",
    );
  });
});
