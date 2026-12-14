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
/* eslint-disable no-restricted-syntax, no-await-in-loop */
import { ROOT } from './util.js';
import { buildDntConfig } from './samples.js';

const DA_ORIGIN = 'https://admin.da.live';
const MIME = { html: 'text/html', json: 'application/json' };

const url = (org, site, path) => `${DA_ORIGIN}/source/${[org, site].filter(Boolean).join('/')}${path}`;
const fileType = (file) => (file.endsWith('.json') ? 'json' : 'html');
const fail = (message) => ({ error: { code: 'da-error', message } });

export const sourcePath = (file) => `${ROOT}/source/${file}`;
export const sourceRoot = (id, lang) => `${ROOT}/${id}/${lang}`;
export const copyPath = (id, lang, file) => `${sourceRoot(id, lang)}/${file}`;

export async function readFile({
  fetch, org, site, path,
}) {
  const resp = await fetch(url(org, site, path));
  if (!resp.ok) return { status: resp.status };
  return { status: resp.status, text: await resp.text() };
}

export async function writeFile({
  fetch, org, site, path, content,
}) {
  const body = new FormData();
  body.append('data', new Blob([content], { type: MIME[fileType(path)] }));
  const resp = await fetch(url(org, site, path), { method: 'PUT', body });
  return { status: resp.status, ok: resp.ok };
}

const SITE_DNT = '/.da/translate.json';

function sheetSummary(config) {
  const names = Array.isArray(config[':names'])
    ? config[':names']
    : Object.keys(config).filter((k) => !k.startsWith(':'));
  return names.map((name) => ({ name, rows: config[name]?.data?.length ?? 0 }));
}

async function checkFile({
  fetch, org, site, path,
}) {
  try {
    const { status } = await readFile({
      fetch, org, site, path,
    });
    if (status === 200) return { state: 'found', status };
    return { state: status === 404 ? 'missing' : 'error', status };
  } catch (e) {
    return { state: 'error', message: e.message };
  }
}

async function checkDnt({
  fetch, org, site, scope,
}) {
  const scopeSite = scope === 'site' ? site : '';
  const path = SITE_DNT;
  try {
    const { status, text } = await readFile({
      fetch, org, site: scopeSite, path,
    });
    if (status === 404) {
      return {
        scope, path, state: 'missing', status,
      };
    }
    if (text === undefined) {
      return {
        scope, path, state: 'error', status,
      };
    }
    const config = JSON.parse(text);
    return {
      scope, path, state: 'found', status, config, sheets: sheetSummary(config),
    };
  } catch (e) {
    return {
      scope, path, state: 'error', message: e.message,
    };
  }
}

export async function checkSetup({
  fetch, org, site, files = [], samples,
}) {
  const names = [...new Set([...Object.keys(samples), ...files])];
  const results = [];
  const dnt = [];
  for (const file of names) {
    const path = sourcePath(file);
    results.push({
      file,
      path,
      builtIn: file in samples,
      ...await checkFile({
        fetch, org, site, path,
      }),
    });
  }
  for (const scope of ['site', 'org']) {
    dnt.push(await checkDnt({
      fetch, org, site, scope,
    }));
  }
  return { files: results, dnt };
}

export function effectiveDntConfig(check) {
  return check.dnt.find((d) => d.state === 'found')?.config ?? {};
}

export function setupPlan({ check, samples }) {
  const plan = check.files
    .filter((f) => f.builtIn && f.state === 'missing')
    .map((f) => ({ path: f.path, content: samples[f.file] }));
  if (check.dnt.length && check.dnt.every((d) => d.state === 'missing')) {
    plan.push({ path: SITE_DNT, content: JSON.stringify(buildDntConfig()) });
  }
  return plan;
}

export async function applySetup({
  fetch, org, site, plan, log = () => {},
}) {
  const created = [];
  const skipped = [];
  for (const item of plan) {
    const { status } = await readFile({
      fetch, org, site, path: item.path,
    });
    if (status === 200) {
      skipped.push(item.path);
    } else if (status !== 404) {
      return fail(`could not read ${item.path} (${status})`);
    } else {
      const res = await writeFile({
        fetch, org, site, path: item.path, content: item.content,
      });
      log('setup', { path: item.path, status: res.status });
      if (!res.ok) return fail(`could not create ${item.path} (${res.status})`);
      created.push(item.path);
    }
  }
  return { created, skipped };
}

export async function copySources({
  fetch, org, site, files, connectorId, sourceLang, log = () => {},
}) {
  const paths = [];
  for (const file of files) {
    const from = sourcePath(file);
    const to = copyPath(connectorId, sourceLang, file);
    const { status, text } = await readFile({
      fetch, org, site, path: from,
    });
    if (status === 404) {
      return { error: { code: 'setup-required', message: `${from} does not exist` } };
    }
    if (text === undefined) return fail(`could not read ${from} (${status})`);
    const res = await writeFile({
      fetch, org, site, path: to, content: text,
    });
    log('copy', { from, to, status: res.status });
    if (!res.ok) return fail(`could not write ${to} (${res.status})`);
    paths.push(to);
  }
  return { paths, sourceRoot: sourceRoot(connectorId, sourceLang) };
}
