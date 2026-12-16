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
  { id: 'config', title: 'Config' },
  { id: 'languages', title: 'Languages' },
  { id: 'submit', title: 'Submit' },
  { id: 'status', title: 'Status' },
  { id: 'fetch', title: 'Fetch' },
  { id: 'write', title: 'Write' },
];

const LEVELS = ['ok', 'info', 'warning', 'error'];
const BACKEND_LABELS = { helix5: 'Helix 5 (admin.da.live)', helix6: 'Helix 6 (api.aem.live)' };

const rowCount = (n) => `${n} row${n === 1 ? '' : 's'}`;
const sheetText = (sheets = []) => (sheets.length
  ? sheets.map((s) => `${s.name} (${rowCount(s.rows)})`).join(', ')
  : 'no rule sheets');

const errorRow = (text, code, status) => ({
  level: 'error', text, code, status, hint: hintFor(code, status),
});

export function pathLinks({ org, site, paths }) {
  return paths.map((path) => ({ text: path.split('/').pop(), url: daEditUrl(org, site, path) }));
}

function sampleRow({ files, org, site }) {
  const dir = `${ROOT}/source/`;
  const bad = files.find((f) => f.state === 'error');
  if (bad) return errorRow(`Sample page ${bad.path}: could not read (${bad.status ?? bad.message})`, 'da-error', bad.status);
  const missing = files.filter((f) => f.state === 'missing');
  const links = pathLinks({ org, site, paths: files.filter((f) => f.state === 'found').map((f) => f.path) });
  if (missing.length) {
    return {
      level: 'info',
      text: `Sample pages missing in ${dir}: ${missing.map((f) => f.file).join(', ')}`,
      links,
      action: 'create-samples',
    };
  }
  return { level: 'ok', text: `Sample pages in ${dir}`, links };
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

export function siteStatusModel({ check, org, site }) {
  if (check.error) {
    const { code, message, status } = check.error;
    const row = errorRow(`${code}: ${message}`, code, status);
    return {
      rows: [row], status: 'error', error: check.error,
    };
  }
  const rows = [
    { level: 'ok', text: BACKEND_LABELS[check.backend] ?? check.backend },
    sampleRow({ files: check.files, org, site }),
    dntRow({ dnt: check.dnt, canCreate: dntPlan({ check }).length > 0 }),
  ];
  const level = LEVELS[Math.max(...rows.map((r) => LEVELS.indexOf(r.level)))];
  const bad = rows.find((r) => r.level === 'error');
  return {
    rows,
    status: {
      ok: 'ok', info: 'ok', warning: 'warning', error: 'error',
    }[level],
    error: bad ? { code: bad.code, message: bad.text, status: bad.status } : null,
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
const SAMPLE_ID = 'sample';

export const isPlaceholder = (value) => typeof value === 'string' && PLACEHOLDER.test(value);

export function usesStub({ manifest = {}, matches }) {
  const hosts = manifest.egressHosts ?? [];
  return manifest.id === SAMPLE_ID && hosts.length > 0
    && hosts.every((host) => matches(`https://${host}/v1/`));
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

export function placeholderWarnings({ options = {} }) {
  return Object.values(options ?? {})
    .filter(isPlaceholder)
    .map((v) => `Replace ${v.match(PLACEHOLDER)[0]} in Connector options`);
}

export const GATEWAY_PRESETS = [
  { id: 'dev', label: 'Dev (da-msm npm run dev)', url: 'http://localhost:8787/gateway' },
  { id: 'preview', label: 'Preview (da-msm branch)', url: 'https://<branch>-da-msm.adobeaem.workers.dev/gateway' },
  { id: 'prod', label: 'Prod', url: 'https://da-msm.adobeaem.workers.dev/gateway' },
  { id: 'custom', label: 'Custom URL' },
];

const PREVIEW_URL = /^https:\/\/[a-z0-9-]+-da-msm\.adobeaem\.workers\.dev\/gateway\/?$/i;

export function gatewayPreset(url = '') {
  const value = url.trim().replace(/\/+$/, '');
  const exact = GATEWAY_PRESETS.find((p) => p.url !== undefined && p.url === value);
  if (exact && exact.id !== 'preview') return exact.id;
  if (value === GATEWAY_PRESETS.find((p) => p.id === 'preview').url || PREVIEW_URL.test(value)) return 'preview';
  return 'custom';
}

export function gatewayWarning(url = '') {
  if (isPlaceholder(url)) return `Replace ${url.match(PLACEHOLDER)[0]} in the gateway URL`;
  if (url && !/\/gateway\/?$/.test(url.trim())) return 'The gateway URL usually ends with /gateway';
  return '';
}

const GATEWAY_PROFILES = ['api-key-header', 'bearer-static', 'basic', 'token-exchange'];

export function credentialFields(manifest = {}) {
  const list = manifest.auth?.credentials;
  return Array.isArray(list)
    ? list.filter((c) => typeof c?.name === 'string').map((c) => ({ name: c.name, required: c.required === true }))
    : [];
}

export function gatewayAuthHelp(manifest = {}) {
  const profile = manifest.auth?.profile;
  if (!profile || ['platform-credential', 'user-session'].includes(profile)) {
    return { profile, supported: true, text: 'No credentials needed.' };
  }
  if (GATEWAY_PROFILES.includes(profile)) {
    return { profile, supported: true, text: `The gateway signs calls with ${profile}, using the credentials below.` };
  }
  return { profile, supported: false, text: `Auth profile ${profile} is not supported by the gateway.` };
}

export function manifestWarnings({
  manifest, options, stubbed = false, credentials = {},
}) {
  const warnings = [];
  const missing = requiredOptions(manifest).filter((k) => options?.[k] === undefined || options[k] === '');
  if (missing.length) warnings.push(`Required options missing from the options JSON: ${missing.join(', ')}.`);
  if (stubbed) return warnings;
  const help = gatewayAuthHelp(manifest);
  if (!help.supported) warnings.push(help.text);
  const unset = credentialFields(manifest).filter((c) => c.required && !credentials[c.name]);
  if (help.supported && unset.length) warnings.push(`Credentials missing: ${unset.map((c) => c.name).join(', ')}.`);
  warnings.push(...placeholderWarnings({ options }));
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

export function connectorSummaryLine(manifest = {}, stubbed = false) {
  const {
    id, version, egressHosts, authProfile,
  } = summarizeManifest(manifest);
  const header = manifest.auth?.header ? ` (${manifest.auth.header})` : '';
  return [
    [id, version].filter(Boolean).join(' '),
    ...(stubbed ? ['vendor API simulated in the browser'] : [
      `egress: ${egressHosts.join(', ') || 'none'}`,
      `auth: ${authProfile ? `${authProfile}${header}` : 'none'}`,
    ]),
  ].join(' · ');
}

const CELL_STATES = {
  applied: 'written', unchanged: 'unchanged', failed: 'error', 'plan-changed': 'error',
};

export function resultsTable({ entry }) {
  const items = entry?.status?.items ?? [];
  const cells = items.map((item) => ({ item, state: CELL_STATES[item.state] ?? 'pending' }));
  if (!cells.some((c) => c.state !== 'pending')) return null;
  const langs = entry.targets?.length ? entry.targets : [...new Set(items.map((i) => i.lang))];
  const sources = [...new Set(items.map((i) => i.source))];
  return {
    langs,
    rows: sources.map((source) => ({
      file: source.split('/').pop(),
      cells: langs.map((lang) => {
        const found = cells.find((c) => c.item.source === source && c.item.lang === lang);
        return {
          lang,
          state: found?.state ?? 'pending',
          url: daEditUrl(entry.org, entry.site, found?.item.target
            ?? defaultTargetPath(source, lang)),
          error: found?.state === 'error'
            ? found.item.error ?? { code: found.item.state, message: '' } : undefined,
        };
      }),
    })),
  };
}
