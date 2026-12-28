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
import {
  createSearchRegex, createHTMLSearchRegex, getMatchContext,
} from '../../../../tools/apps/findreplace-pro/findreplace-pro-utils.js';

const moduleUrl = new URL('../../../../tools/apps/findreplace-pro/findreplace-pro.js', import.meta.url);
const source = readFileSync(moduleUrl, 'utf8');

function loadFunctions(start, end, names, scope) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, 'Function extraction markers must exist');
  return vm.runInNewContext(
    `${source.slice(first, last)}\n({${names.join(',')}})`,
    scope,
  );
}

function loadVersionFunctions(fetch, errors = []) {
  return loadFunctions(
    'async function createVersion(',
    'async function bulkRevertLastReplacement(',
    ['revertToPreFindReplaceVersion'],
    {
      app: { token: 'test-token' },
      REPLACE_LABEL: /REPLACE_LABEL = '(.*)'/.exec(source)[1],
      API: {
        SOURCE: 'https://admin.da.live/source',
        VERSION_CREATE: 'https://admin.da.live/versionsource',
        VERSION_LIST: 'https://admin.da.live/versionlist',
      },
      fetch,
      Blob,
      FormData,
      console: {
        error: (...args) => errors.push(args),
        warn: (...args) => errors.push(args),
      },
    },
  );
}

function versionRequestFixture(backupResponse, saveStatus = 200) {
  const calls = [];
  const errors = [];
  const versions = [
    { url: '/versionsource/older', label: 'Version created by FindReplace Pro', timestamp: 100 },
    { url: '/versionsource/autosave', timestamp: 300 },
    { url: '/versionsource/approved', label: 'Approved', timestamp: 250 },
    { url: '/versionsource/newer', label: 'Version created by FindReplace Pro', timestamp: 200 },
  ];
  const functions = loadVersionFunctions(async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith('https://admin.da.live/versionlist/')) return Response.json(versions);
    if (url === 'https://admin.da.live/versionsource/newer') {
      return new Response('<p>Restore target</p>');
    }
    if (url.startsWith('https://admin.da.live/versionsource/')) {
      versions.push({ url: '/versionsource/safety-backup', label: 'Backup', timestamp: 400 });
      return backupResponse();
    }
    assert.ok(url.startsWith('https://admin.da.live/source/'), 'Only expected DA endpoints are used');
    return new Response(null, { status: saveStatus });
  }, errors);
  return { ...functions, calls, errors };
}

[
  ['HTTP 500', () => new Response(null, { status: 500 })],
  ['network error', () => { throw new Error('Offline'); }],
  ['explicit API rejection', () => Response.json({ success: false })],
].forEach(([name, response]) => {
  it(`skips revert without a content write when backup creation fails: ${name}`, async () => {
    const fixture = versionRequestFixture(response);
    const result = await fixture.revertToPreFindReplaceVersion('/example/website/page.html');
    assert.equal(result.success, false);
    assert.equal(result.skipped, true);
    assert.equal(fixture.calls.length, 3);
    assert.equal(fixture.calls[1].url, 'https://admin.da.live/versionsource/newer');
    assert.equal(fixture.calls[2].options.method, 'POST');
    assert.equal(JSON.parse(fixture.calls[2].options.body).label, 'Revert(Version created by FindReplace Pro)');
    assert.equal(fixture.errors.length, 1);
    assert.equal(fixture.calls.some(({ url }) => url.startsWith('https://admin.da.live/source/')), false);
  });
});

it('fetches the intended version before creating a backup and only then restores', async () => {
  const fixture = versionRequestFixture(() => new Response(null, { status: 201 }));
  const result = await fixture.revertToPreFindReplaceVersion('/example/website/page.html');
  assert.equal(result.success, true);
  assert.equal(result.skipped, false);
  assert.deepEqual(fixture.calls.map(({ url, options }) => [url, options.method || 'GET']), [
    ['https://admin.da.live/versionlist/example/website/page.html', 'GET'],
    ['https://admin.da.live/versionsource/newer', 'GET'],
    ['https://admin.da.live/versionsource/example/website/page.html', 'POST'],
    ['https://admin.da.live/source/example/website/page.html', 'POST'],
  ]);
  assert.equal(fixture.calls[1].options.cache, 'no-store', 'DA answers 403 when the browser has a copy');
  assert.equal(await fixture.calls[3].options.body.get('data').text(), '<p>Restore target</p>');
});

it('distinguishes a failed restore write from a skipped backup', async () => {
  const fixture = versionRequestFixture(() => Response.json({ id: 'backup' }), 500);
  const result = await fixture.revertToPreFindReplaceVersion('/example/website/page.html');
  assert.equal(result.success, false);
  assert.equal(result.skipped, false);
  assert.equal(fixture.calls.length, 4);
});

it('reads the stored page and saves it only if it is still the same', async () => {
  const requests = [];
  const { fetchContent, saveContent } = loadFunctions(
    'async function fetchContent(',
    'async function revertToPreFindReplaceVersion(',
    ['fetchContent', 'saveContent'],
    {
      app: { token: 'test-token', fileCache: new Map() },
      API: { SOURCE: 'https://admin.da.live/source' },
      fetch: async (url, options) => {
        requests.push(options);
        // The browser gets a weak ETag for a compressed page, but DA compares strong ones
        if (!options.method) return new Response('<p>Old</p>', { headers: { etag: 'W/"1"' } });
        return new Response(null, { status: options.headers['If-Match'] === '"1"' ? 200 : 412 });
      },
      Blob,
      FormData,
      console: { error() {} },
    },
  );
  const { etag } = await fetchContent('/example/website/page.html', false);
  assert.equal(await saveContent('/example/website/page.html', '<p>New</p>', etag), true);
  assert.equal(await saveContent('/example/website/page.html', '<p>New</p>', '"0"'), null);
  assert.equal(requests[0].cache, 'reload', 'The browser can have an old copy');
  assert.equal(requests.length, 3);
});

it('reports separate success, skipped-backup, and failure counts for bulk revert', async () => {
  const messages = [];
  const outcomes = {
    'restored.html': { success: true, skipped: false },
    'skipped.html': { success: false, skipped: true },
    'failed.html': { success: false, skipped: false },
  };
  const { bulkRevertLastReplacement } = loadFunctions(
    'async function bulkRevertLastReplacement(',
    'function filterContentByTarget(',
    ['bulkRevertLastReplacement'],
    {
      app: {
        results: Object.keys(outcomes).map((name) => ({
          selected: true, file: { path: `/example/website/${name}` },
        })),
        fileCache: new Map(),
      },
      confirm: () => true,
      updateProgress() {},
      displayResults() {},
      showMessage: (...args) => messages.push(args),
      revertToPreFindReplaceVersion: async (path) => outcomes[path.split('/').pop()],
      skipChangedFiles: () => '',
      unselectFiles() {},
    },
  );
  await bulkRevertLastReplacement();
  assert.equal(messages.length, 1);
  assert.equal(messages[0][1], 'warning');
  assert.equal(
    messages[0][0],
    'Reverted 1/3 files. Unselected the reverted files; select them again to preview or publish them. '
      + 'Skipped 1 (backup creation failed): skipped.html. Failed 1: failed.html.',
  );
});

['backup failure', 'save failure', 'success'].forEach((scenario) => {
  it(`uses explicit backup status and accurate replacement feedback: ${scenario}`, async () => {
    const messages = [];
    const saved = [];
    const { executeReplace } = loadFunctions(
      'function replaceSelectedHTML(',
      'async function handleSingleFileOperation(',
      ['executeReplace'],
      {
        app: {
          results: [{
            file: { path: '/example/website/page.html' },
            selected: true,
            matches: [{ selected: true }],
            originalContent: '<p>Old</p>',
          }],
          fileCache: new Map(),
        },
        document: {
          getElementById: (id) => ({
            'search-term': { value: 'Old' },
            'replace-term': { value: 'New' },
            'html-mode': { checked: true },
          }[id]),
        },
        confirm: () => true,
        fetchContent: async () => ({ success: true, content: '<p>Old</p>' }),
        createVersion: async () => ({ success: scenario !== 'backup failure' }),
        saveContent: async (path, content) => {
          saved.push([path, content]);
          return scenario !== 'save failure';
        },
        createHTMLSearchRegex,
        updateProgress() {},
        displayResults() {},
        updateResult() {},
        showMessage: (...args) => messages.push(args),
      },
    );
    await executeReplace();
    assert.equal(saved.length, scenario === 'backup failure' ? 0 : 1);
    assert.equal(messages.length, 1);
    assert.equal(messages[0][1], scenario === 'success' ? 'success' : 'warning');
    if (scenario === 'backup failure') assert.match(messages[0][0], /Skipped 1 files/);
    if (scenario === 'save failure') assert.match(messages[0][0], /Failed 1 files while saving/);
    if (scenario === 'success') {
      assert.deepEqual(saved[0], ['/example/website/page.html', '<p>New</p>']);
      assert.match(messages[0][0], /Updated 1\/1 files successfully/);
    }
  });
});

it('selects the matches that a Replace left with Select All', () => {
  const app = {
    results: [{ selected: true, matches: [{ selected: false }] }], selectedFiles: new Set(),
  };
  const listeners = {};
  const { setupEventListeners } = loadFunctions(
    'function setupEventListeners(',
    'async function init(',
    ['setupEventListeners'],
    {
      app,
      document: {
        getElementById: (id) => (id === 'toggle-all' ? {
          addEventListener: (type, listener) => { listeners[type] = listener; },
        } : null),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
      },
      updateActionButtons() {},
      updateExportButtonText() {},
    },
  );
  setupEventListeners();
  listeners.click();
  assert.equal(app.results[0].matches[0].selected, true);
  listeners.click();
  assert.equal(app.results[0].matches[0].selected, false);
});

it('keeps JSON scanning read-only and handles zero-width regex matches', async () => {
  const raw = '{"text":"aba"}';
  const stored = `\n${raw}`;
  const messages = [];
  const app = {
    searchPaths: ['/', '/data'], results: [], selectedFiles: new Set(), token: 'test-token',
  };
  const elements = {
    'search-term': { value: 'a|$' },
    'search-type': { value: 'regex' },
    'find-json-files': { checked: true },
  };
  const { scanFiles } = loadFunctions(
    'async function scanFiles(',
    'function escapeHtml(',
    ['scanFiles'],
    {
      app,
      document: {
        getElementById: (id) => {
          if (!elements[id]) elements[id] = {};
          return elements[id];
        },
        querySelector: (selector) => (
          selector === '.results-container' ? { style: {} } : { textContent: 'All Content' }
        ),
      },
      resetPagination() {},
      validateOrgSite: () => true,
      parseOrgSite: () => ({ org: 'example', site: 'website' }),
      showMessage: (...args) => messages.push(args),
      updateProgress() {},
      listFolderFiles: async () => [
        { path: '/example/website/data.json', name: 'data.json', ext: 'json' },
        { path: '/example/website/page.html', name: 'page.html', ext: 'html' },
      ],
      API: { SOURCE: 'https://admin.da.live/source' },
      fetch: async (url, options) => {
        assert.equal(url, 'https://admin.da.live/source/example/website/data.json');
        assert.equal(options.method || 'GET', 'GET');
        return new Response(stored);
      },
      createSearchRegex,
      getMatchContext,
      displayResults() {},
      setAccordionExpanded() {},
      console: { error: assert.fail },
    },
  );
  await scanFiles();
  assert.equal(app.results.length, 1);
  assert.equal(app.results[0].isJsonFile, true);
  assert.deepEqual(
    Array.from(app.results[0].matches, (match) => [match.match, match.index]),
    [['a', raw.indexOf('a')], ['a', raw.lastIndexOf('a')], ['', raw.length]],
  );
  assert.ok(app.results[0].matches.every((match) => match.selected));
  assert.equal(elements['execute-btn'].disabled, true);
  assert.equal(messages.at(-1)[1], 'success');
  assert.equal(app.results[0].storedContent, stored, 'Revert compares with it');
  elements['search-term'].value = '';
  await scanFiles();
  assert.equal(app.results[0].storedContent, stored);
});

[false, true].forEach((includeSubfolders) => {
  it(`HTML scans list each file once and honor Include Subfolders: ${includeSubfolders ? 'checked' : 'unchecked'}`, async () => {
    const app = {
      searchPaths: ['/en', '/en/news'], results: [], selectedFiles: new Set(), token: 'test-token',
    };
    const elements = {
      'search-term': { value: 'usta.com' },
      'include-subfolders': { checked: includeSubfolders },
    };
    const listed = [];
    const crawled = [];
    const direct = { path: '/example/website/en/index.html', name: 'index.html', ext: 'html' };
    const nested = { path: '/example/website/en/news/a.html', name: 'a.html', ext: 'html' };
    const { scanFiles } = loadFunctions(
      'async function scanFiles(',
      'function escapeHtml(',
      ['scanFiles'],
      {
        app,
        document: {
          getElementById: (id) => {
            if (!elements[id]) elements[id] = {};
            return elements[id];
          },
          querySelector: (selector) => (
            selector === '.results-container' ? { style: {} } : { textContent: 'All Content' }
          ),
        },
        resetPagination() {},
        validateOrgSite: () => true,
        parseOrgSite: () => ({ org: 'example', site: 'website' }),
        showMessage() {},
        updateProgress() {},
        listFolderFiles: async (path) => {
          listed.push(path);
          return [direct, { path: '/example/website/en/data.json', name: 'data.json', ext: 'json' }];
        },
        crawl: ({ path, callback }) => {
          crawled.push(path);
          return { results: Promise.all([direct, nested].map(callback)) };
        },
        fetchContent: async () => ({ success: true, content: '<p>usta.com</p>' }),
        searchInContent: () => ({ matches: [{ match: 'usta.com' }], updatedContent: '' }),
        displayResults() {},
        setAccordionExpanded() {},
      },
    );
    await scanFiles();
    const folders = ['/example/website/en', '/example/website/en/news'];
    assert.deepEqual(listed, includeSubfolders ? [] : folders);
    assert.deepEqual(crawled, includeSubfolders ? folders : []);
    assert.deepEqual(
      Array.from(app.results, ({ file }) => file.path),
      includeSubfolders ? [direct.path, nested.path] : [direct.path],
    );
    assert.equal(elements['files-scanned'].textContent, includeSubfolders ? 2 : 1);
  });
});
