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
import createTranslationCore from '../../translation-core/index.js';
import { createMerge } from '../../deps/translation-tester/merge.js';
import createGateway from './gateway.js';
import { createStubVendor } from './stub-vendor.js';
import samples from './samples.js';
import {
  checkSetup, readOrgConfig, applySetup, setupPlan, effectiveDntConfig, copySources,
} from './da.js';
import createLogPanel from './log-panel.js';
import createRunPanel from './run-panel.js';
import createRunner from './runner.js';
import {
  limitMs, checkLanguages, languageStatus, shortKey,
} from './run-summary.js';
import createJobStore, { savedLang, savedWrite } from './jobs-store.js';
import { continueState, describeSavedJobs, resumeStatusError } from './saved-jobs.js';
import { describeError } from './hints.js';
import {
  STEPS, STATUS_LABELS, enablement, nextStep, setupModel, setupPlanLines,
  manifestWarnings, summarizeManifest,
  buildJobTable, collectWarnings, stubSuppresses, stubDefault, headersPrefill, optionsPrefill,
  optionDescriptions, prefillText, nextPrefill, headerHelpText,
} from './flow.js';
import {
  defaultTargetPath, parseJson, parseList, isSettled, peekConnectorId,
  isCurrentJob, createGeneration, createLocalConnectorSource, findConnectorFiles, LOCAL_BASE,
} from './util.js';

const SETTINGS_KEY = 'translation-tester:settings:v2';
const HEADERS_KEY = 'translation-tester:egress-headers';
const FIELDS = ['org', 'site', 'options', 'sourceLang', 'targets', 'title', 'limitMin'];
const POLL_MS = 10000;
const SDK_TIMEOUT_MS = 5000;
const APP_URL = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/translation-tester/translation-tester?ref=translation-tester-app';

const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
const defaults = {
  org: 'shsteimer',
  site: 'da-playground',
  options: '',
  sourceLang: 'en',
  targets: 'de,fr',
  title: 'Translation test',
  limitMin: '10',
};
const state = {
  connector: null,
  dntConfig: {},
  setup: null,
  job: null,
  pickedId: null,
  fetched: {},
  written: {},
  statusItems: [],
  steps: {},
  fetchProblems: {},
  writeProblems: {},
  filesChosen: false,
  pickedFiles: [],
  folderDirty: true,
  continuing: false,
  running: false,
  run: null,
  banner: null,
  timer: null,
};
const jobStore = createJobStore({ storage: localStorage });
const sessionKeys = new Set();
const sampleFiles = Object.keys(samples);
const stepViews = {};
let runPanel;
let runner;
let token = '';
let logPanel;
let daFetch;
let core;
let local;
let stubVendor;
let stubTouched = false;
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
      type: 'button', textContent: 'Retry from here', onclick: () => runner.retry(),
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
  return state.connector && !state.folderDirty ? state.connector.id : state.pickedId;
}

function renderRun() {
  if (!runPanel || !state.run) return;
  const [org, site] = orgSite().split('/');
  const jobs = jobStore.list();
  const cont = continueState({ jobs, connectorId: loadedId(), phase: state.run.phase });
  runPanel.render(state.run, {
    showContinue: cont.visible,
    canContinue: cont.enabled,
    hasJob: Boolean(state.job),
    savedJobs: describeSavedJobs({ jobs, connectorId: loadedId() }),
    org,
    site,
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

function reportWarnings(step, warnings, logId) {
  if (!warnings.length) return;
  const [first] = warnings;
  const more = warnings.length > 1 ? ` (+${warnings.length - 1} more)` : '';
  report(step, {
    code: first.error.code,
    message: `${first.id}${first.lang ? ` (${first.lang})` : ''}: ${first.error.message ?? ''}${more}`,
  }, { logId, severity: 'warning' });
}

function currentCounts() {
  return Object.values(state.fetched).flat().filter((it) => it.content !== undefined).length;
}

function refreshSteps() {
  const enabled = enablement({
    filesChosen: state.filesChosen,
    connector: state.connector,
    job: state.job,
    fetchedCount: currentCounts(),
    setupStatus: state.steps.setup?.status,
    setupMissingSources: state.setup?.model.missingSources ?? 0,
  });
  const statuses = Object.fromEntries(STEPS.map((s) => [s.id, state.steps[s.id]?.status ?? 'idle']));
  const next = nextStep(statuses);
  STEPS.forEach(({ id }) => {
    const view = stepViews[id];
    const st = state.steps[id] ?? { status: 'idle' };
    view.badge.textContent = STATUS_LABELS[st.status];
    view.badge.className = `tt-badge tt-badge-${st.status}`;
    view.section.classList.toggle('tt-next', id === next);
    view.section.querySelectorAll('button[data-step]').forEach((b) => {
      b.disabled = state.running || !enabled[id].enabled || st.status === 'running';
    });
    view.reason.textContent = enabled[id].enabled ? '' : enabled[id].reason;
    view.error.hidden = !st.error;
    view.error.textContent = '';
    if (st.error) {
      const d = describeError(st.error);
      view.error.append(el('strong', { textContent: d.code }), el('span', { textContent: ` ${d.message}` }));
      if (d.hint) view.error.append(el('span', { className: 'tt-hint', textContent: d.hint }));
    }
    view.warning.hidden = !st.warnings?.length;
    view.warning.textContent = '';
    (st.warnings ?? []).forEach((w) => view.warning.append(el('div', { textContent: w })));
    view.next.hidden = id !== next;
  });
}

function stepError(step) {
  return { error: state.steps[step]?.error ?? { code: 'app-error', message: `${step} failed` } };
}

function setStep(id, status, extra = {}) {
  state.steps[id] = { status, ...extra };
  refreshSteps();
}

function showResult(id, value) {
  const pre = stepViews[id].result;
  pre.hidden = value === undefined || value === '';
  pre.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function failStep(step, error, logId) {
  const id = logId ?? log('app-error', { message: `${step}: ${error.code} ${error.message}` });
  setStep(step, 'error', { error });
  report(step, error, { logId: id });
}

async function runCall(step, method, fn, summary) {
  setStep(step, 'running');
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
      title: s.title,
    };
  } catch (e) {
    failStep(step, { code: 'invalid-input', message: `Connector options are not valid JSON: ${e.message}` });
    return null;
  }
}

function stubSuppressed() {
  return stubSuppresses({
    stubOn: $('stub').checked,
    manifest: state.connector?.manifest,
    matches: (url) => stubVendor.matches(url),
  });
}

function renderOptionHelp() {
  const box = $('options-help');
  box.textContent = '';
  const list = state.connector ? optionDescriptions(state.connector.manifest) : [];
  box.hidden = !list.length;
  list.forEach(({ name, description }) => box.append(el('div', { textContent: `${name}: ${description}` })));
}

function renderSummary() {
  const box = $('load-summary');
  box.textContent = '';
  box.hidden = !state.connector;
  const authBox = $('auth-help');
  authBox.hidden = !state.connector;
  if (!state.connector) return;
  const sum = summarizeManifest(state.connector.manifest);
  const rows = [
    ['id', sum.id],
    ['version', sum.version],
    ['sdkContractVersion', sum.sdkContractVersion],
    ['egressHosts', sum.egressHosts.join(', ') || '(none)'],
    ['auth profile', sum.authProfile ?? '(none)'],
    ['capabilities', JSON.stringify(sum.capabilities)],
    ['required options', sum.requiredOptions.join(', ') || '(none)'],
  ];
  const dl = el('dl');
  rows.forEach(([k, v]) => dl.append(el('dt', { textContent: k }), el('dd', { textContent: String(v) })));
  box.append(dl);
  authBox.textContent = headerHelpText(state.connector.manifest, stubSuppressed());
  renderOptionHelp();
}

function refreshLoadWarnings() {
  if (!state.connector || state.steps.load?.status === 'running' || state.steps.load?.error) return;
  let options;
  try {
    options = parseJson($('options').value, {});
  } catch {
    options = {};
  }
  const warnings = manifestWarnings({
    manifest: state.connector.manifest,
    options,
    headers: readHeaders(),
    stubSuppressed: stubSuppressed(),
  });
  setStep('load', warnings.length ? 'warning' : 'ok', { warnings });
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

async function loadFrom(url) {
  const { result } = await runCall('load', 'loadConnector', () => core.loadConnector(url), { source: 'files' });
  if (result.error) {
    state.connector = null;
    renderSummary();
    return { error: result.error };
  }
  state.connector = result.connector;
  if (!stubTouched) $('stub').checked = stubDefault(result.connector.manifest);
  applyPrefill();
  renderSummary();
  state.steps.load = { status: 'ok' };
  refreshLoadWarnings();
  return { connector: result.connector };
}

async function doLoadFiles() {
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
  local.set({ manifestText: texts[0], moduleText: texts[1] });
  const res = await loadFrom(LOCAL_BASE);
  if (res.error) return res;
  state.folderDirty = false;
  return { ...res, location: found.location };
}

async function doLanguages() {
  const i = inputs('languages');
  if (!i) return stepError('languages');
  const { org, site, options } = i;
  const { result } = await runCall('languages', 'languages', () => core.languages({
    connector: state.connector, options, org, site,
  }), { org, site, options });
  if (result.error) return result;
  showResult('languages', result);
  const check = checkLanguages({
    pairs: result.pairs, sourceLang: i.sourceLang, targets: i.targets,
  });
  if (check.error) {
    failStep('languages', check.error);
    return check;
  }
  setStep('languages', 'ok');
  return check;
}

function setupInputs() {
  const s = settings();
  return { org: s.org.trim(), site: s.site.trim() };
}

function renderSetup() {
  const rows = $('setup-rows');
  const plan = $('setup-plan');
  const run = $('setup-run');
  rows.textContent = '';
  plan.textContent = '';
  const { setup } = state;
  run.disabled = state.running || !setup?.plan.length;
  if (!setup) return;
  setup.model.rows.forEach((r) => rows.append(el(
    'li',
    { className: `tt-setup-${r.level}` },
    r.url ? el('a', {
      href: r.url, target: '_blank', rel: 'noopener', textContent: r.label,
    }) : el('span', { textContent: r.label }),
    el('span', { textContent: ` ${r.text}` }),
  )));
  const lines = setupPlanLines({ ...setupInputs(), plan: setup.plan });
  plan.append(el('strong', { textContent: lines.length ? 'Set up will write, never overwriting:' : 'Set up has nothing to write.' }));
  lines.forEach((line) => plan.append(el('div', { textContent: line })));
}

function resetSetup() {
  state.setup = null;
  state.dntConfig = {};
  state.steps.setup = { status: 'idle' };
  if (stepViews.setup) renderSetup();
  refreshSteps();
}

async function doSetup() {
  const i = setupInputs();
  setStep('setup', 'running');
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
    const error = { code: 'app-error', message: e.message };
    failStep('setup', error);
    return { error };
  }
  if (check.error) {
    state.setup = null;
    state.dntConfig = {};
    renderSetup();
    failStep('setup', check.error);
    return { error: check.error };
  }
  const model = setupModel({ org: i.org, site: i.site, check });
  state.dntConfig = effectiveDntConfig(check);
  state.setup = { check, model, plan: setupPlan({ check, samples }) };
  log('result:setup', { status: model.status, rows: model.rows.map((r) => `${r.level} ${r.label}: ${r.text}`) });
  renderSetup();
  if (model.error) {
    failStep('setup', model.error);
    return { error: model.error };
  }
  setStep('setup', model.status, { warnings: model.warnings });
  return { model };
}

async function doSetupApply() {
  if (!state.setup?.plan.length) return { created: [] };
  const i = setupInputs();
  setStep('setup', 'running');
  let res;
  try {
    res = await applySetup({
      source: core.source, org: i.org, site: i.site, plan: state.setup.plan, log,
    });
  } catch (e) {
    res = { error: { code: 'app-error', message: e.message } };
  }
  log('result:setup-apply', res);
  if (res.error) {
    failStep('setup', res.error);
    return res;
  }
  const after = await doSetup();
  return after.error ? after : { created: res.created };
}

function renderJob() {
  const box = $('job-panel');
  box.textContent = '';
  if (!state.job) {
    box.append(el('p', { className: 'tt-help', textContent: 'No job yet. Submit creates one.' }));
    return;
  }
  const rows = buildJobTable({
    job: state.job, statusItems: state.statusItems, fetched: state.fetched, written: state.written,
  });
  const table = el('table', { className: 'tt-table' });
  const head = el('tr');
  ['File', 'Language', 'Status', 'Fetched', 'Written', 'Open in DA'].forEach((h) => head.append(el('th', { textContent: h })));
  table.append(el('thead', {}, head));
  const body = el('tbody');
  const cell = (text, cls) => el('td', { textContent: text, className: cls ? `tt-cell-${cls}` : '' });
  rows.forEach((r) => {
    const links = el('td');
    links.append(el('a', {
      textContent: 'source copy', href: r.sourceUrl, target: '_blank', rel: 'noopener',
    }));
    if (r.targetUrl) {
      links.append(' ', el('a', {
        textContent: 'target', href: r.targetUrl, target: '_blank', rel: 'noopener',
      }));
    }
    const fetchedCell = cell(r.fetched, r.fetched);
    const writtenCell = cell(r.written, r.written);
    fetchedCell.title = r.fetchError ? describeError(r.fetchError).message : '';
    writtenCell.title = r.writeError ? describeError(r.writeError).message : '';
    body.append(el('tr', {}, cell(r.file.split('/').slice(-2).join('/')), cell(r.lang), cell(r.status, r.statusError ? 'error' : ''), fetchedCell, writtenCell, links));
  });
  table.append(body);
  box.append(
    el('p', { className: 'tt-help', textContent: `Job ${state.job.submissionKey} for connector ${state.job.connector?.id} (${state.job.org}/${state.job.site}).` }),
    el('div', { className: 'tt-table-wrap' }, table),
  );
}

function resetJobViews() {
  state.fetched = {};
  state.written = {};
  state.statusItems = [];
  state.fetchProblems = {};
  state.writeProblems = {};
  clearTimeout(state.timer);
  state.timer = null;
  $('autopoll').checked = false;
  $('fetch-items').textContent = '';
  $('write-items').textContent = '';
  ['status', 'fetch', 'write'].forEach((s) => {
    state.steps[s] = { status: 'idle' };
    showResult(s, '');
  });
}

function setJob(job) {
  const changed = state.job?.submissionKey !== job?.submissionKey;
  state.job = job;
  if (changed) resetJobViews();
  // eslint-disable-next-line no-use-before-define
  renderFetchButtons();
  renderJob();
  refreshSteps();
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
  if (!i) return stepError('submit');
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
  const { result: res } = await runCall('submit', 'submit', () => core.submit({
    connector: state.connector,
    options: i.options,
    org,
    site,
    paths: prepared.paths,
    sourceLang: i.sourceLang,
    sourceRoot: prepared.sourceRoot,
    targets: i.targets,
    title: i.title,
    dntConfig: state.dntConfig,
  }), { ...i, dntConfig: Object.keys(state.dntConfig) });
  if (res.error) return res;
  if (!submitGeneration.isCurrent(generation) || !isActive()) {
    log('stale-response', { call: 'submit', submissionKey: res.job?.submissionKey });
    return { stale: true };
  }
  sessionKeys.add(res.job.submissionKey);
  saveJob(res.job, {
    org, site, sourceLang: i.sourceLang, targets: i.targets, title: i.title, stub: stubSuppressed(),
  });
  showResult('submit', `Submitted ${res.job.items.length} file(s) for ${res.job.targets.join(', ')}. Source copies are in ${prepared.sourceRoot}.`);
  setStep('submit', 'ok');
  return {
    summary: `${res.job.items.length} file${res.job.items.length === 1 ? '' : 's'}, job ${shortKey(res.job.submissionKey)}`,
    details: [`job ${res.job.submissionKey}`, `source copies in ${prepared.sourceRoot}`],
  };
}

function applyStatusProblems(res, logId) {
  const warnings = collectWarnings({ statusItems: res.items });
  if (warnings.length) {
    setStep('status', 'warning', { warnings: problemLines(warnings) });
    reportWarnings('status', warnings, logId);
  } else {
    setStep('status', 'ok');
  }
}

let polling = false;
async function doStatus(isActive = () => true) {
  if (!state.job) return null;
  const i = inputs('status');
  if (!i) return stepError('status');
  const { job } = state;
  const { result: res, logId } = await runCall('status', 'status', () => core.status({
    connector: state.connector, options: i.options, job,
  }), { jobId: job.submissionKey });
  if (!isCurrentJob(state.job, job) || !isActive()) {
    log('stale-response', { call: 'status', submissionKey: job.submissionKey });
    return null;
  }
  if (res.error) return res;
  state.statusItems = res.items;
  saveJob(res.job);
  jobStore.setStatuses(jobConnectorId(res.job), res.job.submissionKey, Object.fromEntries(
    res.job.targets.map((lang) => [lang, languageStatus(res.items, lang)]),
  ));
  renderRun();
  showResult('status', {
    progress: res.progress,
    items: res.items.map((it) => ({ id: it.id, lang: it.lang, status: it.status })),
  });
  applyStatusProblems(res, logId);
  return res;
}

async function poll() {
  if (polling) return;
  polling = true;
  const res = await doStatus();
  polling = false;
  if (!$('autopoll').checked) return;
  if (!res || res.error || isSettled(res.items)) {
    $('autopoll').checked = false;
    return;
  }
  state.timer = setTimeout(poll, POLL_MS);
}

function onAutoPoll() {
  clearTimeout(state.timer);
  if ($('autopoll').checked) poll();
}

function aggregate(step, problems, okCount) {
  const entries = Object.values(problems);
  const error = entries.map((p) => p.error).find(Boolean);
  const warnings = entries.flatMap((p) => p.warnings ?? []);
  if (error) setStep(step, 'error', { error, warnings });
  else if (warnings.length) setStep(step, 'warning', { warnings });
  else if (okCount) setStep(step, 'ok');
  else setStep(step, 'idle');
}

function renderWrites() {
  const box = $('write-items');
  box.textContent = '';
  Object.values(state.fetched).flat().filter((it) => it.content !== undefined).forEach((it) => {
    const key = `${it.lang}:${it.id}`;
    const path = el('input', { type: 'text', value: defaultTargetPath(it.path, it.lang) });
    const out = el('span', { className: 'tt-write-out' });
    const write = async () => {
      if (!isCurrentJob(state.job, it.job)) {
        const error = { code: 'stale-item', message: 'item belongs to a different job' };
        log('stale-response', { call: 'write', id: it.id });
        return { error };
      }
      const i = inputs('write');
      if (!i) return { error: { code: 'invalid-input', message: 'invalid settings' } };
      const { org, site } = i;
      const target = path.value.trim();
      const { result: res } = await runCall('write', 'write', () => core.write({
        org, site, path: target, content: it.content, fileType: it.fileType,
      }), {
        org, site, path: target, fileType: it.fileType,
      });
      state.written[key] = { ...res, path: target };
      jobStore.recordWrite(jobConnectorId(state.job), it.job.submissionKey, {
        lang: it.lang, itemId: it.id, path: target, result: res,
      });
      if (res.error) {
        state.writeProblems[key] = { error: res.error };
        out.textContent = `error ${res.error.code}`;
      } else {
        delete state.writeProblems[key];
        out.textContent = res.written === false ? 'unchanged' : 'written';
      }
      aggregate('write', state.writeProblems, Object.values(state.written).some((w) => !w.error));
      renderJob();
      return res;
    };
    const button = el('button', { type: 'button', textContent: 'Write', onclick: write });
    button.dataset.step = 'write';
    const row = el('div', { className: 'tt-item' }, el('span', { textContent: `${it.lang} ${it.id}` }), path, button, out);
    row.write = write;
    row.dataset.key = key;
    box.append(row);
  });
  refreshSteps();
}

async function doFetch(lang, isActive = () => true) {
  if (!state.job) return null;
  const i = inputs('fetch');
  if (!i) return stepError('fetch');
  const { job } = state;
  const { result: res, logId } = await runCall('fetch', 'fetch', () => core.fetch({
    connector: state.connector, options: i.options, job, lang,
  }), { lang });
  if (!isCurrentJob(state.job, job) || !isActive()) {
    log('stale-response', { call: 'fetch', lang, submissionKey: job.submissionKey });
    return null;
  }
  if (res.error) {
    state.fetchProblems[lang] = { error: res.error };
    aggregate('fetch', state.fetchProblems, 0);
    return res;
  }
  saveJob(res.job);
  const { submissionKey } = job;
  jobStore.markFetched(jobConnectorId(res.job), submissionKey, lang);
  state.fetched[lang] = res.items.map((it) => ({ ...it, job: { submissionKey } }));
  const warnings = collectWarnings({ fetched: { [lang]: state.fetched[lang] } });
  state.fetchProblems[lang] = { warnings: problemLines(warnings) };
  showResult('fetch', `Fetched ${res.items.length} item(s) for ${lang}.`);
  aggregate('fetch', state.fetchProblems, 1);
  reportWarnings('fetch', warnings, logId);
  const box = $('fetch-items');
  box.querySelectorAll(`[data-lang="${lang}"]`).forEach((n) => n.remove());
  res.items.forEach((it) => {
    const body = it.error ? `ERROR ${JSON.stringify(it.error)}` : it.content;
    const wrap = el('details', { className: 'tt-item' }, el('summary', { textContent: `${lang} ${it.id} (${it.fileType})${it.error ? ' - error' : ''}` }), el('pre', { textContent: body }));
    wrap.dataset.lang = lang;
    box.append(wrap);
  });
  renderWrites();
  renderJob();
  return res;
}

function renderFetchButtons() {
  const box = $('fetch-buttons');
  box.textContent = '';
  const langs = state.job?.targets ?? parseList($('targets').value);
  langs.forEach((lang) => {
    const b = el('button', { type: 'button', textContent: `Fetch ${lang}`, onclick: () => doFetch(lang) });
    b.dataset.step = 'fetch';
    box.append(b);
  });
}

async function doWriteAll() {
  const rows = [...$('write-items').children];
  // eslint-disable-next-line no-restricted-syntax
  for (const row of rows) {
    // eslint-disable-next-line no-await-in-loop
    await row.write();
  }
}

function field(id, label, help, multiline) {
  const input = el(multiline ? 'textarea' : 'input', { id, rows: 4 });
  if (!multiline) input.type = 'text';
  input.value = saved[id] ?? defaults[id];
  input.addEventListener('input', () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings()));
    if (id === 'org' || id === 'site') $('intro-target').textContent = orgSite();
    if (id === 'options') refreshLoadWarnings();
    if (id === 'targets') renderFetchButtons();
    if (['org', 'site'].includes(id)) resetSetup();
  });
  const extra = id === 'options' ? [el('small', { id: 'options-help', hidden: true })] : [];
  return el('label', { className: 'tt-field' }, el('span', { textContent: label }), input, el('small', { textContent: help }), ...extra);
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
      refreshLoadWarnings();
    } catch (e) {
      error.hidden = false;
      error.textContent = `Not valid JSON: ${e.message}`;
      input.classList.add('tt-invalid');
    }
  });
  return el(
    'label',
    { className: 'tt-field' },
    el('span', { textContent: 'Extra egress headers (JSON)' }),
    input,
    el('small', { id: 'auth-help', hidden: true }),
    el('small', { textContent: 'Requests go straight from your browser, so the vendor API must allow CORS. Kept for this tab only; never logged.' }),
    error,
  );
}

function stepSection(id, title, help, controls, ...extra) {
  const badge = el('span', { className: 'tt-badge' });
  const next = el('span', { className: 'tt-next-flag', textContent: 'next', hidden: true });
  const view = {
    badge,
    next,
    reason: el('p', { className: 'tt-reason' }),
    error: el('div', { className: 'tt-step-error', hidden: true }),
    warning: el('div', { className: 'tt-step-warning', hidden: true }),
    result: el('pre', { className: 'tt-result', hidden: true }),
  };
  const index = STEPS.findIndex((s) => s.id === id) + 1;
  view.section = el(
    'section',
    { className: 'tt-step', id: `step-${id}` },
    el('h2', {}, `${index}. ${title}`, badge, next),
    el('p', { className: 'tt-help', textContent: help }),
    ...extra,
    el('div', { className: 'tt-controls' }, ...controls),
    view.reason,
    view.error,
    view.warning,
    view.result,
  );
  stepViews[id] = view;
  return view.section;
}

function settingsSection(stubBox) {
  const stub = el('label', { className: 'tt-check' }, stubBox, ' Stub vendor');
  return el(
    'section',
    { className: 'tt-settings' },
    el('h2', { textContent: 'Settings' }),
    el(
      'div',
      { className: 'tt-settings-grid' },
      field('sourceLang', 'Source language', 'Language of the source copies.'),
      field('targets', 'Target languages (comma)', 'Languages to translate into, for example de,fr.'),
      field('limitMin', 'Time limit (minutes)', 'Run pauses with a Continue button after polling this long.'),
      field('options', 'Connector options JSON', 'Passed to every connector call. Required options are listed under Load.', true),
      headersField(),
    ),
    stub,
    el('small', { className: 'tt-help', textContent: 'Only for the sample connector: answers api.sample.example.com in the browser. The stub keeps jobs in memory, so a stub job cannot be resumed after a reload.' }),
  );
}

function singleSteps(btn) {
  const setupRun = el('button', {
    id: 'setup-run', type: 'button', textContent: 'Set up', disabled: true, onclick: () => doSetupApply(),
  });
  const setup = stepSection(
    'setup',
    'Setup',
    'Creates the sample pages (page.html, data.json) and an optional DNT config in {org}/{site}. Never overwrites. Changing org or site resets this step.',
    [btn('setup', 'Check', doSetup), setupRun],
    el(
      'div',
      { className: 'tt-setup-fields' },
      field('org', 'Org', 'DA org for all test pages.'),
      field('site', 'Site', 'DA site for all test pages.'),
      field('title', 'Title', 'Job title sent to the vendor.'),
    ),
    el('ul', { id: 'setup-rows', className: 'tt-setup' }),
    el('div', { id: 'setup-plan', className: 'tt-help' }),
  );
  const sections = [
    stepSection(
      'load',
      'Load',
      'Loads the connector from the folder chosen at the top. Rebuilt? Choose the folder again and Load, no page reload needed.',
      [btn('load', 'Load', doLoadFiles)],
      el('div', { id: 'load-summary', className: 'tt-summary', hidden: true }),
    ),
    stepSection('languages', 'Languages', 'Asks the connector which language pairs the vendor supports.', [btn('languages', 'Languages', () => doLanguages())]),
    stepSection(
      'submit',
      'Submit',
      'Copies the source files from /drafts/translation-tester/source/ to /drafts/translation-tester/<connector-id>/<source>/ and sends them to the connector.',
      [btn('submit', 'Submit', () => confirmReplace(state.connector?.id) && doSubmit()), el('button', {
        type: 'button',
        textContent: 'Clear job',
        onclick: () => {
          submitGeneration.next();
          if (state.job) discardJob(jobConnectorId(state.job));
        },
      })],
    ),
    stepSection('status', 'Status', 'Asks the connector how the job is going. Auto-poll repeats every 10 s until all items are settled.', [
      btn('status', 'Status', () => doStatus()),
      el('label', { className: 'tt-check' }, el('input', { id: 'autopoll', type: 'checkbox', onchange: onAutoPoll }), ' auto-poll every 10 s'),
    ]),
    stepSection('fetch', 'Fetch', 'Downloads the translated content for one language at a time.', [el('span', { id: 'fetch-buttons', className: 'tt-controls' })], el('div', { id: 'fetch-items' })),
    stepSection('write', 'Write', 'Saves fetched pages to /drafts/translation-tester/<connector-id>/<lang>/ in DA. HTML is merged into an existing page, JSON overwrites.', [
      btn('write', 'Write all', doWriteAll),
    ], el('div', { id: 'write-items' })),
  ];
  return [setup, el('details', { className: 'tt-details tt-single' }, el('summary', { textContent: 'Run single steps' }), ...sections)];
}

function build() {
  const btn = (step, text, fn) => {
    const b = el('button', { type: 'button', textContent: text, onclick: fn });
    b.dataset.step = step;
    return b;
  };
  const stubBox = el('input', { id: 'stub', type: 'checkbox' });
  stubBox.addEventListener('change', () => {
    stubTouched = true;
    renderSummary();
    refreshLoadWarnings();
  });
  $('run-root').append(runPanel.element);
  $('app').append(
    settingsSection(stubBox),
    ...singleSteps(btn),
    el('section', { className: 'tt-job' }, el('h2', { textContent: 'Current job' }), el('div', { id: 'job-panel' })),
  );
  renderFetchButtons();
  renderJob();
  refreshSteps();
}

const noFolder = { code: 'no-folder', message: 'Choose your connector folder' };

const runSteps = {
  isLoaded: () => Boolean(state.connector) && !state.folderDirty,
  savedLang: (lang) => savedLang(jobStore.get(jobConnectorId(state.job)), lang),
  savedWrite: ({ id, lang }) => savedWrite(jobStore.get(jobConnectorId(state.job)), lang, id),
  async setup() {
    const checked = await doSetup();
    if (checked.error) return checked;
    const applied = await doSetupApply();
    if (applied.error) return applied;
    const created = applied.created ?? [];
    return {
      summary: created.length ? `created ${created.length} file${created.length === 1 ? '' : 's'}` : 'all sample files exist',
      details: [...created, ...state.setup.model.warnings],
    };
  },
  async load() {
    if (!state.pickedFiles.length) {
      failStep('load', noFolder);
      return { error: noFolder };
    }
    const res = await doLoadFiles();
    if (res.error) return res;
    const { id, version } = state.connector;
    if (state.continuing && state.job && state.job.connector?.id !== id) {
      const error = { code: 'connector-mismatch', message: `The saved job belongs to connector ${state.job.connector?.id}, not ${id}` };
      failStep('load', error);
      return { error };
    }
    const warnings = state.steps.load?.warnings ?? [];
    const suffix = warnings.length ? `, ${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : '';
    return {
      summary: `${[id, version].filter(Boolean).join(' ')} from ${res.location}/${suffix}`,
      details: warnings,
    };
  },
  languages: () => doLanguages(),
  submit: ({ isActive }) => doSubmit(isActive),
  async status({ isActive }) {
    if (!state.job) return { error: { code: 'setup-required', message: 'There is no job to check: press Run or choose New job' } };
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
  async write({ id, lang }) {
    const key = `${lang}:${id}`;
    const row = [...$('write-items').children].find((r) => r.dataset.key === key);
    if (!row) return { error: { code: 'app-error', message: `no fetched content for ${key}` } };
    const res = await row.write();
    return res.error ? res : { ...res, path: state.written[key]?.path };
  },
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
  refreshSteps();
  if (stepViews.setup) renderSetup();
}

function onFolder(files) {
  state.pickedFiles = files;
  state.folderDirty = true;
  state.pickedId = null;
  const found = findConnectorFiles(files);
  state.filesChosen = !found.error;
  if (!found.error) {
    peekConnectorId(found.manifestFile).then((id) => {
      if (state.pickedFiles !== files) return;
      state.pickedId = id;
      renderRun();
    });
  }
  renderRun();
  runPanel.setFolderNote(found.error ? found.error.message : `Found connector.js in ${found.location}/`, Boolean(found.error));
  refreshSteps();
}

function adoptSaved(id) {
  const entry = jobStore.get(id);
  if (!entry) return false;
  if (state.job?.submissionKey === entry.job.submissionKey) return true;
  const changed = entry.org !== $('org').value.trim() || entry.site !== $('site').value.trim();
  const values = {
    org: entry.org, site: entry.site, sourceLang: entry.sourceLang, targets: entry.targets.join(','), title: entry.title,
  };
  Object.entries(values).forEach(([name, value]) => {
    if (value !== undefined) $(name).value = value;
  });
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings()));
  $('intro-target').textContent = orgSite();
  setJob(entry.job);
  Object.entries(entry.progress.writes).forEach(([key, record]) => {
    state.written[key] = record;
  });
  renderFetchButtons();
  renderJob();
  if (changed) {
    resetSetup();
    doSetup();
  }
  return true;
}

function startRun(fresh) {
  const id = loadedId();
  if (fresh && !confirmReplace(id)) return null;
  if (!fresh && state.run.phase !== 'paused' && !adoptSaved(id)) return null;
  state.continuing = !fresh;
  $('autopoll').checked = false;
  clearTimeout(state.timer);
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

function newJob() {
  submitGeneration.next();
  if (state.job) discardJob(jobConnectorId(state.job));
}

function showNoContext() {
  const box = el('section', { className: 'tt-step tt-step-error' }, el('h2', { textContent: 'Open this app from da.live' }));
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
    getSecrets: () => [token, ...Object.values(readHeaders()).map(String)],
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
    stub,
    isStubEnabled: () => $('stub').checked,
    log,
  });
  local = createLocalConnectorSource();
  core = createTranslationCore({
    fetch: daFetch,
    publicFetch: (url) => local.fetch(url, (u) => window.fetch(u)),
    importModule: (url) => local.importModule(url, (u) => import(u), {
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
    now: () => Date.now(),
    onChange: onRunState,
    pollMs: POLL_MS,
    getLimitMs: () => limitMs($('limitMin').value),
  });
  runPanel = createRunPanel({
    onFolder,
    onRun: () => startRun(true),
    onContinue: () => startRun(false),
    onStop: stopRun,
    onNewJob: newJob,
    onDiscard: (id) => {
      submitGeneration.next();
      discardJob(id);
    },
  });
  state.run = runner.state;
  build();
  renderRun();
  doSetup();
  $('intro-target').textContent = orgSite();
}

$('intro-target').textContent = orgSite();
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
