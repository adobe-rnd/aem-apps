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

export function parseLines(text) {
  return (text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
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
