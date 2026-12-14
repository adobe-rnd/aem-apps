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
import { ensureSamples, copySources } from './da.js';
import {
  defaultTargetPath, daEditUrl, parseJson, parseLines, parseList, isSettled, summarize,
  isCurrentJob,
  createGeneration, createLocalConnectorSource, LOCAL_BASE,
} from './util.js';

const { token } = await DA_SDK;
const SETTINGS_KEY = 'translation-tester:settings:v2';
const JOB_KEY = 'translation-tester:job';
const HEADERS_KEY = 'translation-tester:egress-headers';
const FIELDS = ['org', 'site', 'options', 'sourceLang', 'targets', 'files', 'title'];
const POLL_MS = 10000;

const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
const defaults = {
  org: 'shsteimer',
  site: 'da-playground',
  options: '{"project":"demo"}',
  sourceLang: 'en',
  targets: 'de,fr',
  files: 'page.html\ndata.json',
  title: 'Translation test',
};
const state = {
  connector: null, dntConfig: {}, job: JSON.parse(localStorage.getItem(JOB_KEY) ?? 'null'), fetched: {}, timer: null,
};

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  kids.forEach((k) => node.append(k));
  return node;
};
const show = (id, value) => {
  $(id).textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
};

function log(kind, data) {
  const line = `${new Date().toISOString()} ${kind} ${JSON.stringify(summarize(data))}\n`;
  $('log').append(line);
}
const coreLog = {
  info: (m, d) => log('core-info', { message: m, data: d }),
  warn: (m, d) => log('core-warn', { message: m, data: d }),
  error: (m, d) => log('core-error', { message: m, data: d }),
};

const daFetch = (url, init = {}) => window.fetch(url, {
  ...init,
  headers: { ...init.headers, Authorization: `Bearer ${token}` },
});

const stub = createStubVendor({ DOMParser: window.DOMParser });
const gateway = createGateway({
  fetch: (url, init) => window.fetch(url, init),
  getExtraHeaders: () => JSON.parse(sessionStorage.getItem(HEADERS_KEY) ?? '{}'),
  stub,
  isStubEnabled: () => $('stub').checked,
  log,
});

const local = createLocalConnectorSource();

const core = createTranslationCore({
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

function settings() {
  return Object.fromEntries(FIELDS.map((f) => [f, $(f).value]));
}

function inputs() {
  const s = settings();
  return {
    org: s.org.trim(),
    site: s.site.trim(),
    options: parseJson(s.options, {}),
    sourceLang: s.sourceLang.trim(),
    targets: parseList(s.targets),
    files: parseLines(s.files),
    title: s.title,
  };
}

async function run(method, resultId, fn, summary) {
  log(`call:${method}`, summary ?? {});
  show(resultId, 'running...');
  let result;
  try {
    result = await fn();
  } catch (e) {
    result = { error: { code: 'app-error', message: e.message } };
  }
  log(`result:${method}`, result);
  return result;
}

function renderFetchButtons() {
  const box = $('fetch-buttons');
  box.textContent = '';
  const langs = state.job?.targets ?? parseList($('targets').value);
  // eslint-disable-next-line no-use-before-define
  langs.forEach((lang) => box.append(el('button', { textContent: `Fetch ${lang}`, onclick: () => doFetch(lang) })));
}

function resetJobViews() {
  state.fetched = {};
  clearTimeout(state.timer);
  state.timer = null;
  $('autopoll').checked = false;
  $('fetch-items').textContent = '';
  $('write-items').textContent = '';
  renderFetchButtons();
}

function saveJob(job) {
  const changed = state.job?.submissionKey !== job?.submissionKey;
  state.job = job;
  if (job) localStorage.setItem(JOB_KEY, JSON.stringify(job));
  else localStorage.removeItem(JOB_KEY);
  show('job', job ?? 'no job');
  if (changed && $('autopoll')) resetJobViews();
}

function needConnector(resultId) {
  if (state.connector) return true;
  show(resultId, 'load the connector first');
  return false;
}

async function loadFrom(url, source) {
  const res = await run('loadConnector', 'load-result', () => core.loadConnector(url), { source });
  if (res.error) {
    show('load-result', res);
    return;
  }
  state.connector = res.connector;
  show('load-result', {
    source, id: res.connector.id, version: res.connector.version, manifest: res.connector.manifest,
  });
}

async function doLoadFiles() {
  const picked = [...$('connector-files').files];
  const read = (name) => picked.find((f) => f.name === name)?.text();
  const [manifestText, moduleText] = await Promise.all([read('connector.json'), read('connector.js')]);
  if (manifestText === undefined || moduleText === undefined) {
    show('load-result', { error: { code: 'missing-files', message: 'choose both connector.json and connector.js' } });
    return;
  }
  local.set({ manifestText, moduleText });
  await loadFrom(LOCAL_BASE, 'files');
}

async function doLanguages() {
  if (!needConnector('languages-result')) return;
  const { org, site, options } = inputs();
  const res = await run('languages', 'languages-result', () => core.languages({
    connector: state.connector, options, org, site,
  }), { org, site, options });
  show('languages-result', res);
}

async function doDnt() {
  const { org, site } = inputs();
  const urls = [`/source/${org}/${site}/.da/translate.json`, `/source/${org}/.da/translate.json`];
  const attempts = [];
  state.dntConfig = {};
  let found = null;
  // eslint-disable-next-line no-restricted-syntax
  for (const path of urls) {
    log('call:dnt-config', { path });
    try {
      // eslint-disable-next-line no-await-in-loop
      const resp = await daFetch(`https://admin.da.live${path}`);
      attempts.push({ path, status: resp.status });
      if (resp.ok) {
        // eslint-disable-next-line no-await-in-loop
        state.dntConfig = await resp.json();
        found = path;
        break;
      }
    } catch (e) {
      attempts.push({ path, error: e.message });
    }
  }
  log('result:dnt-config', { found, attempts });
  show('dnt-result', {
    found: found ?? 'none, using {} as dntConfig',
    attempts,
    config: state.dntConfig,
  });
}

const submitGeneration = createGeneration();

async function doSubmit() {
  if (!needConnector('submit-result')) return;
  const generation = submitGeneration.next();
  const i = inputs();
  const { org, site, files } = i;
  const logStep = (step, data) => log(step, data);
  const prepared = await run('prepare', 'submit-result', async () => {
    const ensured = await ensureSamples({
      fetch: daFetch, org, site, files, samples, log: logStep,
    });
    if (ensured.error) return ensured;
    return copySources({
      fetch: daFetch,
      org,
      site,
      files,
      connectorId: state.connector.id,
      sourceLang: i.sourceLang,
      log: logStep,
    });
  }, { org, site, files });
  if (prepared.error) {
    show('submit-result', prepared);
    return;
  }
  const res = await run('submit', 'submit-result', () => core.submit({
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
  if (res.error) {
    show('submit-result', res);
    return;
  }
  if (!submitGeneration.isCurrent(generation)) {
    log('stale-response', { call: 'submit', submissionKey: res.job?.submissionKey });
    return;
  }
  saveJob(res.job);
  show('submit-result', res.job);
}

let polling = false;
async function doStatus() {
  if (!needConnector('status-result')) return null;
  if (!state.job) {
    show('status-result', 'no job');
    return null;
  }
  const { options } = inputs();
  const { job } = state;
  const res = await run('status', 'status-result', () => core.status({
    connector: state.connector, options, job,
  }), { job: job.state });
  if (!isCurrentJob(state.job, job)) {
    log('stale-response', { call: 'status', submissionKey: job.submissionKey });
    return null;
  }
  show('status-result', res);
  if (!res.error) saveJob(res.job);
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

function renderWrites() {
  const box = $('write-items');
  box.textContent = '';
  Object.values(state.fetched).flat().filter((it) => it.content !== undefined).forEach((it) => {
    const path = el('input', { type: 'text', size: 70, value: defaultTargetPath(it.path, it.lang) });
    const out = el('pre');
    const links = el('span');
    const write = async () => {
      if (!isCurrentJob(state.job, it.job)) {
        const error = { code: 'stale-item', message: 'item belongs to a different job' };
        log('stale-response', { call: 'write', id: it.id });
        out.textContent = JSON.stringify({ error }, null, 2);
        return { error };
      }
      const { org, site } = inputs();
      const res = await run('write', 'write-result', () => core.write({
        org, site, path: path.value.trim(), content: it.content, fileType: it.fileType,
      }), {
        org, site, path: path.value, fileType: it.fileType,
      });
      out.textContent = JSON.stringify(res, null, 2);
      links.textContent = '';
      if (!res.error) {
        links.append(el('a', {
          textContent: 'Open in DA', href: daEditUrl(org, site, path.value.trim()), target: '_blank', rel: 'noopener',
        }));
      }
      return res;
    };
    const button = el('button', { textContent: 'Write', onclick: write });
    const row = el('div', { className: 'item' }, `${it.lang} ${it.id} `, path, button, ' ', links, out);
    row.write = write;
    box.append(row);
  });
}

async function doFetch(lang) {
  if (!needConnector('fetch-result') || !state.job) {
    show('fetch-result', 'load the connector and submit a job first');
    return;
  }
  const { options } = inputs();
  const { job } = state;
  const res = await run('fetch', 'fetch-result', () => core.fetch({
    connector: state.connector, options, job, lang,
  }), { lang });
  if (!isCurrentJob(state.job, job)) {
    log('stale-response', { call: 'fetch', lang, submissionKey: job.submissionKey });
    return;
  }
  if (res.error) {
    show('fetch-result', res);
    return;
  }
  saveJob(res.job);
  const { submissionKey } = job;
  state.fetched[lang] = res.items.map((it) => ({ ...it, job: { submissionKey } }));
  show('fetch-result', `fetched ${res.items.length} item(s) for ${lang}`);
  const box = $('fetch-items');
  box.querySelectorAll(`[data-lang="${lang}"]`).forEach((n) => n.remove());
  res.items.forEach((it) => {
    const body = it.error ? `ERROR ${JSON.stringify(it.error)}` : it.content;
    const wrap = el('div', { className: 'item' }, `${lang} ${it.id} (${it.fileType})`, el('pre', { textContent: body }));
    wrap.dataset.lang = lang;
    box.append(wrap);
  });
  renderWrites();
}

async function doWriteAll() {
  const rows = [...$('write-items').children];
  // eslint-disable-next-line no-restricted-syntax
  for (const row of rows) {
    // eslint-disable-next-line no-await-in-loop
    await row.write();
  }
}

function section(id, title, controls, ...extra) {
  const sec = el('section', {}, el('h2', { textContent: title }), ...controls);
  sec.append(...extra, el('pre', { id: `${id}-result` }));
  return sec;
}

function field(id, label, multiline) {
  const input = el(multiline ? 'textarea' : 'input', { id, rows: 4 });
  if (!multiline) input.type = 'text';
  input.value = saved[id] ?? defaults[id];
  input.addEventListener('input', () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings()));
  });
  return el('label', {}, el('span', { textContent: label }), input);
}

function headersField() {
  const input = el('textarea', { id: 'headers', rows: 2 });
  input.value = sessionStorage.getItem(HEADERS_KEY) ?? '';
  input.addEventListener('input', () => {
    try {
      const value = parseJson(input.value, {});
      sessionStorage.setItem(HEADERS_KEY, JSON.stringify(value));
      input.style.outline = '';
    } catch {
      input.style.outline = '2px solid red';
    }
  });
  return el('label', {}, el('span', { textContent: 'Extra egress headers (session only)' }), input);
}

function build() {
  const app = $('app');
  const btn = (text, fn) => el('button', { textContent: text, onclick: fn });
  const settingsSec = el('section', {}, el('h2', { textContent: '1. Connector and settings' }));
  settingsSec.append(
    el('label', {}, el('span', { textContent: 'Choose connector.json and connector.js from your dist folder' }), el('input', {
      id: 'connector-files', type: 'file', multiple: true, accept: '.js,.json',
    })),
    btn('Load from files', doLoadFiles),
    el('pre', { id: 'load-result' }),
    field('options', 'Connector options JSON', true),
    headersField(),
    field('sourceLang', 'Source language'),
    field('targets', 'Target languages (comma)'),
    field('files', 'Source files (relative to source/, one per line)', true),
    el('label', {}, el('span', { textContent: 'Stub vendor' }), el('input', { id: 'stub', type: 'checkbox' }), ' answers https://api.sample.example.com/v1/ in the browser (sample connector only)'),
    el('details', {}, el('summary', { textContent: 'Rarely changed' }), field('org', 'Org'), field('site', 'Site'), field('title', 'Title')),
  );
  app.append(
    settingsSec,
    section('languages', '2. Languages', [btn('Languages', doLanguages)]),
    section('dnt', '3. DNT config', [btn('Load DNT config', doDnt)]),
    section('submit', '4. Submit', [btn('Submit', doSubmit), btn('Clear job', () => {
      submitGeneration.next();
      saveJob(null);
    })], el('pre', { id: 'job' })),
    section('status', '5. Status', [
      btn('Status', doStatus),
      el('label', {}, el('input', { id: 'autopoll', type: 'checkbox', onchange: onAutoPoll }), ' auto-poll every 10 s'),
    ]),
    section('fetch', '6. Fetch', [btn('Refresh language buttons', renderFetchButtons), el('div', { id: 'fetch-buttons' })], el('div', { id: 'fetch-items' })),
    section('write', '7. Write', [
      el('p', { className: 'warn', textContent: 'WARNING: Write saves to DA (admin.da.live) in the org and site above. HTML is merged into existing pages, JSON overwrites.' }),
      btn('Write all', doWriteAll),
    ], el('div', { id: 'write-items' })),
    el('section', {}, el('h2', { textContent: '8. Log' }), btn('Clear log', () => { $('log').textContent = ''; }), el('pre', { id: 'log' })),
  );
  show('job', state.job ?? 'no job');
  renderFetchButtons();
}

build();
