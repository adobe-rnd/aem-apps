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

const ORG_ORIGIN = 'https://admin.da.live';
const SITE_DNT = '/.da/translate.json';

const fileType = (file) => (file.endsWith('.json') ? 'json' : 'html');
const fail = (message, status) => ({
  error: { code: 'da-error', message, ...(status === undefined ? {} : { status }) },
});

export const sourcePath = (file) => `${ROOT}/source/${file}`;
export const sourceRoot = (id, lang) => `${ROOT}/${id}/${lang}`;
export const copyPath = (id, lang, file) => `${sourceRoot(id, lang)}/${file}`;
export const targetLocations = (id, targets) => targets.map((lang) => sourceRoot(id, lang));

export async function readOrgConfig({ fetch, org }) {
  const resp = await fetch(`${ORG_ORIGIN}/source/${org}${SITE_DNT}`);
  if (!resp.ok) return { status: resp.status };
  return { status: resp.status, text: await resp.text() };
}

function sheetSummary(config) {
  const names = Array.isArray(config[':names'])
    ? config[':names']
    : Object.keys(config).filter((k) => !k.startsWith(':'));
  return names.map((name) => ({ name, rows: config[name]?.data?.length ?? 0 }));
}

async function checkFile({
  source, org, site, path,
}) {
  try {
    const res = await source.read(org, site, path);
    if (res.error) return { state: 'error', status: res.error.status, message: res.error.message };
    return { state: res.text === null ? 'missing' : 'found', status: res.text === null ? 404 : 200 };
  } catch (e) {
    return { state: 'error', message: e.message };
  }
}

function parseDnt(scope, text, status) {
  const config = JSON.parse(text);
  return {
    scope, path: SITE_DNT, state: 'found', status, config, sheets: sheetSummary(config),
  };
}

async function checkSiteDnt({ source, org, site }) {
  const base = { scope: 'site', path: SITE_DNT };
  try {
    const res = await source.read(org, site, SITE_DNT);
    if (res.error) {
      return {
        ...base, state: 'error', status: res.error.status, message: res.error.message,
      };
    }
    if (res.text === null) return { ...base, state: 'missing', status: 404 };
    return parseDnt('site', res.text, 200);
  } catch (e) {
    return { ...base, state: 'error', message: e.message };
  }
}

async function checkOrgDnt({ orgConfig, org, backend }) {
  const base = { scope: 'org', path: SITE_DNT };
  if (backend === 'helix6') return { ...base, state: 'unavailable' };
  try {
    const { status, text } = await orgConfig({ org });
    if (status === 404) return { ...base, state: 'missing', status };
    if (text === undefined) return { ...base, state: 'error', status };
    return parseDnt('org', text, status);
  } catch (e) {
    return { ...base, state: 'error', message: e.message };
  }
}

export async function checkSetup({
  source, orgConfig, org, site, samples,
}) {
  const found = await source.backend(org, site);
  if (found.error) return { error: found.error };
  const { backend } = found;
  const files = [];
  for (const file of Object.keys(samples)) {
    const path = sourcePath(file);
    files.push({
      file,
      path,
      ...await checkFile({
        source, org, site, path,
      }),
    });
  }
  const dnt = [
    await checkSiteDnt({ source, org, site }),
    await checkOrgDnt({ orgConfig, org, backend }),
  ];
  return { backend, files, dnt };
}

export function effectiveDntConfig(check) {
  return check.dnt.find((d) => d.state === 'found')?.config ?? {};
}

export function samplesPlan({ check, samples }) {
  return check.files
    .filter((f) => f.state === 'missing')
    .map((f) => ({ path: f.path, content: samples[f.file] }));
}

export function dntPlan({ check }) {
  const relevant = check.dnt.filter((d) => d.state !== 'unavailable');
  if (relevant.length && relevant.every((d) => d.state === 'missing')) {
    return [{ path: SITE_DNT, content: JSON.stringify(buildDntConfig()) }];
  }
  return [];
}

export async function applySetup({
  source, org, site, plan, log = () => {},
}) {
  const created = [];
  const skipped = [];
  for (const item of plan) {
    const read = await source.read(org, site, item.path);
    if (read.error) return fail(`could not read ${item.path} (${read.error.status ?? read.error.message})`, read.error.status);
    if (read.text !== null) {
      skipped.push(item.path);
    } else {
      const res = await source.write(org, site, item.path, item.content, fileType(item.path));
      if (res.error) return fail(`could not create ${item.path} (${res.error.status ?? res.error.message})`, res.error.status);
      log('setup', { path: item.path, status: res.status });
      created.push(item.path);
    }
  }
  return { created, skipped };
}

export async function copySources({
  source, org, site, files, connectorId, sourceLang, log = () => {},
}) {
  const paths = [];
  for (const file of files) {
    const from = sourcePath(file);
    const to = copyPath(connectorId, sourceLang, file);
    const read = await source.read(org, site, from);
    if (read.error) return fail(`could not read ${from} (${read.error.status ?? read.error.message})`, read.error.status);
    if (read.text === null) {
      return { error: { code: 'setup-required', message: `${from} does not exist` } };
    }
    const res = await source.write(org, site, to, read.text, fileType(file));
    if (res.error) return fail(`could not write ${to} (${res.error.status ?? res.error.message})`, res.error.status);
    log('copy', { from, to, status: res.status });
    paths.push(to);
  }
  return { paths, sourceRoot: sourceRoot(connectorId, sourceLang) };
}
