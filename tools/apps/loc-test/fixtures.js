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
export const ROOT = '/msm-next-checks';
export const MARKER_PATH = `${ROOT}/loc-test-marker.json`;
export const MARKER_KEY = 'createdBy';
export const MARKER_VALUE = 'loc-test';
export const LOCATIONS_PATH = '/.da/loc/config/locations.json';
export const TRANSLATION_PATH = '/.da/loc/config/translation.json';
export const CONNECTOR = 'sample';
export const CREDENTIAL_FIELD = 'apiKey';
export const FAKE_SECRET = 'fake-api-key';
export const PAGE_NAME = 'test-page.html';
export const SETTINGS_KEY = 'loc-test-settings';

export const DEFAULT_SETTINGS = {
  org: 'shsteimer',
  site: 'da-playground',
  gateway: 'http://localhost:8787',
  devBase: '{gateway}/dev/connectors',
  source: `${ROOT}/en`,
  target: `${ROOT}/de`,
  sourceLanguage: 'en',
  targetLanguage: 'de',
  allowlist: '',
  connector: CONNECTOR,
  options: '{"project":"demo"}',
  credentials: `[{"field":"${CREDENTIAL_FIELD}","value":"${FAKE_SECRET}"}]`,
};

const trim = (value) => String(value ?? '').trim();
const clean = (value) => trim(value).replace(/\/+$/, '');

export function normalizeSettings(input = {}) {
  const merged = { ...DEFAULT_SETTINGS };
  Object.keys(DEFAULT_SETTINGS).forEach((key) => {
    if (typeof input[key] === 'string' && trim(input[key])) merged[key] = trim(input[key]);
  });
  merged.org = merged.org.toLowerCase();
  merged.site = merged.site.toLowerCase();
  merged.gateway = clean(merged.gateway);
  return merged;
}

export const resolveDevBase = (settings) => clean(settings.devBase
  .replace('{gateway}', settings.gateway));

export const isTestPath = (path) => typeof path === 'string'
  && path.startsWith(`${ROOT}/`)
  && !path.split('/').some((segment) => segment === '..' || segment === '.');

export const ALLOWED_GATEWAY_HOSTS = [];
const NAME = /^[a-z0-9-]+$/;

export function gatewayProblem(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return 'gateway is not a valid URL';
  }
  if (url.username || url.password) return 'gateway must not contain credentials';
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol === 'http:' && local) return null;
  if (url.protocol === 'https:' && ALLOWED_GATEWAY_HOSTS.includes(url.hostname)) return null;
  return 'gateway must be http://localhost, http://127.0.0.1, or an allowlisted https host';
}

export function connectorSettings(settings) {
  const problems = [];
  const connector = trim(settings.connector);
  if (!NAME.test(connector)) problems.push('connector must match [a-z0-9-]+');
  let options = {};
  try {
    const parsed = JSON.parse(settings.options || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
    options = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [
      key, typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value),
    ]));
  } catch {
    problems.push('options must be a JSON object');
  }
  let credentials = [];
  try {
    const parsed = JSON.parse(settings.credentials || '[]');
    const valid = Array.isArray(parsed) && parsed.every((entry) => entry
      && typeof entry.field === 'string' && /^[A-Za-z0-9_.-]+$/.test(entry.field)
      && typeof entry.value === 'string');
    if (!valid) throw new Error('shape');
    credentials = parsed.map((entry) => ({ field: entry.field, value: entry.value }));
  } catch {
    problems.push('credentials must be a JSON list of {field, value} strings');
  }
  return {
    connector, options, credentials, problems,
  };
}

export function blankCredentials(settings) {
  const { credentials } = connectorSettings(settings);
  return JSON.stringify(credentials.map((entry) => ({ field: entry.field, value: '' })));
}

export const persistableSettings = (settings) => ({
  ...settings, credentials: blankCredentials(settings),
});

export function missingCredentials(settings) {
  return connectorSettings(settings).credentials.filter((entry) => !entry.value)
    .map((entry) => entry.field);
}

export function settingsProblems(settings) {
  const problems = [...connectorSettings(settings).problems];
  if (!NAME.test(settings.org)) problems.push('org must match [a-z0-9-]+');
  if (!NAME.test(settings.site)) problems.push('site must match [a-z0-9-]+');
  const gateway = gatewayProblem(settings.gateway);
  if (gateway) problems.push(gateway);
  else {
    const dev = gatewayProblem(resolveDevBase(settings));
    if (dev) problems.push(`dev connector base: ${dev}`);
  }
  if (!isTestPath(`${settings.source}/x`)) problems.push(`source must be under ${ROOT}/`);
  if (!isTestPath(`${settings.target}/x`)) problems.push(`target must be under ${ROOT}/`);
  if (settings.source === settings.target) problems.push('source and target must differ');
  return problems;
}

export const locationId = (settings, path) => `${settings.site}:${path}`;
export const sourcePagePath = (settings) => `${settings.source}/${PAGE_NAME}`;
export const targetPagePath = (settings) => `${settings.target}/${PAGE_NAME}`;

export function locationRows(settings) {
  return [
    {
      path: settings.source,
      language: settings.sourceLanguage,
      label: '',
      level: '',
      source: '',
      modes: '',
      conflictBehaviors: '',
    },
    {
      path: settings.target,
      language: settings.targetLanguage,
      label: '',
      level: '',
      source: settings.source,
      modes: 'translate',
      conflictBehaviors: 'overwrite',
    },
  ];
}

export function translationTables(settings, sealedList) {
  const { connector, options } = connectorSettings(settings);
  return {
    connectors: [{ id: connector }],
    routing: [{ language: '*', connector }],
    options: Object.entries(options).map(([key, value]) => ({ connector, key, value })),
    credentials: sealedList.map((entry) => ({
      connector, field: entry.field, sealed: JSON.stringify(entry.sealed),
    })),
  };
}

export function sealRequests(settings) {
  const { connector, credentials } = connectorSettings(settings);
  return credentials.map((credential) => ({
    field: credential.field,
    body: {
      org: settings.org,
      target: { site: settings.site },
      connector,
      field: credential.field,
      value: credential.value,
    },
  }));
}

export const testPageHtml = () => '<body><header></header><main><div><h1>Loc test page</h1><p>This page was created by the loc-test app.</p><p>Translate this sentence into German.</p></div></main><footer></footer></body>';

export const markerTabs = (createdAt, etags = {}) => ({
  names: ['meta'],
  tabs: {
    meta: [
      { key: MARKER_KEY, value: MARKER_VALUE },
      { key: 'createdAt', value: createdAt },
      { key: 'locationsEtag', value: etags.locations ?? '' },
      { key: 'translationEtag', value: etags.translation ?? '' },
    ],
  },
});

export function markerEtags(sheet) {
  const rows = sheet?.tabs?.meta ?? [];
  const find = (key) => rows.find((row) => row.key === key)?.value || null;
  return { locations: find('locationsEtag'), translation: find('translationEtag') };
}

export function isFixtureLocations(sheet) {
  const rows = (sheet?.tabs?.locations ?? []).filter((row) => Object.values(row).some(Boolean));
  return rows.length > 0 && rows.every((row) => isTestPath(`${row.path}/x`));
}

export function isFixtureTranslation(sheet, connector) {
  if ((sheet?.tabs?.use ?? []).length) return false;
  const rows = (sheet?.tabs?.connectors ?? []).filter((row) => row.id);
  return rows.length > 0 && rows.every((row) => row.id === connector);
}

export function hasMarker(sheet) {
  const rows = sheet?.tabs?.meta ?? [];
  return rows.some((row) => row.key === MARKER_KEY && row.value === MARKER_VALUE);
}

export const indexRoot = (path) => `/.da/loc/index${path}`;

export function isTestJob(record) {
  const items = Array.isArray(record?.items) ? record.items : [];
  return typeof record?.jobId === 'string' && items.length > 0
    && items.every((item) => isTestPath(item?.path));
}

export const TERMINAL_JOB_STATES = ['done', 'done-with-issues', 'cancelled'];

export const needsConfirmation = (job) => (Array.isArray(job?.items) ? job.items : [])
  .filter((item) => Array.isArray(item.reasons) && item.reasons.includes('needs-confirmation'))
  .map((item) => ({ key: item.key, targetEtag: item.target?.etag ?? null }));

export const unwrap = (result, key) => (result?.[key] !== undefined ? result[key] : result);

export const notImplemented = (result) => result?.ok === false && result?.error?.code === 'not-implemented';

export function toJobRefs(result) {
  const jobs = result?.jobs ?? (Array.isArray(result) ? result : []);
  return jobs.filter((job) => job?.jobId).map((job) => ({ site: job.site, jobId: job.jobId }));
}

export function stringify(value) {
  return JSON.stringify(value, (key, item) => {
    if (item instanceof Map) return Object.fromEntries(item);
    if (item instanceof Set) return [...item];
    if (typeof item === 'function') return undefined;
    return item;
  }, 2);
}

export function allowlistFor(settings) {
  const entries = String(settings.allowlist ?? '').split(',').map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.includes('*')) return '*';
  return entries.length ? entries : [settings.org];
}

const toMs = (value) => (typeof value === 'number' ? value : Date.parse(value));

export function retryDelay(job, now, fallback, cap = 30000) {
  const times = (Array.isArray(job?.items) ? job.items : [])
    .map((item) => toMs(item.retryAt)).filter((time) => Number.isFinite(time) && time > now);
  if (!times.length) return fallback;
  return Math.min(Math.max(Math.min(...times) - now, fallback), cap);
}

export const itemSummary = (job) => ({
  confirmed: job?.confirmed ?? [],
  items: (Array.isArray(job?.items) ? job.items : []).map((item) => ({
    key: item.key,
    state: item.state,
    reasons: item.reasons ?? [],
    ...(item.retryAt ? { retryAt: item.retryAt } : {}),
  })),
});
