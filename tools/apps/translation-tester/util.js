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
export const ROOT = '/drafts/translation-tester';

export function defaultTargetPath(sourcePath, lang) {
  const parts = sourcePath.split('/');
  const rootParts = ROOT.split('/');
  const langIndex = rootParts.length + 1;
  if (!sourcePath.startsWith(`${ROOT}/`) || parts.length <= langIndex + 1) return sourcePath;
  parts[langIndex] = lang;
  return parts.join('/');
}

export function daEditUrl(org, site, path) {
  const kind = path.endsWith('.json') ? 'sheet' : 'edit';
  return `https://da.live/${kind}#/${[org, site].filter(Boolean).join('/')}${path.replace(/\.(html|json)$/, '')}`;
}

export function redactHeaders(headers = {}) {
  return Object.fromEntries(Object.keys(headers).map((k) => [k, '[redacted]']));
}

export function parseJson(text, fallback) {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return fallback;
  return JSON.parse(trimmed);
}

export function parseList(text) {
  return (text ?? '').split(',').map((l) => l.trim()).filter(Boolean);
}

export function isSettled(items = []) {
  return items.length > 0
    && items.every((i) => ['ready', 'failed', 'cancelled'].includes(i.status));
}

export function summarize(value) {
  return JSON.parse(JSON.stringify(value ?? null, (key, v) => {
    if (['html', 'content', 'body'].includes(key) && typeof v === 'string') return `[${v.length} chars]`;
    return v;
  }));
}

export function isCurrentJob(current, job) {
  return Boolean(current?.submissionKey) && current.submissionKey === job?.submissionKey;
}

export function createGeneration() {
  let current = 0;
  return {
    next() {
      current += 1;
      return current;
    },
    isCurrent(n) {
      return n === current;
    },
  };
}

const CONNECTOR_FILES = ['connector.json', 'connector.js'];

export function findConnectorFiles(fileList = []) {
  const entries = [...fileList].map((file) => ({ file, parts: String(file.webkitRelativePath ?? '').split('/') }));
  const root = entries.find((e) => e.parts.length > 1)?.parts[0] ?? '';
  const at = (dir) => Object.fromEntries(CONNECTOR_FILES.map((name) => [
    name,
    entries.find((e) => e.parts.length === dir.length + 2 && e.parts[0] === root
      && dir.every((d, i) => e.parts[i + 1] === d) && e.parts.at(-1) === name)?.file,
  ]));
  const places = [{ dir: [], found: at([]) }, { dir: ['dist'], found: at(['dist']) }];
  const hit = places.find(({ found }) => CONNECTOR_FILES.every((n) => found[n]));
  if (hit) {
    return {
      manifestFile: hit.found['connector.json'],
      moduleFile: hit.found['connector.js'],
      location: [root, ...hit.dir].join('/'),
    };
  }
  if (!root) return { error: { code: 'no-folder', message: 'Choose your connector folder' } };
  const where = `${root}/ or ${root}/dist/`;
  const missing = [...CONNECTOR_FILES].reverse().find((n) => !places.some(({ found }) => found[n]));
  const build = root && root !== 'dist' ? ` — run \`npm run build -w connectors/${root}\`` : ' — build the connector first';
  const message = missing
    ? `No ${missing} in ${where}${build}`
    : `connector.json and connector.js are not together in ${where}${build}`;
  return { error: { code: 'missing-files', message, searched: where } };
}

export const LOCAL_BASE = 'local-files://connector';

export function createLocalConnectorSource() {
  let files = null;
  let blobUrl = null;
  return {
    set({ manifestText, moduleText }) {
      files = { manifestText, moduleText };
    },
    fetch(url, fallback) {
      if (files && url === `${LOCAL_BASE}/connector.json`) {
        return new Response(files.manifestText, { headers: { 'content-type': 'application/json' } });
      }
      return fallback(url);
    },
    importModule(url, fallback, { createObjectURL, revokeObjectURL, importer }) {
      if (!files || url !== `${LOCAL_BASE}/connector.js`) return fallback(url);
      if (blobUrl) revokeObjectURL(blobUrl);
      blobUrl = createObjectURL(new Blob([files.moduleText], { type: 'text/javascript' }));
      return importer(blobUrl);
    },
  };
}

export async function fetchGatewayConnector(fetch, gatewayUrl) {
  const base = String(gatewayUrl ?? '').trim().replace(/\/+$/, '');
  if (!base) return { error: { code: 'no-gateway', message: 'Set the Gateway URL to load the connector from the dev gateway' } };
  const read = async (name) => {
    const url = `${base}/connector/${name}`;
    let resp;
    try {
      resp = await fetch(url, { cache: 'no-store' });
    } catch (e) {
      return { error: { code: 'missing-files', message: `Could not reach ${url} (${e.message}). Is the dev gateway running?` } };
    }
    if (!resp.ok) return { error: { code: 'missing-files', message: `${url} returned ${resp.status}` } };
    return { text: await resp.text() };
  };
  const manifest = await read('connector.json');
  if (manifest.error) return manifest;
  const module = await read('connector.js');
  if (module.error) return module;
  return { manifestText: manifest.text, moduleText: module.text };
}
