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
/* eslint-disable no-underscore-dangle */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as model from '../../../../tools/apps/publish-requests-setup/model.js';

// The app loads the DA SDK, Lit and its styles from da.live, so the tests run its constants and
// class in a VM, with the config reads and the worker stubbed.
const source = readFileSync(new URL('../../../../tools/apps/publish-requests-setup/publish-requests-setup.js', import.meta.url), 'utf8');
const appSource = source.slice(source.indexOf('const PROVIDER_LABELS'), source.indexOf("customElements.define('publish-requests-setup'"));

// Templates as text; event handlers render as nothing.
const html = (strings, ...values) => strings.reduce((text, part, i) => {
  const value = values[i];
  const shown = typeof value === 'function' ? '' : [value ?? ''].flat(Infinity).join('');
  return `${text}${part}${shown}`;
}, '');

const VIEW = {
  active: 'site',
  version: 'h1',
  siteTabs: { 'publish-workflow-config': [{ pattern: '/*', approvers: 'a@example.com' }] },
  orgTabs: null,
  validation: { errors: [], warnings: [] },
  installed: { version: 'v1', site: { version: 'v1', library: 'v1', apps: 'v1' }, org: null },
};

// GET /api/setup as the worker answers it, with `data` overriding fields.
const setupAnswer = (data = {}) => ({
  ok: true,
  status: 200,
  data: {
    registration: { emailProvider: 'default', allowedEmailDomains: ['example.com'] },
    availableProviders: ['default', 'custom-api'],
    providerWarnings: {},
    canEdit: true,
    workflowConfig: VIEW,
    ...data,
  },
});

const READ = { config: null, status: 200 };
const DA_DENIED = { config: null, status: 403, hlx6: false };

/**
 * The app with readConfig answering `siteRead` (site) and `orgRead` (org), getSetup `setup`,
 * and the saves `save`.
 */
function setupApp({
  siteRead = { ...READ, hlx6: false }, orgRead = { config: null, status: 404, hlx6: false },
  setup = setupAnswer(), save = { ok: true, status: 200, data: VIEW },
} = {}) {
  const App = vm.runInNewContext(`${appSource}; PublishRequestsSetup`, {
    ...model,
    readConfig: async (org, site) => (site ? siteRead : orgRead),
    getSetup: async () => setup,
    getWorkflowConfig: async () => ({ ok: false, status: 503, data: {} }),
    saveWorkflowConfig: async () => save,
    saveRegistration: async () => save,
    LitElement: class { requestUpdate() { return this; } },
    html,
    nothing: '',
    window: { location: { search: '', pathname: '/app' } },
    URLSearchParams,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    console,
  });
  return Object.assign(new App(), {
    token: 'token',
    updateComplete: Promise.resolve(true),
    shadowRoot: { querySelector: () => null },
  });
}

const loaded = async (options) => {
  const app = setupApp(options);
  await app.loadSite('org', 'site');
  return app;
};

describe('setup app access', () => {
  it('never decides read-only from DA once the worker says the site is Helix 6', async () => {
    // The admin ping failed, so the site was read from DA, which refused it ("No config
    // permission."); the worker checked the site's roles on api.aem.live.
    const app = await loaded({
      siteRead: DA_DENIED,
      setup: setupAnswer({ hlx6: true, permissionsMode: 'site-roles', canEdit: true }),
    });
    assert.equal(app._readOnly, false);
  });

  it('is read-only on Helix 6 when api.aem.live refuses the config read or the worker refuses edits', async () => {
    const readOnly = async (siteRead, canEdit = true) => (
      await loaded({ siteRead, setup: setupAnswer({ canEdit }) }))._readOnly;
    assert.equal(await readOnly({ config: null, status: 401, hlx6: true }), true);
    assert.equal(await readOnly({ config: null, status: 403, hlx6: true }), true);
    assert.equal(await readOnly({ ...READ, hlx6: true }, false), true);
    assert.equal(await readOnly({ ...READ, hlx6: true }), false);
  });

  it('keeps the legacy rule: a DA 401 or 403, or the worker, makes the page read-only', async () => {
    const readOnly = async (siteRead, canEdit = true) => (
      await loaded({ siteRead, setup: setupAnswer({ canEdit }) }))._readOnly;
    assert.equal(await readOnly(DA_DENIED), true);
    assert.equal(await readOnly({ config: null, status: 401, hlx6: false }), true);
    assert.equal(await readOnly({ ...READ, hlx6: false }, false), true);
    assert.equal(await readOnly({ ...READ, hlx6: false }), false);
  });

  it("names the other version's rows from a Helix 6 site config", async () => {
    const config = model.daConfigToSheets({
      library: [{ title: 'Request', path: '/tools/plugins/request-for-publish/request-for-publish.html' }],
      apps: [{ title: 'Inbox', path: '/tools/apps/publish-requests-inbox/publish-requests-inbox' }],
    });
    const app = await loaded({ siteRead: { config, status: 200, hlx6: true } });
    app.openSection('install');
    app._draft.version = 'v2';
    const body = app.renderInstallBody();
    assert.match(body, /Saving replaces these Request Publish - Single Step rows/);
    assert.match(body, /<code>\/tools\/plugins\/request-for-publish\/request-for-publish\.html<\/code>/);
    assert.match(body, /<code>\/tools\/apps\/publish-requests-inbox\/publish-requests-inbox<\/code>/);
  });
});
