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
/* eslint-disable import/no-unresolved */
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import createLocalizationCore, { createGatewayClient } from '../../localization-core/index.js';
import { createMerge } from '../../deps/translation-tester/merge.js';
import createGateway from './gateway.js';
import { createStubVendor } from './stub-vendor.js';
import samples from './samples.js';
import {
  checkSetup, readOrgConfig, applySetup, samplesPlan, dntPlan, effectiveDntConfig, copySources,
  targetLocations,
} from './da.js';
import {
  ensureGatewayConfig, saveCredential, removeCredential, credentialStatus, missingCredentials,
} from './gateway-config.js';
import createLogPanel from './log-panel.js';
import createRunPanel from './run-panel.js';
import createRunner from './runner.js';
import { checkLanguages, languageStatus, shortKey } from './run-summary.js';
import createJobStore, { savedLang, savedWrite } from './jobs-store.js';
import { connectorSavedNote, runSavedNote, resumeStatusError } from './saved-jobs.js';
import { describeError, HINTS } from './hints.js';
import {
  siteStatusModel, manifestWarnings, connectorSummaryLine, usesStub, authHelp, gatewayAuthHelp,
  credentialFields, pathLinks, GATEWAY_PRESETS, gatewayPreset, gatewayWarning, isPlaceholder,
  resultsTable, headersPrefill, optionsPrefill, optionDescriptions, prefillText, nextPrefill,
} from './flow.js';
import {
  defaultTargetPath, parseJson, parseList, isCurrentJob, createGeneration,
  createLocalConnectorSource, createBlobImporter, findConnectorFiles, LOCAL_BASE,
} from './util.js';

const SETTINGS_KEY = 'translation-tester:settings:v2';
const HEADERS_KEY = 'translation-tester:egress-headers';
const GATEWAY_KEY = 'translation-tester:gateway';
const GATEWAY_CONNECTOR_KEY = 'translation-tester:gateway-connector';
const FIELDS = ['org', 'site', 'options', 'sourceLang', 'targets'];
const TITLE = 'Translation test';
const SITE_ACTIONS = {
  'create-dnt': { text: 'Create DNT config', plan: (check) => dntPlan({ check }) },
  'create-samples': { text: 'Create sample pages', plan: (check) => samplesPlan({ check, samples }) },
};
const STATUS_ICONS = {
  ok: '✓', info: '○', warning: '!', error: '✗',
};
const SDK_TIMEOUT_MS = 5000;
const APP_URL = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/translation-tester/translation-tester?ref=translation-tester-app';

const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
const defaults = {
  org: 'shsteimer',
  site: 'da-playground',
  options: '',
  sourceLang: 'en',
  targets: 'de,fr',
};
const state = {
  connector: null,
  dntConfig: {},
  setup: null,
  job: null,
  fetched: {},
  pickedFiles: [],
  folderDirty: true,
  continuing: false,
  running: false,
  run: null,
  banner: null,
  credentials: null,
  credentialBusy: false,
};
const jobStore = createJobStore({ storage: localStorage });
const sessionKeys = new Set();
const enteredSecrets = new Set();
const siteGeneration = createGeneration();
const loadGeneration = createGeneration();
const sampleFiles = Object.keys(samples);
let runPanel;
let runner;
let token = '';
let logPanel;
let daFetch;
let core;
let local;
let stubVendor;
const prefilled = { headers: '', options: '' };

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  kids.forEach((k) => node.append(k));
  return node;
};
const orgSite = () => {
  const org = $('org')?.value.trim() ?? saved.org ?? defaults.org;
  const site = $('site')?.value.trim() ?? saved.site ?? defaults.site;
  return `${org}/${site}`;
};

function readHeaders() {
  try {
    return JSON.parse(sessionStorage.getItem(HEADERS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

const readGatewayUrl = () => (localStorage.getItem(GATEWAY_KEY) ?? '').trim();

function log(kind, data, extra) {
  return logPanel.add(kind, data, extra);
}

function renderBanner() {
  const box = $('banner');
  const b = state.banner;
  box.hidden = !b;
  box.textContent = '';
  if (!b) return;
  box.className = `tt-banner tt-banner-${b.severity}`;
  box.append(
    el('strong', { textContent: `${b.step}: ${b.code}` }),
    el('span', { textContent: ` ${b.message}` }),
  );
  if (b.hint) box.append(el('span', { className: 'tt-hint', textContent: b.hint }));
  if (b.problems?.length > 1) {
    const list = el('ul', { className: 'tt-problems' });
    b.problems.forEach((line) => list.append(el('li', { textContent: line })));
    box.append(list);
  }
  const actions = el('span', { className: 'tt-banner-actions' });
  if (b.retry) {
    actions.append(el('button', {
      type: 'button',
      textContent: 'Retry from here',
      disabled: state.credentialBusy,
      onclick: () => { if (!state.credentialBusy) runner.retry(); },
    }));
  }
  if (b.logId) {
    actions.append(el('button', {
      type: 'button', className: 'tt-link', textContent: 'Show in log', onclick: () => logPanel.reveal(b.logId),
    }));
  }
  actions.append(el('button', {
    type: 'button',
    className: 'tt-link',
    textContent: 'Dismiss',
    onclick: () => {
      state.banner = null;
      renderBanner();
    },
  }));
  box.append(actions);
}

function loadedId() {
  return state.connector && !state.folderDirty ? state.connector.id : null;
}

function renderRun() {
  if (!runPanel || !state.run) return;
  const id = loadedId();
  const entry = id ? jobStore.get(id) : null;
  runPanel.render(state.run, {
    connectorText: state.connector ? '' : connectorSavedNote({ jobs: jobStore.list() }),
    jobSaved: entry ? { id, text: runSavedNote({ id, entry }) } : null,
    resultsModel: resultsTable({ entry }),
    blocked: state.credentialBusy,
  });
}

function report(step, error, { logId, severity = 'error' } = {}) {
  if (state.running) return;
  state.banner = {
    step, severity, logId, ...describeError(error),
  };
  renderBanner();
}

function problemLines(list) {
  return list.map((w) => {
    const d = describeError(w.error);
    return `${w.step} ${w.id}${w.lang ? ` (${w.lang})` : ''}: ${d.code} ${d.message}`;
  });
}

function stubActive() {
  return Boolean(state.connector) && usesStub({
    manifest: state.connector.manifest,
    matches: (url) => stubVendor.matches(url),
  });
}

function loadWarnings() {
  if (!state.connector) return [];
  let options;
  try {
    options = parseJson($('options').value, {});
  } catch {
    options = {};
  }
  return manifestWarnings({
    manifest: state.connector.manifest,
    options,
    headers: readHeaders(),
    stubbed: stubActive(),
    gateway: Boolean(readGatewayUrl()),
    credentials: Object.fromEntries(Object.entries(state.credentials?.fields ?? {})
      .filter(([, status]) => status === 'set')
      .map(([name]) => [name, true])),
  });
}

function renderLoadWarnings() {
  const box = $('load-warnings');
  const warnings = loadWarnings();
  box.hidden = !warnings.length;
  box.textContent = '';
  warnings.forEach((w) => box.append(el('div', { textContent: w })));
}

function failStep(step, error, logId) {
  const id = logId ?? log('app-error', { message: `${step}: ${error.code} ${error.message}` });
  report(step, error, { logId: id });
}

async function runCall(step, method, fn, summary) {
  log(`call:${method}`, summary ?? {});
  const started = Date.now();
  let result;
  try {
    result = await fn();
  } catch (e) {
    result = { error: { code: 'app-error', message: e.message } };
  }
  const logId = log(`result:${method}`, result, { durationMs: Date.now() - started });
  if (result.error) failStep(step, result.error, logId);
  return { result, logId };
}

function settings() {
  return Object.fromEntries(FIELDS.map((f) => [f, $(f).value]));
}

function inputs(step) {
  const s = settings();
  try {
    return {
      org: s.org.trim(),
      site: s.site.trim(),
      options: parseJson(s.options, {}),
      sourceLang: s.sourceLang.trim(),
      targets: parseList(s.targets),
    };
  } catch (e) {
    const error = { code: 'invalid-input', message: `Connector options are not valid JSON: ${e.message}` };
    failStep(step, error);
    return { error };
  }
}

function renderOptionHelp() {
  const box = $('options-help');
  box.textContent = '';
  const list = state.connector ? optionDescriptions(state.connector.manifest) : [];
  box.hidden = !list.length;
  list.forEach(({ name, description }) => box.append(el('div', { textContent: `${name}: ${description}` })));
}

const CREDENTIAL_TEXT = { set: 'stored', 'not-set': 'not stored', invalid: 'invalid for this gateway' };

function renderCredentials(show) {
  const box = $('credentials-field');
  const fields = state.connector ? credentialFields(state.connector.manifest) : [];
  box.hidden = !show || !fields.length;
  const list = $('credentials-inputs');
  list.textContent = '';
  if (box.hidden) return;
  const statuses = state.credentials?.fields;
  const where = state.credentials?.configSite;
  $('credentials-where').textContent = where
    ? `Stored in the gateway for ${where}. Ids are in its /.da/loc/config/translation.json.`
    : 'Checking…';
  const busy = state.running || state.credentialBusy || !statuses;
  fields.forEach(({ name, required }) => {
    const status = statuses?.[name];
    const level = { set: 'ok', invalid: 'error' }[status] ?? (required ? 'warning' : 'info');
    const input = el('input', {
      type: 'password', autocomplete: 'off', placeholder: status === 'set' ? 'new value to replace it' : 'value',
    });
    input.setAttribute('aria-label', name);
    input.disabled = busy;
    // eslint-disable-next-line no-use-before-define
    const save = () => onSaveCredential(name, input);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    const row = el(
      'div',
      { className: `tt-status tt-status-${level}` },
      el('span', { className: 'tt-status-icon', textContent: STATUS_ICONS[level] }),
      el('strong', { textContent: required ? name : `${name} (optional)` }),
      el('span', { textContent: CREDENTIAL_TEXT[status] ?? '' }),
      input,
      el('button', {
        type: 'button', textContent: 'Store', disabled: busy, onclick: save,
      }),
    );
    if (status === 'set' || status === 'invalid') {
      row.append(el('button', {
        type: 'button',
        className: 'tt-link',
        textContent: 'Remove',
        disabled: busy,
        // eslint-disable-next-line no-use-before-define
        onclick: () => onRemoveCredential(name),
      }));
    }
    if (status === 'invalid') {
      row.append(el('small', { className: 'tt-hint', textContent: HINTS['secret-invalid'] }));
    }
    list.append(row);
  });
}

function renderSummary() {
  const stubbed = stubActive();
  const box = $('load-summary');
  box.hidden = !state.connector;
  box.textContent = state.connector ? connectorSummaryLine(state.connector.manifest, stubbed) : '';
  const gateway = Boolean(readGatewayUrl());
  $('headers-field').hidden = stubbed || gateway;
  renderCredentials(!stubbed && gateway);
  const authBox = $('auth-help');
  authBox.hidden = !state.connector;
  if (state.connector) {
    authBox.textContent = (gateway ? gatewayAuthHelp : authHelp)(state.connector.manifest).text;
  }
  renderOptionHelp();
}

function applyPrefill() {
  const { manifest } = state.connector;
  const headersNext = prefillText(headersPrefill(manifest));
  const optionsNext = prefillText(optionsPrefill(manifest));
  const headersBox = $('headers');
  const optionsBox = $('options');
  const headers = nextPrefill({
    current: headersBox.value, previous: prefilled.headers, next: headersNext,
  });
  if (headers !== headersBox.value) {
    headersBox.value = headers;
    if (headers) sessionStorage.setItem(HEADERS_KEY, headers);
    else sessionStorage.removeItem(HEADERS_KEY);
  }
  const options = nextPrefill({
    current: optionsBox.value, previous: prefilled.options, next: optionsNext,
  });
  if (options !== optionsBox.value) {
    optionsBox.value = options;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings()));
  }
  prefilled.headers = headersNext;
  prefilled.options = optionsNext;
}

async function loadFrom(url, generation) {
  const { result } = await runCall('load', 'loadConnector', () => core.loadConnector(url), { source: 'files' });
  if (!loadGeneration.isCurrent(generation)) return { stale: true };
  if (result.error) {
    state.connector = null;
    renderSummary();
    renderRun();
    return { error: result.error };
  }
  state.connector = result.connector;
  applyPrefill();
  renderSummary();
  renderLoadWarnings();
  renderRun();
  return { connector: result.connector };
}

async function doLoadFiles() {
  const generation = loadGeneration.next();
  const found = findConnectorFiles(state.pickedFiles);
  if (found.error) {
    failStep('load', found.error);
    return found;
  }
  let texts;
  try {
    texts = await Promise.all([found.manifestFile.text(), found.moduleFile.text()]);
  } catch (e) {
    const error = { code: 'missing-files', message: `Could not read the files in ${found.location}/ (${e.message}). Choose the folder again.` };
    failStep('load', error);
    return { error };
  }
  if (!loadGeneration.isCurrent(generation)) return { stale: true };
  local.set({ manifestText: texts[0], moduleText: texts[1] });
  const res = await loadFrom(LOCAL_BASE, generation);
  if (res.error || res.stale) return res;
  state.folderDirty = false;
  return { ...res, location: found.location };
}

const gatewayMode = () => Boolean(readGatewayUrl());

const gatewayClient = () => createGatewayClient({
  fetch: (u, init) => window.fetch(u, init),
  baseUrl: readGatewayUrl(),
  getToken: () => token,
});

async function doLoadGateway(pick) {
  const generation = loadGeneration.next();
  if (isPlaceholder(readGatewayUrl())) {
    const error = { code: 'no-gateway', message: gatewayWarning(readGatewayUrl()) };
    failStep('load', error);
    return { error };
  }
  const list = await gatewayClient().connectors();
  if (!loadGeneration.isCurrent(generation)) return { stale: true };
  if (list.error) {
    failStep('load', list.error);
    return list;
  }
  const ids = Object.keys(list.connectors).sort();
  if (!ids.length) {
    const error = { code: 'no-connectors', message: `${readGatewayUrl()}/connectors lists no connectors` };
    failStep('load', error);
    return { error };
  }
  const wanted = pick ?? localStorage.getItem(GATEWAY_CONNECTOR_KEY);
  const id = ids.includes(wanted) ? wanted : ids[0];
  localStorage.setItem(GATEWAY_CONNECTOR_KEY, id);
  runPanel.setConnectors(ids, id);
  const entry = list.connectors[id];
  const { result } = await runCall('load', 'loadGatewayConnector', () => core.loadGatewayConnector({ id, entry }), { id, entry });
  if (!loadGeneration.isCurrent(generation)) return { stale: true };
  if (result.error) {
    state.connector = null;
    renderSummary();
    renderRun();
    return { error: result.error };
  }
  state.connector = result.connector;
  state.credentials = null;
  applyPrefill();
  renderSummary();
  renderLoadWarnings();
  renderRun();
  state.folderDirty = false;
  // eslint-disable-next-line no-use-before-define
  refreshCredentials();
  return { connector: result.connector, location: result.connector.baseUrl };
}

async function doLanguages() {
  const i = inputs('languages');
  if (i.error) return i;
  const { org, site, options } = i;
  const { result } = await runCall('languages', 'languages', () => core.languages({
    connector: state.connector, options, org, site,
  }), { org, site, options });
  if (result.error) return result;
  const check = checkLanguages({
    pairs: result.pairs, sourceLang: i.sourceLang, targets: i.targets,
  });
  if (check.error) failStep('languages', check.error);
  return check;
}

function setupInputs() {
  const s = settings();
  return { org: s.org.trim(), site: s.site.trim() };
}

const credentialsActive = () => gatewayMode() && Boolean(state.connector) && !stubActive()
  && credentialFields(state.connector.manifest).length > 0;

const credentialGeneration = createGeneration();

const credentialArgs = () => {
  const { org, site } = setupInputs();
  return {
    source: core.source, client: gatewayClient(), org, site, connector: state.connector.id, log,
  };
};

async function refreshCredentials() {
  if (!credentialsActive()) {
    state.credentials = null;
    return null;
  }
  const generation = credentialGeneration.next();
  const { connector } = state;
  const fields = credentialFields(connector.manifest).map((f) => f.name);
  const res = await credentialStatus({ ...credentialArgs(), fields });
  if (!credentialGeneration.isCurrent(generation) || state.connector !== connector) return null;
  if (res.error) {
    state.credentials = null;
    report('credentials', res.error);
  } else {
    state.credentials = res;
  }
  renderCredentials(true);
  renderLoadWarnings();
  return res;
}

async function onCredentialChange(action, name, fn) {
  if (state.credentialBusy || state.running) return;
  state.credentialBusy = true;
  renderCredentials(true);
  renderRun();
  renderBanner();
  const { result } = await runCall('credentials', action, fn, { connector: state.connector.id, field: name });
  state.credentialBusy = false;
  renderRun();
  renderBanner();
  if (!result.error) await refreshCredentials();
  else renderCredentials(true);
}

function onSaveCredential(name, input) {
  const { value } = input;
  if (!value || !credentialsActive() || state.credentialBusy || state.running) return;
  enteredSecrets.add(value);
  // eslint-disable-next-line no-param-reassign
  input.value = '';
  onCredentialChange('storeCredential', name, () => saveCredential({ ...credentialArgs(), field: name, value }));
}

function onRemoveCredential(name) {
  if (!credentialsActive()) return;
  onCredentialChange('removeCredential', name, () => removeCredential({ ...credentialArgs(), field: name }));
}

async function doConfig() {
  if (!gatewayMode()) return { summary: 'not needed without a gateway', details: [] };
  if (stubActive()) return { summary: 'not needed: the vendor is simulated in the browser', details: [] };
  const i = inputs('config');
  if (i.error) return i;
  const { org, site } = i;
  const { result } = await runCall('config', 'gatewayConfig', () => ensureGatewayConfig({
    source: core.source,
    org,
    site,
    connectorId: state.connector.id,
    sourceLang: i.sourceLang,
    targets: i.targets,
    log,
  }), {
    org, site, connector: state.connector.id, targets: i.targets,
  });
  if (result.error) return result;
  const fields = credentialFields(state.connector.manifest);
  if (fields.length) {
    const health = await refreshCredentials();
    if (!health) return { stale: true };
    if (health.error) return health;
    const missing = missingCredentials(fields, health.fields);
    if (missing.length) {
      const invalid = missing.some((name) => health.fields[name] === 'invalid');
      const error = {
        code: invalid ? 'secret-invalid' : 'secret-missing',
        message: `${state.connector.id} needs ${missing.join(', ')} stored in the gateway for ${health.configSite}`,
      };
      failStep('config', error);
      return { error };
    }
  }
  const where = result.use ? ` (config from ${result.use})` : '';
  return {
    summary: result.added.length
      ? `added ${result.added.length} row${result.added.length === 1 ? '' : 's'}${where}`
      : `connector and locations already set${where}`,
    details: result.added,
  };
}

function renderSite() {
  const box = $('site-status');
  box.textContent = '';
  if (!state.setup) {
    box.append(el('div', { className: 'tt-status tt-status-info', textContent: 'Checking…' }));
    return;
  }
  state.setup.model.rows.forEach((r) => {
    const row = el(
      'div',
      { className: `tt-status tt-status-${r.level}` },
      el('span', { className: 'tt-status-icon', textContent: STATUS_ICONS[r.level] }),
      el('span', { textContent: r.text }),
    );
    (r.links ?? []).forEach((link) => row.append(el('a', {
      href: link.url, target: '_blank', rel: 'noopener', textContent: link.text,
    })));
    if (r.action) {
      row.append(el('button', {
        id: r.action,
        type: 'button',
        textContent: SITE_ACTIONS[r.action].text,
        disabled: state.running,
        onclick: (e) => {
          e.currentTarget.disabled = true;
          // eslint-disable-next-line no-use-before-define
          createMissing(r.action);
        },
      }));
    }
    if (r.hint) row.append(el('small', { className: 'tt-hint', textContent: r.hint }));
    box.append(row);
  });
}

function resetSetup() {
  siteGeneration.next();
  state.setup = null;
  state.dntConfig = {};
  renderSite();
}

async function doSetup() {
  const i = setupInputs();
  const generation = siteGeneration.next();
  state.setup = null;
  state.dntConfig = {};
  renderSite();
  log('call:setup', i);
  let check;
  try {
    check = await checkSetup({
      source: core.source,
      orgConfig: ({ org }) => readOrgConfig({ fetch: daFetch, org }),
      ...i,
      samples,
    });
  } catch (e) {
    check = { error: { code: 'app-error', message: e.message } };
  }
  if (!siteGeneration.isCurrent(generation)) {
    log('stale-response', { call: 'setup' });
    return { stale: true };
  }
  const model = siteStatusModel({ check, org: i.org, site: i.site });
  if (!check.error) state.dntConfig = effectiveDntConfig(check);
  state.setup = { check, model };
  log('result:setup', { status: model.status, rows: model.rows.map((r) => `${r.level}: ${r.text}`) });
  renderSite();
  return model.error ? { error: model.error } : { model };
}

async function applyPlan(plan) {
  const i = setupInputs();
  let res;
  try {
    res = await applySetup({
      source: core.source, org: i.org, site: i.site, plan, log,
    });
  } catch (e) {
    res = { error: { code: 'app-error', message: e.message } };
  }
  log('result:setup-apply', res);
  return res;
}

async function createMissing(action) {
  const plan = state.setup ? SITE_ACTIONS[action].plan(state.setup.check) : [];
  if (plan.length) {
    const res = await applyPlan(plan);
    if (res.error) report('setup', res.error);
  }
  await doSetup();
}

function resetJobViews() {
  state.fetched = {};
}

function setJob(job) {
  const changed = state.job?.submissionKey !== job?.submissionKey;
  state.job = job;
  if (changed) resetJobViews();
  renderRun();
}

const jobConnectorId = (job) => job?.connector?.id ?? state.connector?.id;

function saveJob(job, meta) {
  const id = jobConnectorId(job);
  if (meta) jobStore.start(id, job, meta);
  else jobStore.update(id, job);
  setJob(job);
}

function discardJob(id) {
  jobStore.remove(id);
  if (jobConnectorId(state.job) === id) setJob(null);
  renderRun();
}

function confirmReplace(id) {
  if (!id || !jobStore.get(id)) return true;
  // eslint-disable-next-line no-alert
  return window.confirm(`Replace the saved job for ${id} with a new one?`);
}

const submitGeneration = createGeneration();

async function doSubmit(isActive = () => true) {
  const generation = submitGeneration.next();
  const i = inputs('submit');
  if (i.error) return i;
  const { org, site } = i;
  const files = sampleFiles;
  const logStep = (step, data) => log(step, data);
  const { result: prepared } = await runCall('submit', 'prepare', () => copySources({
    source: core.source,
    org,
    site,
    files,
    connectorId: state.connector.id,
    sourceLang: i.sourceLang,
    log: logStep,
  }), { org, site, files });
  if (prepared.error) return prepared;
  if (!submitGeneration.isCurrent(generation) || !isActive()) {
    log('stale-response', { call: 'prepare' });
    return { stale: true };
  }
  const { result: res } = await runCall('submit', 'submit', () => core.submit({
    connector: state.connector,
    options: i.options,
    org,
    site,
    paths: prepared.paths,
    sourceLang: i.sourceLang,
    sourceRoot: prepared.sourceRoot,
    targets: i.targets,
    title: TITLE,
    dntConfig: state.dntConfig,
    locations: targetLocations(state.connector.id, i.targets),
  }), { ...i, dntConfig: Object.keys(state.dntConfig) });
  if (res.error && !res.job) return res;
  if (!submitGeneration.isCurrent(generation) || !isActive()) {
    log('stale-response', { call: 'submit', submissionKey: res.job?.submissionKey });
    return { stale: true };
  }
  sessionKeys.add(res.job.submissionKey);
  saveJob(res.job, {
    org, site, sourceLang: i.sourceLang, targets: i.targets, stub: stubActive(),
  });
  if (res.error) return res;
  return {
    summary: `${res.job.items.length} file${res.job.items.length === 1 ? '' : 's'}, job ${shortKey(res.job.submissionKey)}`,
    details: [`job ${res.job.submissionKey}`, `source copies in ${prepared.sourceRoot}`],
    links: pathLinks({ org, site, paths: prepared.paths }),
  };
}

async function doStatus(isActive = () => true) {
  if (!state.job) return null;
  const i = inputs('status');
  if (i.error) return i;
  const { job } = state;
  const { result: res } = await runCall('status', 'status', () => core.status({
    connector: state.connector, options: i.options, job,
  }), { jobId: job.submissionKey });
  if (!isCurrentJob(state.job, job) || !isActive()) {
    log('stale-response', { call: 'status', submissionKey: job.submissionKey });
    return null;
  }
  if (res.job) saveJob(res.job);
  if (res.error) return res;
  jobStore.setStatuses(jobConnectorId(res.job), res.job.submissionKey, Object.fromEntries(
    res.job.targets.map((lang) => [lang, languageStatus(res.items, lang)]),
  ));
  renderRun();
  return res;
}

async function doFetch(lang, isActive = () => true) {
  if (!state.job) return null;
  const i = inputs('fetch');
  if (i.error) return i;
  const { job } = state;
  const { result: res } = await runCall('fetch', 'fetch', () => core.fetch({
    connector: state.connector, options: i.options, job, lang,
  }), { lang });
  if (!isCurrentJob(state.job, job) || !isActive()) {
    log('stale-response', { call: 'fetch', lang, submissionKey: job.submissionKey });
    return null;
  }
  if (res.job) saveJob(res.job);
  if (res.error) return res;
  jobStore.markFetched(jobConnectorId(res.job), job.submissionKey, lang);
  state.fetched[lang] = res.items;
  return res;
}

async function doWrite({ id, lang }) {
  const item = state.fetched[lang]?.find((it) => it.id === id);
  if (!item) return { error: { code: 'app-error', message: `no fetched content for ${lang}:${id}` } };
  const i = inputs('write');
  if (i.error) return i;
  const { org, site } = i;
  const path = defaultTargetPath(item.path, lang);
  const { result: res } = await runCall('write', 'write', () => core.write({
    org, site, path, content: item.content, fileType: item.fileType,
  }), {
    org, site, path, fileType: item.fileType,
  });
  jobStore.recordWrite(jobConnectorId(state.job), state.job.submissionKey, {
    lang, itemId: id, path, result: res,
  });
  renderRun();
  return res.error ? res : { ...res, path };
}

function field(id, label, multiline) {
  const input = el(multiline ? 'textarea' : 'input', { id, rows: 2 });
  if (!multiline) input.type = 'text';
  input.value = saved[id] ?? defaults[id];
  input.addEventListener('input', () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings()));
    if (id === 'options') renderLoadWarnings();
    if (['org', 'site'].includes(id)) {
      resetSetup();
      credentialGeneration.next();
      state.credentials = null;
      if (credentialsActive()) renderCredentials(true);
      renderLoadWarnings();
    }
  });
  if (['org', 'site'].includes(id)) {
    input.addEventListener('change', () => {
      doSetup();
      refreshCredentials();
    });
  }
  const extra = id === 'options' ? [el('small', { id: 'options-help', hidden: true })] : [];
  return el('label', { className: `tt-field tt-field-${id.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}` }, el('span', { textContent: label }), input, ...extra);
}

function gatewayField() {
  const input = el('input', {
    id: 'gateway', type: 'text', placeholder: 'http://localhost:8787/gateway', value: readGatewayUrl(),
  });
  input.setAttribute('aria-label', 'Gateway URL');
  const preset = el('select', { id: 'gateway-preset' });
  GATEWAY_PRESETS.forEach((p) => preset.append(el('option', { value: p.id, textContent: p.label })));
  const warning = el('small', { className: 'tt-field-error', hidden: true });
  const sync = () => {
    preset.value = gatewayPreset(input.value);
    warning.textContent = gatewayWarning(input.value);
    warning.hidden = !warning.textContent;
    input.hidden = preset.value === 'direct';
  };
  const save = () => {
    localStorage.setItem(GATEWAY_KEY, input.value.trim());
    // eslint-disable-next-line no-use-before-define
    resetConnector();
  };
  input.addEventListener('input', () => {
    save();
    sync();
  });
  // eslint-disable-next-line no-use-before-define
  input.addEventListener('change', () => onGateway());
  preset.addEventListener('change', () => {
    const chosen = GATEWAY_PRESETS.find((p) => p.id === preset.value);
    if (chosen.url !== undefined) {
      input.value = chosen.url;
      save();
    }
    sync();
    if (chosen.id === 'custom') {
      preset.value = 'custom';
      input.hidden = false;
      input.focus();
    } else if (chosen.id === 'preview') {
      const at = input.value.indexOf('<branch>');
      input.focus();
      input.setSelectionRange(at, at + '<branch>'.length);
    // eslint-disable-next-line no-use-before-define
    } else if (chosen.url) onGateway();
  });
  sync();
  return el(
    'div',
    { className: 'tt-field tt-field-gateway' },
    el('label', { htmlFor: 'gateway-preset', textContent: 'Gateway' }),
    el('div', { className: 'tt-row' }, preset, input),
    warning,
    el('small', { textContent: 'Dev: run `npm run dev` in da-msm. With a gateway, connectors come from its list and credentials from its store.' }),
  );
}

function credentialsField() {
  return el(
    'div',
    { id: 'credentials-field', className: 'tt-field tt-field-credentials', hidden: true },
    el('span', { textContent: 'Credentials (sent once to the gateway store, never kept here or logged)' }),
    el('small', { id: 'credentials-where' }),
    el('div', { id: 'credentials-inputs', className: 'tt-status-list' }),
  );
}

function headersField() {
  const input = el('textarea', { id: 'headers', rows: 2 });
  const error = el('small', { className: 'tt-field-error', hidden: true });
  input.value = sessionStorage.getItem(HEADERS_KEY) ?? '';
  input.addEventListener('input', () => {
    try {
      const value = parseJson(input.value, {});
      sessionStorage.setItem(HEADERS_KEY, JSON.stringify(value));
      error.hidden = true;
      input.classList.remove('tt-invalid');
      renderLoadWarnings();
    } catch (e) {
      error.hidden = false;
      error.textContent = `Not valid JSON: ${e.message}`;
      input.classList.add('tt-invalid');
    }
  });
  return el(
    'label',
    { id: 'headers-field', className: 'tt-field tt-field-headers' },
    el('span', { textContent: 'Credentials: egress headers as JSON (this tab only, never logged)' }),
    input,
    el('small', { id: 'auth-help', hidden: true }),
    el('small', { textContent: 'Requests go straight from your browser, so the vendor API must allow CORS.' }),
    error,
  );
}

const card = (num, title, ...kids) => el(
  'section',
  { className: 'tt-card' },
  el('h2', {}, el('span', { className: 'tt-num', textContent: num }), title),
  ...kids,
);

function siteCard() {
  return card(
    '1',
    'Site',
    el('div', { className: 'tt-row' }, field('org', 'Org'), field('site', 'Site')),
    el('div', { id: 'site-status', className: 'tt-status-list' }),
    el('p', { className: 'tt-help', textContent: 'Test pages go to /drafts/translation-tester/<connector>/<lang>/.' }),
  );
}

function connectorCard() {
  return card(
    '2',
    'Connector',
    runPanel.connectorNote,
    runPanel.folder,
    el('p', { id: 'load-summary', className: 'tt-summary', hidden: true }),
    el('div', { id: 'load-warnings', className: 'tt-note', hidden: true }),
    gatewayField(),
    el('div', { className: 'tt-stack' }, field('options', 'Options (connector options JSON)', true), headersField(), credentialsField()),
  );
}

function runCard() {
  return card(
    '3',
    'Run',
    runPanel.jobNote,
    el(
      'div',
      { className: 'tt-stack' },
      field('sourceLang', 'From (source language)'),
      field('targets', 'To (target languages, comma separated)'),
    ),
    runPanel.controls,
    runPanel.progress,
  );
}

function build() {
  $('app').append(siteCard(), connectorCard(), runCard());
  renderSite();
}

const noFolder = { code: 'no-folder', message: 'Choose your connector folder' };

const runSteps = {
  isLoaded: () => !gatewayMode() && Boolean(state.connector) && !state.folderDirty,
  savedLang: (lang) => savedLang(jobStore.get(jobConnectorId(state.job)), lang),
  savedWrite: ({ id, lang }) => savedWrite(jobStore.get(jobConnectorId(state.job)), lang, id),
  async setup() {
    const checked = await doSetup();
    if (checked.error || checked.stale) return checked;
    const plan = samplesPlan({ check: state.setup.check, samples });
    if (!plan.length) return { summary: 'all sample files exist', details: [] };
    const applied = await applyPlan(plan);
    if (applied.error) return applied;
    const after = await doSetup();
    if (after.error || after.stale) return after;
    const { created } = applied;
    return {
      summary: `created ${created.length} file${created.length === 1 ? '' : 's'}`,
      details: created,
    };
  },
  async load() {
    if (!gatewayMode() && !state.pickedFiles.length) {
      failStep('load', noFolder);
      return { error: noFolder };
    }
    const res = await (gatewayMode() ? doLoadGateway() : doLoadFiles());
    if (res.error || res.stale) return res;
    const { id, version } = state.connector;
    if (state.continuing && state.job && state.job.connector?.id !== id) {
      const error = { code: 'connector-mismatch', message: `The saved job belongs to connector ${state.job.connector?.id}, not ${id}` };
      failStep('load', error);
      return { error };
    }
    const warnings = loadWarnings();
    const suffix = warnings.length ? `, ${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : '';
    return {
      summary: `${[id, version].filter(Boolean).join(' ')} from ${res.location}/${suffix}`,
      details: warnings,
    };
  },
  config: () => doConfig(),
  languages: () => doLanguages(),
  submit: ({ isActive }) => doSubmit(isActive),
  async status({ isActive }) {
    if (!state.job) return { error: { code: 'setup-required', message: 'There is no job to check: press Run to start one' } };
    const res = await doStatus(isActive);
    if (!res) return { stale: true };
    if (res.error) {
      const { job } = state;
      return {
        error: resumeStatusError({
          error: res.error,
          entry: jobStore.get(jobConnectorId(job)),
          sameSession: sessionKeys.has(job.submissionKey),
        }),
      };
    }
    return { items: res.items, progress: res.progress, targets: state.job.targets };
  },
  async fetch({ lang, isActive }) {
    const res = await doFetch(lang, isActive);
    return res ?? { stale: true };
  },
  write: (args) => doWrite(args),
};

function onRunState(snap) {
  state.run = snap;
  state.running = snap.phase === 'running';
  if (snap.phase === 'failed') {
    const label = snap.stages.find((s) => s.id === snap.failedAt)?.label ?? snap.failedAt;
    state.banner = {
      step: label,
      severity: 'error',
      retry: true,
      problems: problemLines(snap.problems),
      ...describeError(snap.error ?? {}),
    };
  } else if (state.banner?.retry) {
    state.banner = null;
  }
  renderBanner();
  renderRun();
  renderSite();
  if (credentialsActive()) renderCredentials(true);
  ['org', 'site', 'gateway', 'gateway-preset'].forEach((id) => { $(id).disabled = state.running; });
}

function resetConnector() {
  loadGeneration.next();
  state.connector = null;
  state.pickedFiles = [];
  state.folderDirty = true;
  runPanel.setMode(gatewayMode());
  runPanel.setConnectors([], '');
  runPanel.setFolderNote('');
  renderSummary();
  renderLoadWarnings();
  renderRun();
}

async function onGateway(pick) {
  if (state.running || !gatewayMode() || isPlaceholder(readGatewayUrl())) return;
  state.pickedFiles = [];
  state.folderDirty = true;
  runPanel.setFolderNote('Loading…');
  const res = await doLoadGateway(pick);
  if (res.stale || !gatewayMode()) return;
  if (res.error) {
    state.connector = null;
    renderSummary();
    runPanel.setFolderNote(res.error.message, true);
  } else {
    runPanel.setFolderNote(`Loaded ${state.connector.id} from ${res.location}/; every Run loads it again`);
    if (['load', 'Load'].includes(state.banner?.step)) {
      state.banner = null;
      renderBanner();
    }
  }
  renderRun();
}

async function onFolder(files) {
  state.pickedFiles = files;
  state.folderDirty = true;
  runPanel.setFolderNote('Loading…');
  const res = await doLoadFiles();
  if (res.stale || state.pickedFiles !== files) return;
  if (res.error) {
    state.connector = null;
    renderSummary();
    runPanel.setFolderNote(res.error.message, true);
  } else {
    runPanel.setFolderNote(`Loaded connector.js from ${res.location}/`);
    if (['load', 'Load'].includes(state.banner?.step)) {
      state.banner = null;
      renderBanner();
    }
  }
  renderRun();
}

function adoptSaved(id) {
  const entry = jobStore.get(id);
  if (!entry) return false;
  if (state.job?.submissionKey === entry.job.submissionKey) return true;
  const changed = entry.org !== $('org').value.trim() || entry.site !== $('site').value.trim();
  const values = {
    org: entry.org, site: entry.site, sourceLang: entry.sourceLang, targets: entry.targets.join(','),
  };
  Object.entries(values).forEach(([name, value]) => {
    if (value !== undefined) $(name).value = value;
  });
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings()));
  setJob(entry.job);
  if (changed) doSetup();
  return true;
}

function startRun(fresh) {
  if (state.credentialBusy) return null;
  const id = loadedId();
  if (fresh && !confirmReplace(id)) return null;
  if (!fresh && !adoptSaved(id)) return null;
  state.continuing = !fresh;
  submitGeneration.next();
  if (fresh) {
    if (id) jobStore.remove(id);
    setJob(null);
  }
  return fresh ? runner.run() : runner.continueJob();
}

function stopRun() {
  submitGeneration.next();
  runner.stop();
}

function showNoContext() {
  const box = el('section', { className: 'tt-card' }, el('h2', { textContent: 'Open this app from da.live' }));
  box.append(
    el('p', { textContent: 'The DA context did not load, so the app cannot talk to DA. Open it from da.live:' }),
    el('a', { href: APP_URL, textContent: APP_URL }),
  );
  $('app').append(box);
}

function onWindowProblem(message, extra) {
  const id = log('app-error', { message, ...extra });
  report('app', { code: 'app-error', message }, { logId: id });
}

function start() {
  logPanel = createLogPanel({
    getInfo: () => ({
      connectorId: state.connector?.id,
      connectorVersion: state.connector?.version,
      org: orgSite().split('/')[0],
      site: orgSite().split('/')[1],
      userAgent: navigator.userAgent,
    }),
    getSecrets: () => [
      token,
      ...Object.values(readHeaders()).map(String),
      ...enteredSecrets,
    ],
  });
  $('log-root').append(logPanel.element);
  window.addEventListener('error', (e) => onWindowProblem(e.message, { source: e.filename, line: e.lineno }));
  window.addEventListener('unhandledrejection', (e) => onWindowProblem(String(e.reason?.message ?? e.reason)));
  const coreLog = {
    info: (m, d) => log('core-info', { message: m, data: d }),
    warn: (m, d) => log('core-warn', { message: m, data: d }),
    error: (m, d) => log('core-error', { message: m, data: d }),
  };
  daFetch = (url, init = {}) => window.fetch(url, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${token}` },
  });
  const stub = createStubVendor({ DOMParser: window.DOMParser });
  stubVendor = stub;
  const gateway = createGateway({
    fetch: (url, init) => window.fetch(url, init),
    getExtraHeaders: readHeaders,
    getGatewayUrl: readGatewayUrl,
    getToken: () => token,
    stub,
    isStubEnabled: stubActive,
    log,
  });
  local = createLocalConnectorSource();
  core = createLocalizationCore({
    fetch: daFetch,
    publicFetch: (url, init) => local.fetch(url, (u) => window.fetch(u, init)),
    importText: createBlobImporter({
      createObjectURL: (b) => URL.createObjectURL(b),
      revokeObjectURL: (u) => URL.revokeObjectURL(u),
      importer: (u) => import(u),
    }),
    gateway,
    DOMParser: window.DOMParser,
    merge: createMerge(),
    log: coreLog,
  });
  runner = createRunner({
    steps: runSteps,
    wait: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
    onChange: onRunState,
  });
  runPanel = createRunPanel({
    onFolder,
    onGateway: () => onGateway(),
    onGatewayConnector: (id) => onGateway(id),
    onRun: () => startRun(true),
    onContinue: () => startRun(false),
    onStop: stopRun,
    onDiscard: (id) => {
      submitGeneration.next();
      discardJob(id);
    },
  });
  state.run = runner.state;
  build();
  runPanel.setMode(gatewayMode());
  renderRun();
  doSetup();
  if (gatewayMode()) onGateway();
}

const sdk = await Promise.race([
  DA_SDK,
  new Promise((resolve) => { setTimeout(() => resolve(null), SDK_TIMEOUT_MS); }),
]);
if (sdk?.token) {
  token = sdk.token;
  start();
} else {
  showNoContext();
}
