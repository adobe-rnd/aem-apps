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

const DA_ORIGIN = 'https://admin.da.live';
const MIME = { html: 'text/html', json: 'application/json' };

const url = (org, site, path) => `${DA_ORIGIN}/source/${org}/${site}${path}`;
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

export async function ensureSamples({
  fetch, org, site, files, samples, log = () => {},
}) {
  for (const file of files) {
    const path = sourcePath(file);
    const { status } = await readFile({
      fetch, org, site, path,
    });
    if (status === 200) {
      log('ensure', { path, status, action: 'exists' });
    } else if (status !== 404) {
      return fail(`could not read ${path} (${status})`);
    } else if (!(file in samples)) {
      return fail(`${path} does not exist and is not a built-in sample`);
    } else {
      const res = await writeFile({
        fetch, org, site, path, content: samples[file],
      });
      log('ensure', { path, status: res.status, action: 'created' });
      if (!res.ok) return fail(`could not create ${path} (${res.status})`);
    }
  }
  return { ok: true };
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
