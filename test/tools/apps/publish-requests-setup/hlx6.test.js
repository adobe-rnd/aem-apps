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
// Helix 6 sites in the setup app's model: the config/editor/da.json shape and the worker's
// `hlx6: true`. Until the worker sends it, the admin ping (the app's own) decides.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../../../../tools/apps/publish-requests-setup/model.js';

const VIEW = {
  active: 'site', version: 'h1', siteTabs: {}, orgTabs: null, validation: { errors: [], warnings: [] },
};
const answer = (data) => ({
  ok: true, status: 200, data: { registration: null, workflowConfig: VIEW, ...data },
});

describe('Helix 6 site config', () => {
  it('reads config/editor/da.json tabs in DA multi-sheet shape, as the worker does', () => {
    const sheets = model.daConfigToSheets({
      data: [{ key: 'editor.path', value: '/x' }],
      library: [{ path: '/a' }],
      ':version': 3,
      notATab: { data: [] },
    });
    assert.deepEqual(sheets, {
      ':type': 'multi-sheet',
      ':names': ['data', 'library'],
      data: {
        total: 1, limit: 1, offset: 0, data: [{ key: 'editor.path', value: '/x' }],
      },
      library: {
        total: 1, limit: 1, offset: 0, data: [{ path: '/a' }],
      },
    });
    assert.deepEqual(model.rowsOf(sheets, 'library'), [{ path: '/a' }]);
    // Already in DA's shape, or nothing: as it is.
    const daShaped = { ':type': 'sheet', data: [] };
    assert.equal(model.daConfigToSheets(daShaped), daShaped);
    assert.equal(model.daConfigToSheets(null), null);
  });
});

describe('Helix 6 in the worker setup view', () => {
  it('readSetup says Helix 6 from the admin ping or from the worker', () => {
    assert.equal(model.readSetup(answer({}), { hlx6: true }).hlx6, true);
    assert.equal(model.readSetup(answer({ hlx6: true })).hlx6, true);
    assert.equal(model.readSetup(answer({})).hlx6, false);
    assert.equal(model.readSetup(answer({ hlx6: 'yes' })).hlx6, false);
    // A refused or failed answer still says what the worker knows.
    assert.equal(model.readSetup({ ok: false, status: 403, data: { code: 'preview-write-required', hlx6: true } }).hlx6, true);
    assert.equal(model.readSetup({ ok: false, status: 503, data: {} }, { hlx6: true }).hlx6, true);
    assert.equal(model.readSetup({ ok: false, status: 0, data: {} }).hlx6, false);
  });
});
