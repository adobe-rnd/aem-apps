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
import { SITE_BUSY, SITE_BUSY_WAITING } from '../../../../tools/shared/hlx6.js';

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
  setup = setupAnswer(), save = { ok: true, status: 200, data: VIEW }, setupFor, readConfig,
  workerBackend = null,
} = {}) {
  const App = vm.runInNewContext(`${appSource}; PublishRequestsSetup`, {
    ...model,
    SITE_BUSY,
    SITE_BUSY_WAITING,
    readConfig: readConfig || (async (org, site) => (site ? siteRead : orgRead)),
    // GET /api/v2/backend: where the worker says the site is.
    getWorkerBackend: async () => workerBackend,
    // `setupFor(version)` answers per route (v1: /api/setup, v2: /api/v2/setup).
    getSetup: async (version) => (setupFor ? setupFor(version) : setup),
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

// The production worker sends neither `hlx6` nor `site-roles` yet, and names basic_author: the
// app's own admin ping decides, as these tests' `hlx6: true` reads say.
const HLX6_READ = { ...READ, hlx6: true };
const OLD_DENIAL = 'You need at least the basic_author role on the Edge Delivery Services site.';
const refused = (code, error, status = 403) => ({ ok: false, status, data: { code, error } });

describe('setup app permission guidance on Helix 6', () => {
  it('names the author role for a refused setup, even from a worker that names basic_author', async () => {
    const app = await loaded({ siteRead: HLX6_READ, setup: refused('preview-write-required', OLD_DENIAL) });
    const registration = app.renderRegistration();
    [app._workflowError, registration].forEach((text) => {
      assert.match(text, /You need at least the author role on the Edge Delivery Services site\./);
      assert.doesNotMatch(text, /basic_author/);
      assert.match(text, /href=https:\/\/www\.aem\.live\/docs\/roles-permissions /);
    });

    const legacy = await loaded({ setup: refused('preview-write-required', OLD_DENIAL) });
    [legacy._workflowError, legacy.renderRegistration()].forEach((text) => {
      assert.match(text, /You need at least the <code>basic_author<\/code> role/);
      assert.match(text, /authentication-setup-authoring#admin-roles/);
    });
  });

  it('names the author role and leaves DA out of a refused save', async () => {
    const save = async (siteRead, answer) => {
      const app = await loaded({ siteRead, save: answer });
      await app.saveWorkflowTabs('rules', { tabs: {} }, 'Saved.');
      return app._message.text;
    };
    const denied = refused('preview-write-required', OLD_DENIAL);
    assert.equal(await save(HLX6_READ, denied), 'You need at least the author role on the Edge Delivery Services site.');
    assert.match(await save(READ, denied), /<code>basic_author<\/code>/);

    const tooLarge = refused('config-too-large', 'The DA config of org/site would exceed 2 MiB. Remove rows or tabs first.', 413);
    const text = await save(HLX6_READ, tooLarge);
    assert.match(text, /site's config too large\. Nothing was saved\./);
    assert.doesNotMatch(text, /DA|MiB/);
    assert.match(await save(READ, tooLarge), /larger than DA allows \(2 MiB\)/);
  });

  it('names the site roles, not DA, when a save needs config write', async () => {
    const denied = refused('config-write-required', 'Changing the workflow config of org/site requires DA config write access.');
    const app = await loaded({ siteRead: HLX6_READ, save: denied });
    await app.saveWorkflowTabs('rules', { tabs: {} }, 'Saved.');
    assert.equal(app._message.text, 'You need the admin or config_admin role on this site to change its setup.');
    assert.equal(app._readOnly, true);
    assert.match(app.renderSections(), /You need the <code>admin<\/code> or <code>config_admin<\/code> role on this site/);

    const legacy = await loaded({ save: denied });
    await legacy.saveWorkflowTabs('rules', { tabs: {} }, 'Saved.');
    assert.equal(legacy._message.text, 'Changing the workflow config of org/site requires DA config write access.');
    assert.match(legacy.renderSections(), /You need config admin rights for this site/);
  });

  it('asks for site roles instead of DA path permissions when installing', async () => {
    const app = await loaded({ siteRead: HLX6_READ });
    app.openSection('install');
    const hint = app.renderInstallBody();
    assert.match(hint, /no separate permission for <code>\/\.da\/publish-workflow-requests\.json<\/code>/);
    assert.match(hint, /requesters and approvers of earlier steps need the <code>author<\/code> role/);
    assert.match(hint, /final approvers, who publish, need <code>publish<\/code>/);
    assert.match(hint, /whole site until path permissions are available/);
    assert.match(hint, /href=https:\/\/tools\.aem\.live\/tools\/user-admin\/index\.html\?org=org&site=site /);
    assert.doesNotMatch(hint, /da\.live\/config\/permissions|Experience Workspace permissions/);

    const legacy = await loaded();
    legacy.openSection('install');
    const legacyHint = legacy.renderInstallBody();
    assert.match(legacyHint, /Authors and approvers also need write access to <code>\/\.da\/publish-workflow-requests\.json<\/code>/);
    assert.match(legacyHint, /href=https:\/\/da\.live\/config\/permissions#\/org\/site /);
    assert.doesNotMatch(legacyHint, /user-admin/);
  });

  it('shows who may change the setup instead of the DA warning', async () => {
    // An older worker still reports the DA org as open.
    const open = (await loaded({ siteRead: HLX6_READ, setup: setupAnswer({ permissionsMode: 'open' }) })).renderSections();
    assert.doesNotMatch(open, /Anyone can change|Set up DA permissions|DA org/);
    assert.match(open, /Changing this setup needs the <code>admin<\/code> or <code>config_admin<\/code> role on this site/);
    // A worker that knows Helix 6; the admin ping had failed.
    const aware = (await loaded({
      siteRead: DA_DENIED, setup: setupAnswer({ hlx6: true, permissionsMode: 'site-roles' }),
    })).renderSections();
    assert.match(aware, /Changing this setup needs the <code>admin<\/code> or <code>config_admin<\/code> role/);
    // Read-only: one note, naming the roles.
    const readOnly = (await loaded({
      siteRead: HLX6_READ, setup: setupAnswer({ canEdit: false }),
    })).renderSections();
    assert.match(readOnly, /You need the <code>admin<\/code> or <code>config_admin<\/code> role on this site to change its setup\. Ask a site admin\./);
    assert.doesNotMatch(readOnly, /config admin rights|Changing this setup needs/);
  });

  it('keeps the DA warning and the read-only note for legacy sites', async () => {
    const open = (await loaded({ setup: setupAnswer({ permissionsMode: 'open' }) })).renderSections();
    assert.match(open, /Anyone can change this site's config, including these settings: the DA org has no permissions sheet\./);
    assert.match(open, /Set up DA permissions/);
    assert.doesNotMatch(open, /config_admin/);
    const readOnly = (await loaded({ setup: setupAnswer({ canEdit: false }) })).renderSections();
    assert.match(readOnly, /You need config admin rights for this site to change its setup\. Ask a config admin\./);
    assert.doesNotMatch(readOnly, /config_admin/);
  });
});

// da.live loads a Helix 6 site's extensions and apps from its config/editor/da.json only: EW
// skips the DA org config, and the Apps page reads the site's apps tab. Org rows install
// nothing there, although the worker still falls back to the org's rules.
describe('setup app installation on Helix 6', () => {
  const V2 = { version: 'v2', library: 'v2', apps: 'v2' };
  const NONE = { version: null, library: null, apps: null };
  const withInstall = (installed, data = {}) => setupAnswer({
    workflowConfig: { ...VIEW, installed }, ...data,
  });
  const ORG_INSTALL = {
    ':type': 'multi-sheet',
    ':names': ['library', 'apps'],
    library: { data: [{ path: 'https://main--aem-apps--adobe-rnd.aem.live/tools/plugins/request-for-publish-v2/request-for-publish-v2.html' }] },
    apps: { data: [{ path: '/app/adobe-rnd/aem-apps/tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2' }] },
  };
  const NOT_INSTALLED = { tone: 'negative', text: 'Not installed' };
  // The app runs in a VM: copy its status into this realm to compare it.
  const status = (app) => ({ ...app.installStatus() });

  it("counts only the site's rows, also when an older worker reports the org's", async () => {
    const app = await loaded({
      siteRead: HLX6_READ,
      setup: withInstall({ version: 'v2', site: NONE, org: V2 }, { hlx6: true }),
    });
    assert.equal(app.version, null);
    assert.deepEqual(status(app), NOT_INSTALLED);
  });

  it("counts only the site's rows when the worker knows the site is Helix 6 and the ping failed", async () => {
    const app = await loaded({
      siteRead: DA_DENIED,
      setup: withInstall({ version: 'v2', site: NONE, org: V2 }, { hlx6: true }),
    });
    assert.deepEqual(status(app), NOT_INSTALLED);
  });

  it("reports the site's own install on Helix 6", async () => {
    const app = await loaded({
      siteRead: HLX6_READ,
      setup: withInstall({ version: 'v2', site: V2, org: null }, { hlx6: true }),
    });
    assert.deepEqual(status(app), { tone: 'positive', text: 'Request Publish - Multi Step' });
  });

  it('reads only the site config on Helix 6 when the worker has no view', async () => {
    const app = await loaded({
      siteRead: HLX6_READ,
      orgRead: { config: ORG_INSTALL, status: 200, hlx6: false },
      setup: { ok: false, status: 503, data: {} },
    });
    assert.equal(app.version, null);
    assert.deepEqual(status(app), NOT_INSTALLED);
  });

  it("keeps the org's rows on a legacy site", async () => {
    const viaWorker = await loaded({ setup: withInstall({ version: 'v2', site: NONE, org: V2 }) });
    assert.deepEqual(status(viaWorker), { tone: 'positive', text: 'Request Publish - Multi Step' });
    const viaDa = await loaded({
      orgRead: { config: ORG_INSTALL, status: 200, hlx6: false },
      setup: { ok: false, status: 503, data: {} },
    });
    assert.deepEqual(status(viaDa), { tone: 'positive', text: 'Request Publish - Multi Step' });
  });
});

// The route the app first picks can be the wrong one; the worker's `installed` sends it to the
// other route. What the first answer said about Helix 6 must survive a second answer that
// doesn't say it (an outage, an older route).
describe('setup app route switch', () => {
  const V2 = { version: 'v2', library: 'v2', apps: 'v2' };

  // Nothing in the DA reads: the app starts on the Single Step route (/api/setup), whose answer
  // says Helix 6 and sends it to the Multi Step route, which then has no answer.
  it('keeps the Helix 6 answer of the first route when the second one has none', async () => {
    const routes = [];
    const app = await loaded({
      siteRead: { ...READ, hlx6: false },
      setupFor: (version) => {
        routes.push(version);
        return version === 'v1'
          ? setupAnswer({
            hlx6: true,
            permissionsMode: 'site-roles',
            workflowConfig: { ...VIEW, installed: { version: 'v2', site: V2, org: null } },
          })
          : { ok: false, status: 503, data: {} };
      },
    });
    assert.deepEqual(routes, ['v1', 'v2']);
    assert.equal(app._hlx6, true);
  });
});

// Where the site config is read: the worker's backend when it names one, else the admin ping.
// The API host may rate-limit a Helix 6 site for a minute.
describe('setup app site config read', () => {
  it('reads the site config again where the worker says the site is', async () => {
    const reads = [];
    const config = model.daConfigToSheets({ library: [{ path: '/x' }] });
    const app = setupApp({
      readConfig: async (org, site, { backend } = {}) => {
        reads.push([site, backend]);
        if (!site) return { config: null, status: 404, hlx6: false };
        return backend === 'hlx6' ? { config, status: 200, hlx6: true } : { ...READ, hlx6: false };
      },
      setup: setupAnswer({ backend: 'hlx6' }),
    });
    await app.loadSite('org', 'site');
    assert.deepEqual(reads, [['site', undefined], [undefined, undefined], ['site', 'hlx6']]);
    assert.equal(app._siteConfig, config);
  });

  it('reads once when the worker agrees or names no backend', async () => {
    const reads = [];
    const app = setupApp({
      readConfig: async (org, site, { backend } = {}) => {
        reads.push([site, backend]);
        return { ...READ, hlx6: false };
      },
      setup: setupAnswer({ backend: 'legacy' }),
    });
    await app.loadSite('org', 'site');
    assert.deepEqual(reads, [['site', undefined], [undefined, undefined]]);
  });

  // /api/setup (Single Step) names no backend, so the app asks GET /api/v2/backend.
  // Under an operator's da pin it follows the worker to DA instead of keeping the
  // ping's api.aem.live read and its refusal.
  it('asks the worker where the site is when its setup answer names none', async () => {
    const reads = [];
    const app = setupApp({
      readConfig: async (org, site, { backend } = {}) => {
        reads.push([site, backend]);
        if (!site) return { config: null, status: 404, hlx6: false };
        return backend === 'legacy'
          ? { ...READ, hlx6: false } : { config: null, status: 403, hlx6: true };
      },
      workerBackend: 'legacy',
    });
    await app.loadSite('org', 'site');
    assert.deepEqual(reads, [['site', undefined], [undefined, undefined], ['site', 'legacy']]);
    assert.deepEqual([app._readOnly, app._hlx6], [false, false]);
  });

  it('keeps the ping\'s read when the worker can\'t say', async () => {
    const reads = [];
    const app = setupApp({
      readConfig: async (org, site, { backend } = {}) => {
        reads.push([site, backend]);
        return site
          ? { config: null, status: 403, hlx6: true } : { config: null, status: 404, hlx6: false };
      },
    });
    await app.loadSite('org', 'site');
    assert.deepEqual(reads, [['site', undefined], [undefined, undefined]]);
    assert.deepEqual([app._readOnly, app._hlx6], [true, true]);
  });

  it("shows the worker's busy answer in its own words", async () => {
    const app = await loaded({
      setup: { ok: false, status: 503, data: { error: SITE_BUSY, code: 'rate-limited', retryAfter: 60 } },
    });
    assert.equal(app._workflowError, SITE_BUSY);
  });

  it('says the site is busy once when the worker and the config read both say so', async () => {
    const app = await loaded({
      siteRead: {
        config: null, status: 429, hlx6: true, busy: true,
      },
      setup: { ok: false, status: 503, data: { error: SITE_BUSY, code: 'rate-limited', retryAfter: 60 } },
    });
    assert.equal(app._workflowError, SITE_BUSY);
    assert.equal(app._message, null);
  });

  it('says the site is busy when its config read gives up', async () => {
    const app = await loaded({
      siteRead: {
        config: null, status: 429, hlx6: true, busy: true,
      },
    });
    assert.deepEqual({ ...app._message }, { section: null, type: 'error', text: SITE_BUSY });
    assert.equal(app._readOnly, false);
  });

  it('shows that it waits for a busy site while loading', async () => {
    const labels = [];
    const app = setupApp({
      readConfig: async (org, site, { onWait } = {}) => {
        if (site) {
          onWait(60000);
          // eslint-disable-next-line no-use-before-define
          labels.push(app.renderContent().includes(SITE_BUSY_WAITING));
          onWait(0);
          // eslint-disable-next-line no-use-before-define
          labels.push(app.renderContent().includes(SITE_BUSY_WAITING));
        }
        return { ...READ, hlx6: false };
      },
    });
    await app.loadSite('org', 'site');
    assert.deepEqual(labels, [true, false]);
    app._state = 'loading';
    assert.doesNotMatch(app.renderContent(), /site is busy/);
  });
});
