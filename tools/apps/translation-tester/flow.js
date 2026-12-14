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
import { daEditUrl, defaultTargetPath } from './util.js';

export const STEPS = [
  { id: 'load', title: 'Load' },
  { id: 'languages', title: 'Languages' },
  { id: 'dnt', title: 'DNT config' },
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
  filesChosen = false, connector = null, job = null, fetchedCount = 0,
} = {}) {
  const needConnector = connector ? ok : blocked('Load a connector first.');
  const needJob = !connector || !job ? blocked(!connector ? 'Load a connector first.' : 'Submit a job first.') : ok;
  return {
    load: filesChosen ? ok : blocked('Choose connector.json and connector.js first.'),
    languages: needConnector,
    dnt: ok,
    submit: needConnector,
    status: needJob,
    fetch: needJob,
    write: fetchedCount > 0 ? ok : blocked('Fetch translated items first.'),
  };
}

export function nextStep(statuses = {}) {
  const found = STEPS.find((s) => !['ok', 'warning'].includes(statuses[s.id] ?? 'idle'));
  return found ? found.id : null;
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

export function manifestWarnings({ manifest, options, headers = {} }) {
  const warnings = [];
  const missing = requiredOptions(manifest).filter((k) => options?.[k] === undefined || options[k] === '');
  if (missing.length) warnings.push(`Required options missing from the options JSON: ${missing.join(', ')}.`);
  const help = authHelp(manifest);
  if (!help.supported) warnings.push(`Auth profile ${help.profile} is not supported in direct mode.`);
  else if (help.needsHeaders && Object.keys(headers).length === 0) {
    warnings.push(`Auth profile ${help.profile} needs egress headers, but none are set.`);
  }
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
