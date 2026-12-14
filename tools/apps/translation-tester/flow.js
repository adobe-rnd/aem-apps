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
import { daEditUrl, defaultTargetPath, ROOT } from './util.js';
import { dntPlan } from './da.js';
import { hintFor } from './hints.js';

export const STEPS = [
  { id: 'setup', title: 'Setup' },
  { id: 'load', title: 'Load' },
  { id: 'languages', title: 'Languages' },
  { id: 'submit', title: 'Submit' },
  { id: 'status', title: 'Status' },
  { id: 'fetch', title: 'Fetch' },
  { id: 'write', title: 'Write' },
];

export const STATUS_LABELS = {
  idle: 'not run',
  running: 'running',
  ok: 'ok',
  error: 'error',
  warning: 'warning',
};

const ok = { enabled: true, reason: '' };
const blocked = (reason) => ({ enabled: false, reason });

export function enablement({
  connector = null, job = null, fetchedCount = 0, setupStatus = 'idle', setupMissingSources = 0,
} = {}) {
  const needConnector = connector ? ok : blocked('Choose a connector folder first.');
  const needJob = !connector || !job ? blocked(!connector ? 'Choose a connector folder first.' : 'Submit a job first.') : ok;
  const setupDone = ['ok', 'warning'].includes(setupStatus);
  let submit = needConnector;
  if (connector && !setupDone) submit = blocked('Wait for the site check to pass.');
  else if (connector && setupMissingSources > 0) {
    submit = blocked('Sample pages are missing: press Run to create them.');
  }
  return {
    languages: needConnector,
    submit,
    status: needJob,
    fetch: needJob,
    write: fetchedCount > 0 ? ok : blocked('Fetch translated items first.'),
  };
}

const LEVELS = ['ok', 'info', 'warning', 'error'];
const BACKEND_LABELS = { helix5: 'Helix 5 (admin.da.live)', helix6: 'Helix 6 (api.aem.live)' };

const rowCount = (n) => `${n} row${n === 1 ? '' : 's'}`;
const sheetText = (sheets = []) => (sheets.length
  ? sheets.map((s) => `${s.name} (${rowCount(s.rows)})`).join(', ')
  : 'no rule sheets');

const errorRow = (text, code, status) => ({
  level: 'error', text, code, status, hint: hintFor(code, status),
});

function sampleRow(files) {
  const dir = `${ROOT}/source/`;
  const bad = files.find((f) => f.state === 'error');
  if (bad) return errorRow(`Sample page ${bad.path}: could not read (${bad.status ?? bad.message})`, 'da-error', bad.status);
  if (files.some((f) => f.state === 'missing')) {
    return { level: 'info', text: `Sample pages in ${dir}: will be created on Run` };
  }
  return { level: 'ok', text: `Sample pages in ${dir} (${files.map((f) => f.file).join(', ')})` };
}

function dntRow({ dnt, canCreate }) {
  const bad = dnt.find((d) => d.state === 'error');
  if (bad) return errorRow(`DNT config (${bad.scope}): could not read (${bad.status ?? bad.message})`, 'da-error', bad.status);
  const found = dnt.find((d) => d.state === 'found');
  if (found) return { level: 'ok', text: `DNT config found for ${found.scope}: ${sheetText(found.sheets)}` };
  return {
    level: 'warning',
    text: 'No DNT config. Only built-in rules apply.',
    ...(canCreate ? { action: 'create-dnt' } : {}),
  };
}

export function siteStatusModel({ check }) {
  if (check.error) {
    const { code, message, status } = check.error;
    const row = errorRow(`${code}: ${message}`, code, status);
    return {
      rows: [row], status: 'error', missingSources: 0, error: check.error,
    };
  }
  const rows = [
    { level: 'ok', text: BACKEND_LABELS[check.backend] ?? check.backend },
    sampleRow(check.files),
    dntRow({ dnt: check.dnt, canCreate: dntPlan({ check }).length > 0 }),
  ];
  const level = LEVELS[Math.max(...rows.map((r) => LEVELS.indexOf(r.level)))];
  const bad = rows.find((r) => r.level === 'error');
  return {
    rows,
    status: {
      ok: 'ok', info: 'ok', warning: 'warning', error: 'error',
    }[level],
    missingSources: check.files.filter((f) => f.state !== 'found').length,
    error: bad ? { code: bad.code, message: bad.text, status: bad.status } : null,
  };
}

const HEADER_HELP = {
  'api-key-header': (manifest) => ({
    needsHeaders: true,
    supported: true,
    example: `{"${manifest.auth?.header ?? 'X-Api-Key'}": "<your key>"}`,
  }),
  'bearer-static': () => ({ needsHeaders: true, supported: true, example: '{"Authorization": "Bearer <token>"}' }),
  basic: () => ({ needsHeaders: true, supported: true, example: '{"Authorization": "Basic <base64 user:password>"}' }),
  'platform-credential': () => ({ needsHeaders: false, supported: true }),
  'user-session': () => ({ needsHeaders: false, supported: true }),
};

export function authHelp(manifest = {}) {
  const profile = manifest.auth?.profile;
  const make = HEADER_HELP[profile];
  if (make) {
    const help = make(manifest);
    return {
      profile,
      ...help,
      text: help.needsHeaders ? `Egress headers needed: ${help.example}` : 'No egress headers needed.',
    };
  }
  if (profile === 'token-exchange' || String(profile).startsWith('oauth')) {
    return {
      profile,
      needsHeaders: false,
      supported: false,
      text: 'Not supported in this app yet. Use a token with bearer-static style headers.',
    };
  }
  return {
    profile, needsHeaders: false, supported: true, text: 'No egress headers needed.',
  };
}

export function requiredOptions(manifest = {}) {
  const schema = manifest.options;
  if (!schema || typeof schema !== 'object') return [];
  if (Array.isArray(schema.required)) return schema.required;
  return Object.entries(schema.properties ?? schema)
    .filter(([, v]) => v && typeof v === 'object' && v.required === true)
    .map(([k]) => k);
}

const PLACEHOLDER = /<[^<>]*>/;
const STUB_TEXT = 'Stub vendor is on: no headers or real options needed.';
const SAMPLE_ID = 'sample';

export const isPlaceholder = (value) => typeof value === 'string' && PLACEHOLDER.test(value);

export function stubSuppresses({ stubOn, manifest = {}, matches }) {
  const hosts = manifest.egressHosts ?? [];
  return Boolean(stubOn) && hosts.length > 0
    && hosts.every((host) => matches(`https://${host}/v1/`));
}

export function stubDefault(manifest = {}) {
  return manifest.id === SAMPLE_ID;
}

export function headersPrefill(manifest = {}) {
  const { profile, header } = manifest.auth ?? {};
  if (profile === 'api-key-header') return { [header ?? 'X-Api-Key']: '<your API key>' };
  if (profile === 'bearer-static') return { Authorization: 'Bearer <your token>' };
  if (profile === 'basic') return { Authorization: 'Basic <base64 of user:password>' };
  return null;
}

export function optionsPrefill(manifest = {}) {
  if (manifest.id === SAMPLE_ID) return { project: 'demo' };
  const schema = manifest.options;
  if (!schema || typeof schema !== 'object') return null;
  const names = [...new Set([
    ...requiredOptions(manifest),
    ...Object.keys(schema.properties ?? {}),
  ])];
  if (!names.length) return null;
  return Object.fromEntries(names.map((name) => [name, `<${name}>`]));
}

export function optionDescriptions(manifest = {}) {
  const props = manifest.options?.properties;
  if (!props || typeof props !== 'object') return [];
  return Object.entries(props)
    .filter(([, v]) => v && typeof v.description === 'string' && v.description)
    .map(([name, v]) => ({ name, description: v.description }));
}

export function prefillText(value) {
  return value ? JSON.stringify(value) : '';
}

export function nextPrefill({ current, previous, next }) {
  const text = (current ?? '').trim();
  return !text || text === previous ? next : current;
}

export function placeholderWarnings({ headers = {}, options = {} }) {
  const collect = (obj, label) => Object.values(obj ?? {})
    .filter(isPlaceholder)
    .map((v) => `Replace ${v.match(PLACEHOLDER)[0]} in ${label}`);
  return [...collect(headers, 'Egress headers'), ...collect(options, 'Connector options')];
}

export function headerHelpText(manifest, stubSuppressed) {
  return stubSuppressed ? STUB_TEXT : authHelp(manifest).text;
}

export function manifestWarnings({
  manifest, options, headers = {}, stubSuppressed = false,
}) {
  const warnings = [];
  const missing = requiredOptions(manifest).filter((k) => options?.[k] === undefined || options[k] === '');
  if (missing.length) warnings.push(`Required options missing from the options JSON: ${missing.join(', ')}.`);
  if (stubSuppressed) return warnings;
  const help = authHelp(manifest);
  if (!help.supported) warnings.push(`Auth profile ${help.profile} is not supported in direct mode.`);
  else if (help.needsHeaders && Object.keys(headers).length === 0) {
    warnings.push(`Auth profile ${help.profile} needs egress headers, but none are set.`);
  }
  warnings.push(...placeholderWarnings({ headers, options }));
  return warnings;
}

export function summarizeManifest(manifest = {}) {
  return {
    id: manifest.id,
    version: manifest.version,
    sdkContractVersion: manifest.sdkContractVersion,
    egressHosts: manifest.egressHosts ?? [],
    authProfile: manifest.auth?.profile,
    capabilities: manifest.capabilities ?? {},
    requiredOptions: requiredOptions(manifest),
  };
}

export function connectorSummaryLine(manifest = {}) {
  const {
    id, version, egressHosts, authProfile,
  } = summarizeManifest(manifest);
  const header = manifest.auth?.header ? ` (${manifest.auth.header})` : '';
  return [
    [id, version].filter(Boolean).join(' '),
    `egress: ${egressHosts.join(', ') || 'none'}`,
    `auth: ${authProfile ? `${authProfile}${header}` : 'none'}`,
  ].join(' · ');
}

const writtenState = (res) => {
  if (!res) return 'no';
  if (res.error) return 'error';
  return res.written === false ? 'unchanged' : 'yes';
};

function fetchedState(item) {
  if (!item) return 'no';
  return item.error ? 'error' : 'yes';
}

export function buildJobTable({
  job, statusItems = [], fetched = {}, written = {},
}) {
  if (!job) return [];
  return job.items.flatMap((entry) => job.targets.map((lang) => {
    const status = statusItems.find((s) => s.id === entry.id && (!s.lang || s.lang === lang));
    const item = (fetched[lang] ?? []).find((i) => i.id === entry.id);
    const res = written[`${lang}:${entry.id}`];
    const targetPath = res?.path ?? defaultTargetPath(entry.path, lang);
    const writtenValue = writtenState(res);
    return {
      id: entry.id,
      file: entry.path,
      lang,
      status: status?.status ?? '-',
      statusError: status?.error,
      fetched: fetchedState(item),
      fetchError: item?.error,
      written: writtenValue,
      writeError: res?.error,
      sourceUrl: daEditUrl(job.org, job.site, entry.path),
      targetPath,
      targetUrl: ['yes', 'unchanged'].includes(writtenValue) ? daEditUrl(job.org, job.site, targetPath) : null,
    };
  }));
}

export function collectWarnings({ statusItems = [], fetched = {} }) {
  const out = [];
  statusItems.filter((i) => i.error).forEach((i) => out.push({
    step: 'status', id: i.id, lang: i.lang, error: i.error,
  }));
  Object.entries(fetched).forEach(([lang, items]) => {
    items.filter((i) => i.error).forEach((i) => out.push({
      step: 'fetch', id: i.id, lang, error: i.error,
    }));
  });
  return out;
}
