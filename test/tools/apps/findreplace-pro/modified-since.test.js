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
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../../../tools/apps/findreplace-pro/findreplace-pro.js', import.meta.url), 'utf8');

async function scanJson(modifiedSince) {
  const app = { searchPaths: [], results: [], selectedFiles: new Set() };
  const elements = {
    'find-json-files': { checked: true },
    'modified-since': { value: modifiedSince },
  };
  const scanFiles = vm.runInNewContext(
    `${source.slice(source.indexOf('async function scanFiles('), source.indexOf('function escapeHtml('))}\nscanFiles`,
    {
      app,
      document: {
        getElementById: (id) => {
          if (!elements[id]) elements[id] = {};
          return elements[id];
        },
        querySelector: () => ({ style: {} }),
      },
      resetPagination() {},
      validateOrgSite: () => true,
      parseOrgSite: () => ({ org: 'example', site: 'website' }),
      showMessage() {},
      updateProgress() {},
      listFolderFiles: async () => [
        {
          path: '/example/website/old.json', name: 'old', ext: 'json', lastModified: Date.UTC(2024, 2, 1),
        },
        {
          path: '/example/website/new.json', name: 'new', ext: 'json', lastModified: Date.UTC(2025, 5, 1),
        },
      ],
      API: { SOURCE: 'https://admin.da.live/source' },
      fetch: async () => new Response('{"data":[]}'),
      displayResults() {},
      setAccordionExpanded() {},
      console: { error: assert.fail },
    },
  );
  await scanFiles();
  return { files: Array.from(app.results, ({ file }) => file.name), scanned: elements['files-scanned'].textContent };
}

it('scans only the JSON files modified since the date', async () => {
  assert.deepEqual(await scanJson('2025-01-01'), { files: ['new'], scanned: 1 });
});

it('scans all JSON files without a date', async () => {
  assert.deepEqual(await scanJson(''), { files: ['old', 'new'], scanned: 2 });
});
