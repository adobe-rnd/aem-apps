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

  // The editor schema allows any value, `:type` included: only DA's whole sheet
  // structure counts as a sheet, as the worker reads it, so the tabs stay readable.
  it('reads the tabs of a fragment whose :type is no DA sheet form', () => {
    const library = [{ path: '/tools/plugins/request-for-publish/request-for-publish.html' }];
    [
      { ':type': 'note' },
      { ':type': 'multi-sheet', ':names': ['library'] },
      { ':type': 'sheet', data: [] },
    ].forEach((extra) => {
      const sheets = model.daConfigToSheets({ ...extra, library });
      assert.equal(sheets[':type'], 'multi-sheet');
      assert.deepEqual(model.rowsOf(sheets, 'library'), library);
    });
    const multi = { ':type': 'multi-sheet', ':names': ['library'], library: { data: library } };
    assert.equal(model.daConfigToSheets(multi), multi);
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

// The production worker sends neither `hlx6` nor `site-roles` yet, and names basic_author.
const OLD_DENIAL = 'You need at least the basic_author role on the Edge Delivery Services site.';
const AUTHOR_DENIAL = 'You need at least the author role on the Edge Delivery Services site.';

describe('Helix 6 permission guidance', () => {
  it("takes the worker's site-roles mode and warns about an open DA org only off Helix 6", () => {
    assert.equal(model.permissionsModeOf({ permissionsMode: 'site-roles' }), 'site-roles');
    assert.equal(model.readSetup(answer({ hlx6: true, permissionsMode: 'site-roles' })).permissionsMode, 'site-roles');
    // A Helix 6 site has no DA permissions sheet, whatever an older worker says.
    assert.equal(model.permissionsNotice('open', true), null);
    assert.equal(model.permissionsNotice('site-roles', true), null);
    assert.equal(model.permissionsNotice('site-roles'), null);
    // Legacy, as before.
    assert.match(model.permissionsNotice('open'), /no permissions sheet/);
    assert.match(model.permissionsNotice('open', false), /no permissions sheet/);
  });

  it('names the author role for a refused Helix 6 setup, in the worker\'s words once it knows Helix 6', () => {
    const refused = (data) => ({ ok: false, status: 403, data: { code: 'preview-write-required', ...data } });
    const pinged = (data) => model.readSetup(refused(data), { hlx6: true }).registration.error;
    assert.equal(pinged({ error: OLD_DENIAL }), AUTHOR_DENIAL);
    assert.equal(pinged({}), AUTHOR_DENIAL);
    const own = 'You need at least the author role on the site.';
    assert.equal(model.readSetup(refused({ error: own, hlx6: true })).registration.error, own);
    // Legacy, as before.
    assert.equal(model.readSetup(refused({ error: OLD_DENIAL })).registration.error, OLD_DENIAL);
  });

  it('saveErrorText names the Helix 6 role and leaves DA out of the size limit', () => {
    const denied = (data) => ({ status: 403, data: { code: 'preview-write-required', ...data } });
    assert.equal(model.saveErrorText(denied({ error: OLD_DENIAL }), 'rules', { hlx6: true }), AUTHOR_DENIAL);
    const own = 'You need at least the author role on the site.';
    assert.equal(model.saveErrorText(denied({ error: own, hlx6: true }), 'registration', { hlx6: true }), own);
    // Legacy: no text of its own, so the app shows its basic_author message, as before.
    assert.equal(model.saveErrorText(denied({ error: OLD_DENIAL }), 'rules'), null);

    const tooLarge = { status: 413, data: { error: 'The DA config of org/site would exceed 2 MiB. Remove rows or tabs first.', code: 'config-too-large' } };
    const text = model.saveErrorText(tooLarge, 'rules', { hlx6: true });
    assert.match(text, /site's config too large\. Nothing was saved\. Remove unused rows or tabs/);
    assert.doesNotMatch(text, /DA|MiB/);
    assert.match(model.saveErrorText(tooLarge, 'rules'), /larger than DA allows \(2 MiB\)/);
  });

  it('saveErrorText names the Helix 6 roles, not DA, when a save needs config write', () => {
    const denied = (data) => ({ status: 403, data: { code: 'config-write-required', ...data } });
    const old = 'Changing the workflow config of org/site requires DA config write access.';
    assert.equal(
      model.saveErrorText(denied({ error: old }), 'rules', { hlx6: true }),
      'You need the admin or config_admin role on this site to change its setup.',
    );
    const own = 'Changing the registration of org/site requires the admin or config_admin role.';
    assert.equal(model.saveErrorText(denied({ error: own, hlx6: true }), 'registration', { hlx6: true }), own);
    // Legacy: the worker's text, as before.
    assert.equal(model.saveErrorText(denied({ error: old }), 'rules'), null);
  });
});

// worker#42 names the backend it used on /api/v2/setup, denials included: an explicit answer,
// which honours the site's pin and an operator's da override. It wins over the app's ping.
describe("the worker's explicit backend in the setup view", () => {
  it("prefers the worker's backend to the admin ping", () => {
    assert.equal(model.readSetup(answer({ backend: 'legacy' }), { hlx6: true }).hlx6, false);
    assert.equal(model.readSetup(answer({ backend: 'hlx6' }), { hlx6: false }).hlx6, true);
    // The worker couldn't tell: the ping and the worker's hlx6 hint decide, as before.
    assert.equal(model.readSetup(answer({ backend: 'unknown' }), { hlx6: true }).hlx6, true);
    assert.equal(model.readSetup(answer({ backend: 'unknown' })).hlx6, false);
  });

  it('names the legacy role in a denial of a site the worker keeps on DA', () => {
    const data = { code: 'preview-write-required', error: OLD_DENIAL, backend: 'legacy' };
    const denial = model.readSetup({ ok: false, status: 403, data }, { hlx6: true });
    assert.equal(denial.hlx6, false);
    assert.equal(denial.registration.error, OLD_DENIAL);
  });

  it('keeps an explicit answer of an earlier read through a later answer without one', () => {
    const first = model.readSetup(answer({ hlx6: true, backend: 'hlx6' }));
    const outage = { ok: false, status: 503, data: {} };
    assert.equal(model.readSetup(outage, { prior: first }).hlx6, true);
    assert.equal(model.readSetup(answer({}), { prior: first }).hlx6, true);
    const legacy = model.readSetup(answer({ backend: 'legacy' }), { hlx6: true });
    const later = model.readSetup(answer({}), { hlx6: true, prior: legacy });
    assert.equal(later.hlx6, false);
    // A later explicit answer wins.
    assert.equal(model.readSetup(answer({ backend: 'legacy' }), { prior: first }).hlx6, false);
  });
});
