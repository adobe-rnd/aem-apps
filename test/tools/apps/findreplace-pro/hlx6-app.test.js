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
// FindReplace Pro on a Helix 6 site: the app talks to the source bus client
// (findreplace-pro-hlx6.js) and never to admin.da.live or admin.hlx.page.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import fakeApiClock from '../../../fixtures/api-clock.js';
import { apiClock, isRateLimited, SITE_BUSY } from '../../../../tools/shared/hlx6.js';
import {
  createHTMLSearchRegex, createSearchRegex, getMatchContext, mapPages,
} from '../../../../tools/apps/findreplace-pro/findreplace-pro-utils.js';
import { createHlx6Client, toBulkPath } from '../../../../tools/apps/findreplace-pro/findreplace-pro-hlx6.js';

const source = readFileSync(new URL('../../../../tools/apps/findreplace-pro/findreplace-pro.js', import.meta.url), 'utf8');

function loadFunctions(start, end, names, scope) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, 'Function extraction markers must exist');
  return vm.runInNewContext(
    `${source.slice(first, last)}\n({${names.join(',')}})`,
    scope,
  );
}

// Values made inside the vm have its own Object and Array, which deepEqual tells apart.
const plain = (value) => JSON.parse(JSON.stringify(value));
const legacyFetch = (url) => assert.fail(`legacy fetch ${url}`);
const silent = { error() {}, warn() {}, log() {} };

// A stand-in for the source bus client: records the calls it gets and answers
// from `answers` by method name; a method without an answer fails the test.
function fakeClient(answers = {}) {
  const calls = [];
  const client = {};
  [
    'list', 'crawl', 'read', 'save', 'createVersion', 'listVersions', 'readUrl',
    'preview', 'publish', 'unpublish', 'bulk', 'watchJob',
  ].forEach((name) => {
    client[name] = async (...args) => {
      calls.push([name, ...args]);
      if (!(name in answers)) assert.fail(`unexpected ${name}`);
      return typeof answers[name] === 'function' ? answers[name](...args) : answers[name];
    };
  });
  return { client, calls };
}

const ok = (body = null, init = {}) => new Response(body, init);

describe('page source and versions', () => {
  function load(hlx6, extra = {}) {
    return loadFunctions(
      'async function listFolderFiles(',
      'async function bulkRevertLastReplacement(',
      [
        'listFolderFiles', 'fetchContent', 'createVersion', 'getVersionList',
        'getVersionContentByUrl', 'saveContent', 'revertToPreFindReplaceVersion',
      ],
      {
        app: { token: 'test-token', fileCache: new Map(), orgSiteCache: { org: 'org', site: 'site', hlx6 } },
        API: {},
        fetch: legacyFetch,
        Blob,
        FormData,
        SITE_BUSY,
        console: silent,
        ...extra,
      },
    );
  }

  it('lists the files directly in a folder from the source bus', async () => {
    const { client, calls } = fakeClient({
      list: {
        ok: true,
        status: 200,
        items: [
          { path: '/org/site/en/news', name: 'news' },
          { path: '/org/site/en/index.html', name: 'index', ext: 'html' },
        ],
      },
    });
    const files = await load(client).listFolderFiles('/org/site/en');
    assert.deepEqual(Array.from(files, ({ path }) => path), ['/org/site/en/index.html']);
    assert.deepEqual(calls, [['list', '/org/site/en']]);
  });

  it('counts a folder the source bus does not know as empty, and fails on other errors', async () => {
    const missing = fakeClient({ list: { ok: false, status: 404, items: [] } });
    assert.deepEqual(plain(await load(missing.client).listFolderFiles('/org/site/nope')), []);
    const denied = fakeClient({ list: { ok: false, status: 403, items: [] } });
    await assert.rejects(
      load(denied.client).listFolderFiles('/org/site/en'),
      { message: 'Folder listing failed for /org/site/en: HTTP 403' },
    );
    const busy = fakeClient({
      list: {
        ok: false, status: 429, items: [], error: SITE_BUSY,
      },
    });
    await assert.rejects(load(busy.client).listFolderFiles('/org/site/en'), { message: SITE_BUSY });
  });

  it('reads a page from the source bus and keeps it for the next search', async () => {
    const { client, calls } = fakeClient({ read: ok('<main>Hello</main>') });
    const { fetchContent } = load(client);
    const hello = { success: true, content: '<main>Hello</main>' };
    assert.deepEqual(plain(await fetchContent('/org/site/en/index.html')), hello);
    assert.deepEqual(plain(await fetchContent('/org/site/en/index.html')), hello);
    assert.deepEqual(calls, [['read', '/org/site/en/index.html']]);
  });

  it('reports a page it could not read', async () => {
    const { client } = fakeClient({ read: ok(null, { status: 403 }) });
    assert.deepEqual(
      plain(await load(client).fetchContent('/org/site/en/index.html')),
      { success: false, error: 'HTTP 403' },
    );
  });

  it('creates a version with the label, and says when it could not', async () => {
    const created = fakeClient({ createVersion: ok(null, { status: 201 }) });
    assert.deepEqual(
      plain(await load(created.client).createVersion('/org/site/p.html', 'Backup')),
      { success: true, status: 201 },
    );
    assert.deepEqual(created.calls, [['createVersion', '/org/site/p.html', 'Backup']]);
    const refused = fakeClient({ createVersion: ok(null, { status: 404 }) });
    assert.deepEqual(
      plain(await load(refused.client).createVersion('/org/site/p.html')),
      { success: false, status: 404 },
    );
    assert.equal(refused.calls[0][2], 'Version created by FindReplace Pro');
  });

  it('saves a page through the source bus', async () => {
    const saved = fakeClient({ save: ok(null, { status: 201 }) });
    assert.equal(await load(saved.client).saveContent('/org/site/p.html', '<main></main>'), true);
    assert.deepEqual(saved.calls, [['save', '/org/site/p.html', '<main></main>']]);
    const refused = fakeClient({ save: ok('no main', { status: 400 }) });
    assert.equal(await load(refused.client).saveContent('/org/site/p.html', '<p></p>'), false);
  });

  const versions = [
    { url: 'https://api.aem.live/org/sites/site/source/p.html/.versions/01A', label: 'Older', timestamp: 100 },
    { url: 'https://api.aem.live/org/sites/site/source/p.html/.versions/01C', timestamp: 300 },
    { url: 'https://api.aem.live/org/sites/site/source/p.html/.versions/01B', label: 'Newer', timestamp: 200 },
  ];

  it('restores the newest labeled version: backup first, then the write', async () => {
    const { client, calls } = fakeClient({
      listVersions: versions,
      readUrl: ok('<main>Restore target</main>'),
      createVersion: ok(null, { status: 201 }),
      save: ok(null, { status: 201 }),
    });
    const result = await load(client).revertToPreFindReplaceVersion('/org/site/p.html');
    assert.deepEqual({ ...result }, { success: true, skipped: false });
    assert.deepEqual(calls, [
      ['listVersions', '/org/site/p.html'],
      ['readUrl', 'https://api.aem.live/org/sites/site/source/p.html/.versions/01B'],
      ['createVersion', '/org/site/p.html', 'Revert(Newer)'],
      ['save', '/org/site/p.html', '<main>Restore target</main>'],
    ]);
  });

  it('writes nothing when the backup before a restore fails', async () => {
    const { client, calls } = fakeClient({
      listVersions: versions,
      readUrl: ok('<main>Restore target</main>'),
      createVersion: ok(null, { status: 500 }),
    });
    const result = await load(client).revertToPreFindReplaceVersion('/org/site/p.html');
    assert.deepEqual({ ...result }, { success: false, skipped: true });
    assert.equal(calls.some(([name]) => name === 'save'), false);
  });

  it('does not restore when the versions cannot be listed', async () => {
    const { client } = fakeClient({ listVersions: null });
    const result = await load(client).revertToPreFindReplaceVersion('/org/site/p.html');
    assert.deepEqual({ ...result }, { success: false, skipped: false });
  });
});

describe('scanning', () => {
  const file = (path) => ({ path, name: path.split('/').pop().split('.')[0], ext: path.split('.').pop() });

  async function scan({
    client, elements = {}, searchPaths = [], fetchContent, listFolderFiles,
  }) {
    const app = {
      searchPaths, results: [], selectedFiles: new Set(), token: 'test-token',
    };
    const fields = {
      'search-term': { value: 'usta.com' },
      'include-subfolders': { checked: true },
      ...elements,
    };
    const messages = [];
    const { scanFiles } = loadFunctions('async function scanFiles(', 'function escapeHtml(', ['scanFiles'], {
      app,
      document: {
        getElementById: (id) => {
          if (!fields[id]) fields[id] = {};
          return fields[id];
        },
        querySelector: (selector) => (
          selector === '.results-container' ? { style: {} } : { textContent: 'All Content' }
        ),
      },
      resetPagination() {},
      validateOrgSite: () => true,
      parseOrgSite: () => ({ org: 'org', site: 'site', hlx6: client }),
      showMessage: (...args) => messages.push(args),
      updateProgress() {},
      crawl: () => assert.fail('nx crawl'),
      fetch: legacyFetch,
      API: {},
      fetchContent,
      listFolderFiles,
      searchInContent: () => ({ matches: [{ match: 'usta.com' }], updatedContent: '' }),
      displayResults() {},
      setAccordionExpanded() {},
      createSearchRegex,
      getMatchContext,
      console: silent,
    });
    await scanFiles();
    return { app, messages, fields };
  }

  it('crawls the search paths with the source bus client', async () => {
    const { client, calls } = fakeClient({
      crawl: async (paths, callback) => {
        await Promise.all([file('/org/site/en/a.html'), file('/org/site/en/data.json')].map(callback));
        return { errors: [] };
      },
    });
    const { app, messages } = await scan({
      client,
      searchPaths: ['/en'],
      fetchContent: async () => ({ success: true, content: '<p>usta.com</p>' }),
    });
    assert.deepEqual(plain(calls.map(([name, paths]) => [name, paths])), [['crawl', ['/org/site/en']]]);
    assert.deepEqual(Array.from(app.results, ({ file: { path } }) => path), ['/org/site/en/a.html']);
    assert.equal(messages.at(-1)[1], 'success');
  });

  it('crawls the whole site without search paths', async () => {
    const { client, calls } = fakeClient({ crawl: { errors: [] } });
    await scan({ client, fetchContent: async () => assert.fail('no files') });
    assert.deepEqual(plain(calls.map(([name, paths]) => [name, paths])), [['crawl', ['/org/site']]]);
  });

  it('warns that results may be incomplete when folders could not be listed', async () => {
    const { client } = fakeClient({
      crawl: async (paths, callback) => {
        await callback(file('/org/site/en/a.html'));
        return { errors: [{ path: '/org/site/locked', status: 403 }, { path: '/org/site/busy', status: 429, error: SITE_BUSY }] };
      },
    });
    const { messages } = await scan({
      client,
      fetchContent: async () => ({ success: true, content: '<p>usta.com</p>' }),
    });
    const [text, type] = messages.at(-1);
    assert.equal(type, 'warning');
    assert.match(text, /^Found 1 matches in 1 files/);
    assert.match(text, /2 folders could not be listed/);
  });

  it('warns that results may be incomplete when pages could not be read', async () => {
    const { client } = fakeClient({
      crawl: async (paths, callback) => {
        await Promise.all([file('/org/site/a.html'), file('/org/site/b.html')].map(callback));
        return { errors: [] };
      },
    });
    const { messages } = await scan({
      client,
      fetchContent: async (path) => (path.endsWith('a.html')
        ? { success: true, content: '<p>usta.com</p>' }
        : { success: false, error: 'HTTP 429' }),
    });
    const [text, type] = messages.at(-1);
    assert.equal(type, 'warning');
    assert.match(text, /1 files could not be read/);
  });

  it('counts a page its callback failed on as a page, not as a folder', async () => {
    const { client } = fakeClient({
      crawl: async () => ({ errors: [{ path: '/org/site/a.html', error: 'boom' }] }),
    });
    const { messages } = await scan({ client, fetchContent: async () => assert.fail('no files') });
    const [text, type] = messages.at(-1);
    assert.equal(type, 'warning');
    assert.match(text, /1 files could not be read/);
    assert.doesNotMatch(text, /folders/);
  });

  it('counts a JSON file whose read threw as a file that could not be read', async () => {
    const { client } = fakeClient({
      crawl: async (paths, callback) => {
        await callback({ ...file('/org/site/data.json'), lastModified: Date.now() });
        return { errors: [] };
      },
      read: () => { throw new TypeError('Failed to fetch'); },
    });
    const { messages } = await scan({ client, elements: { 'find-json-files': { checked: true } } });
    assert.match(messages.at(-1)[0], /1 files could not be read/);
  });

  it('lists only the folders themselves without Include Subfolders', async () => {
    const { client } = fakeClient({});
    const listed = [];
    const { app } = await scan({
      client,
      searchPaths: ['/en'],
      elements: { 'include-subfolders': { checked: false } },
      listFolderFiles: async (path) => {
        listed.push(path);
        return [file('/org/site/en/a.html')];
      },
      fetchContent: async () => ({ success: true, content: '<p>usta.com</p>' }),
    });
    assert.deepEqual(listed, ['/org/site/en']);
    assert.equal(app.results.length, 1);
  });

  it('searches JSON files through the source bus', async () => {
    const raw = '{"text":"usta.com"}';
    const { client, calls } = fakeClient({
      crawl: async (paths, callback) => {
        await callback({ ...file('/org/site/data.json'), lastModified: Date.now() });
        return { errors: [] };
      },
      read: ok(raw),
    });
    const { app } = await scan({
      client,
      elements: { 'find-json-files': { checked: true } },
    });
    assert.deepEqual(calls.filter(([name]) => name === 'read'), [['read', '/org/site/data.json']]);
    assert.equal(app.results.length, 1);
    assert.equal(app.results[0].isJsonFile, true);
  });
});

describe('site and folder tree', () => {
  function loadSiteFunctions(scope) {
    const messages = [];
    const elements = new Map();
    const element = (id) => {
      if (!elements.has(id)) {
        elements.set(id, {
          style: {},
          textContent: '',
          value: id === 'org-site-path' ? '/org/site' : '',
          classList: { add() {}, remove() {} },
          setAttribute() {},
          removeAttribute() {},
          replaceChildren() {},
          focus() {},
        });
      }
      return elements.get(id);
    };
    const app = {
      token: 'test-token', results: [], selectedFiles: new Set(), fileCache: new Map(), orgSiteCache: null,
    };
    const functions = loadFunctions('async function loadSite(', 'async function runSiteOperation(', ['loadSite'], {
      app,
      document: { getElementById: element, querySelector: () => ({ style: {} }) },
      parseOrgSitePath: () => ({ org: 'org', site: 'site' }),
      showMessage: (...args) => messages.push(args),
      updateSiteToolbar() {},
      resetPagination() {},
      renderPathTags() {},
      updatePathInfo() {},
      hideSearchPathsLoader() {},
      hideSearchPathsMessage() {},
      updateProgress() {},
      setAccordionExpanded() {},
      updateSiteUrl() {},
      API: { LIST: 'https://admin.da.live/list' },
      authFetch: 'auth-fetch',
      console: silent,
      ...scope,
    });
    return {
      ...functions, app, messages, hint: () => element('org-site-hint').textContent,
    };
  }

  it('loads a Helix 6 site through the source bus client', async () => {
    const { client, calls } = fakeClient({ list: { ok: true, status: 200, items: [] } });
    const created = [];
    const { loadSite, app } = loadSiteFunctions({
      pingBackend: async (org, site) => (org === 'org' && site === 'site' ? 'hlx6' : 'legacy'),
      createHlx6Client: (options) => {
        created.push(options);
        return client;
      },
      fetch: legacyFetch,
    });
    await loadSite();
    assert.deepEqual(plain(created), [{ org: 'org', site: 'site', fetchFn: 'auth-fetch' }]);
    assert.deepEqual(calls, [['list', '/org/site']]);
    assert.equal(app.orgSiteCache.hlx6, client);
    assert.equal(app.orgSiteCache.org, 'org');
  });

  it('says the site could not be accessed, or is busy, and loads nothing', async () => {
    const denied = fakeClient({ list: { ok: false, status: 403, items: [] } });
    const first = loadSiteFunctions({
      pingBackend: async () => 'hlx6', createHlx6Client: () => denied.client, fetch: legacyFetch,
    });
    await first.loadSite();
    assert.equal(first.app.orgSiteCache, null);
    assert.equal(first.hint(), 'Site access failed (HTTP 403). Check the path and your permissions.');
    const busy = fakeClient({
      list: {
        ok: false, status: 429, items: [], error: SITE_BUSY,
      },
    });
    const second = loadSiteFunctions({
      pingBackend: async () => 'hlx6', createHlx6Client: () => busy.client, fetch: legacyFetch,
    });
    await second.loadSite();
    assert.equal(second.app.orgSiteCache, null);
    assert.equal(second.hint(), SITE_BUSY);
  });

  it('loads nothing when the admin ping does not say which backend the site runs on', async () => {
    const { loadSite, app, hint } = loadSiteFunctions({
      pingBackend: async () => null,
      createHlx6Client: () => assert.fail('unknown backend'),
      fetch: legacyFetch,
    });
    await loadSite();
    assert.equal(app.orgSiteCache, null);
    assert.equal(hint(), 'Could not tell whether /org/site runs on Helix 6. Try again.');
  });

  it('keeps loading a legacy site through admin.da.live', async () => {
    const urls = [];
    const { loadSite, app } = loadSiteFunctions({
      pingBackend: async () => 'legacy',
      createHlx6Client: () => assert.fail('legacy site'),
      fetch: async (url) => {
        urls.push(url);
        return Response.json([]);
      },
    });
    await loadSite();
    assert.deepEqual(urls, ['https://admin.da.live/list/org/site/']);
    assert.equal(app.orgSiteCache.hlx6, null);
  });

  it('builds the folder tree from the source bus crawl and stops the crawl at the timeout', async () => {
    const files = ['/org/site/en/a.html', '/org/site/en/news/b.html', '/org/site/c.html'];
    const signals = [];
    const { client } = fakeClient({
      crawl: async (paths, callback, options) => {
        signals.push(options.signal);
        await Promise.all(files.map((path) => callback({ path, ext: 'html' })));
        return { errors: [] };
      },
    });
    const orgSite = { org: 'org', site: 'site', hlx6: client };
    const app = { token: 'test-token', orgSiteCache: orgSite, availablePaths: [] };
    const { loadFolderTree } = loadFunctions('async function loadFolderTree(', 'function buildFolderTree(', ['loadFolderTree'], {
      app,
      parseOrgSite: () => orgSite,
      showSearchPathsMessage() {},
      showSearchPathsLoader() {},
      hideSearchPathsLoader() {},
      setupPathAutocomplete() {},
      triggerPathSuggestions() {},
      showMessage: (text) => assert.fail(text),
      crawl: () => assert.fail('nx crawl'),
      AbortController,
      setTimeout,
      clearTimeout,
      console: silent,
    });
    await loadFolderTree();
    assert.deepEqual(plain(app.availablePaths), ['/en', '/en/news']);
    assert.equal(signals[0].aborted, false);
  });
  it('stops the folder crawl when the folder tree takes too long', async () => {
    const signals = [];
    const { client } = fakeClient({
      crawl: (paths, callback, options) => new Promise((resolve) => {
        signals.push(options.signal);
        options.signal.addEventListener('abort', () => resolve({ errors: [] }));
      }),
    });
    const orgSite = { org: 'org', site: 'site', hlx6: client };
    const app = {
      token: 'test-token', orgSiteCache: orgSite, availablePaths: ['stale'], folderTreeLoaded: true,
    };
    const messages = [];
    const { loadFolderTree } = loadFunctions('async function loadFolderTree(', 'function buildFolderTree(', ['loadFolderTree'], {
      app,
      parseOrgSite: () => orgSite,
      showSearchPathsMessage() {},
      showSearchPathsLoader() {},
      hideSearchPathsLoader() {},
      setupPathAutocomplete: () => assert.fail('no autocomplete'),
      triggerPathSuggestions() {},
      showMessage: (...args) => messages.push(args),
      crawl: () => assert.fail('nx crawl'),
      AbortController,
      setTimeout: (callback) => {
        Promise.resolve().then(callback);
        return 1;
      },
      clearTimeout() {},
      console: silent,
    });
    await loadFolderTree();
    assert.equal(signals[0].aborted, true);
    assert.deepEqual(plain(app.availablePaths), []);
    assert.deepEqual(messages, [['Could not load folder structure for autocomplete', 'error']]);
  });
});

describe('preview and publish', () => {
  async function run(operation, paths, hlx6, { ref = 'feature' } = {}) {
    const messages = [];
    const progress = [];
    const { bulkOperation } = loadFunctions(
      'async function previewAndPublish(',
      'async function copySelectedUrlsFromBulk(',
      ['bulkOperation'],
      {
        API: {
          PREVIEW: 'https://admin.hlx.page/preview',
          LIVE: 'https://admin.hlx.page/live',
        },
        app: {
          context: { org: 'app-host', site: 'aem-apps', ref },
          token: 'test-sdk-token',
          results: paths.map((path) => ({ selected: true, file: { path } })),
        },
        document: { getElementById: () => ({ value: operation }) },
        validateOrgSite: () => true,
        parseOrgSite: () => ({ org: 'org', site: 'site', hlx6 }),
        confirm: () => true,
        updateProgress: (...args) => progress.push(args),
        showMessage: (text, type) => messages.push({ text, type }),
        setTimeout: (callback) => callback(),
        fetch: legacyFetch,
        isRateLimited,
        toBulkPath,
        mapPages,
        SITE_BUSY,
        console: silent,
      },
    );
    await bulkOperation();
    return { messages, progress };
  }

  const one = ['/org/site/drafts/test.html'];
  const two = ['/org/site/drafts/first.html', '/drafts/second.html'];
  const rateLimited = () => new Response(null, { status: 500 });

  it('previews one page on the API host', async () => {
    const { client, calls } = fakeClient({ preview: ok('{}') });
    const { messages } = await run('preview', one, client);
    assert.deepEqual(calls, [['preview', '/drafts/test']]);
    assert.deepEqual(messages.at(-1), { text: 'Successfully previewed: /drafts/test', type: 'success' });
  });

  it('previews, then publishes one page, and stops when the preview fails', async () => {
    const both = fakeClient({ preview: ok('{}'), publish: ok('{}') });
    const { messages } = await run('publish', one, both.client);
    assert.deepEqual(both.calls, [['preview', '/drafts/test'], ['publish', '/drafts/test']]);
    assert.equal(messages.at(-1).type, 'success');
    const failed = fakeClient({ preview: ok(null, { status: 404, statusText: 'Not Found' }) });
    const result = await run('publish', one, failed.client);
    assert.deepEqual(failed.calls, [['preview', '/drafts/test']]);
    assert.equal(result.messages.at(-1).type, 'error');
    assert.match(result.messages.at(-1).text, /publish failed: .*404 Not Found/);
  });

  it('unpublishes one page', async () => {
    const { client, calls } = fakeClient({ unpublish: ok(null, { status: 204 }) });
    const { messages } = await run('unpublish', one, client);
    assert.deepEqual(calls, [['unpublish', '/drafts/test']]);
    assert.equal(messages.at(-1).type, 'success');
  });

  it('says the site is busy when a page cannot be sent', async () => {
    const { client } = fakeClient({ preview: rateLimited });
    const { messages } = await run('preview', one, client);
    assert.deepEqual(messages.at(-1), { text: `preview failed: ${SITE_BUSY}`, type: 'error' });
  });

  it('previews several pages as one job', async () => {
    const { client, calls } = fakeClient({
      bulk: () => Response.json({ job: { name: 'job-1' }, links: { self: 'https://api.aem.live/org/sites/site/jobs/preview/job-1' } }),
    });
    const { messages } = await run('preview', two, client);
    assert.deepEqual(calls, [['bulk', 'preview', ['/drafts/first', '/drafts/second']]]);
    assert.equal(messages.at(-1).type, 'success');
    assert.match(messages.at(-1).text, /Job ID: job-1/);
  });

  it('publishes several pages only after the preview job is done', async () => {
    const self = 'https://api.aem.live/org/sites/site/jobs/preview/job-1';
    const { client, calls } = fakeClient({
      bulk: (operation) => Response.json({ job: { name: `${operation}-job` }, links: { self } }),
      watchJob: {
        state: 'done',
        job: {
          state: 'stopped',
          progress: { processed: 2, failed: 0 },
          data: { resources: [{ path: '/drafts/first', status: 200 }, { path: '/drafts/second', status: 304 }] },
        },
      },
    });
    const { messages } = await run('publish', two, client);
    assert.deepEqual(calls.map(([name, ...args]) => [name, ...args.filter((arg) => typeof arg !== 'object' || Array.isArray(arg))]), [
      ['bulk', 'preview', ['/drafts/first', '/drafts/second']],
      ['watchJob', self],
      ['bulk', 'live', ['/drafts/first', '/drafts/second']],
    ]);
    assert.equal(messages.at(-1).type, 'success');
  });

  it('does not publish when the preview job failed for a page, ended or did not answer', async () => {
    const self = 'https://api.aem.live/org/sites/site/jobs/preview/job-1';
    const failures = [
      { state: 'done', job: { progress: { processed: 2, failed: 1 } } },
      { state: 'ended', job: { state: 'cancelled' }, error: 'The publish job was cancelled.' },
      { state: 'refused', status: 403, error: 'Job status check failed: 403' },
    ];
    // eslint-disable-next-line no-restricted-syntax
    for (const watched of failures) {
      const { client, calls } = fakeClient({
        bulk: () => Response.json({ job: { name: 'job-1' }, links: { self } }),
        watchJob: watched,
      });
      // eslint-disable-next-line no-await-in-loop
      const { messages } = await run('publish', two, client);
      assert.equal(calls.filter(([name, operation]) => name === 'bulk' && operation === 'live').length, 0);
      assert.deepEqual(messages.at(-1), {
        text: 'publish failed: Preview did not complete for all files, so nothing was published',
        type: 'error',
      });
    }
  });

  it('does not publish a page the preview job did not confirm, though no page counts as failed', async () => {
    const self = 'https://api.aem.live/org/sites/site/jobs/preview/job-1';
    // A page deleted after the job collected it is answered with a bare 404,
    // which the job does not count as failed.
    const unconfirmed = [
      [[{ path: '/drafts/first', status: 200 }, { path: '/drafts/second', status: 404 }], '/drafts/second'],
      [[{ path: '/drafts/first', status: 200 }], '/drafts/second'],
      [undefined, '/drafts/first, /drafts/second'],
    ];
    // eslint-disable-next-line no-restricted-syntax
    for (const [resources, named] of unconfirmed) {
      const { client, calls } = fakeClient({
        bulk: () => Response.json({ job: { name: 'job-1' }, links: { self } }),
        watchJob: {
          state: 'done',
          job: { state: 'stopped', progress: { processed: 2, failed: 0 }, data: { resources } },
        },
      });
      // eslint-disable-next-line no-await-in-loop
      const { messages } = await run('publish', two, client);
      assert.equal(calls.filter(([name, operation]) => name === 'bulk' && operation === 'live').length, 0);
      assert.deepEqual(messages.at(-1), {
        text: `publish failed: Preview did not complete for ${named}, so nothing was published`,
        type: 'error',
      });
    }
  });

  it('confirms an index page by its folder path, as the job lists it', async () => {
    const self = 'https://api.aem.live/org/sites/site/jobs/preview/job-1';
    const { client, calls } = fakeClient({
      bulk: () => Response.json({ job: { name: 'job-1' }, links: { self } }),
      watchJob: {
        state: 'done',
        job: {
          state: 'stopped',
          progress: { processed: 2, failed: 0 },
          data: { resources: [{ path: '/drafts/', status: 200 }, { path: '/drafts/second', status: 200 }] },
        },
      },
    });
    const { messages } = await run('publish', ['/org/site/drafts/index.html', '/org/site/drafts/second.html'], client);
    assert.equal(calls.filter(([name, operation]) => name === 'bulk' && operation === 'live').length, 1);
    assert.equal(messages.at(-1).type, 'success');
  });

  it('does not publish when the preview job takes too long', async () => {
    const self = 'https://api.aem.live/org/sites/site/jobs/preview/job-1';
    const slow = fakeClient({
      bulk: () => Response.json({ job: { name: 'job-1' }, links: { self } }),
      watchJob: { state: 'timeout', busy: false, error: 'Job polling timed out or encountered an error' },
    });
    const { messages } = await run('publish', two, slow.client);
    assert.deepEqual(messages.at(-1), {
      text: 'publish failed: Preview is taking too long, so nothing was published. Try again in a few minutes.',
      type: 'error',
    });
    const busy = fakeClient({
      bulk: () => Response.json({ job: { name: 'job-1' }, links: { self } }),
      watchJob: { state: 'timeout', busy: true, error: 'busy' },
    });
    const result = await run('publish', two, busy.client);
    assert.deepEqual(result.messages.at(-1), { text: `publish failed: ${SITE_BUSY}`, type: 'error' });
  });

  it('says the site is busy when the bulk request cannot be sent', async () => {
    const { client } = fakeClient({ bulk: rateLimited });
    const { messages } = await run('preview', two, client);
    assert.deepEqual(messages.at(-1), { text: `preview failed: ${SITE_BUSY}`, type: 'error' });
  });

  it('unpublishes several pages one by one', async () => {
    const { client, calls } = fakeClient({ unpublish: ok(null, { status: 204 }) });
    const { messages } = await run('unpublish', two, client);
    assert.deepEqual(calls.map(([, path]) => path).sort(), ['/drafts/first', '/drafts/second']);
    assert.deepEqual(messages.at(-1), { text: 'Unpublished 2/2 files', type: 'success' });
  });

  it('reports pages it could not unpublish', async () => {
    const { client } = fakeClient({ unpublish: (path) => (path.endsWith('first') ? rateLimited() : ok(null, { status: 204 })) });
    const { messages } = await run('unpublish', two, client);
    assert.deepEqual(messages.at(-1), { text: 'Unpublished 1/2 files', type: 'warning' });
  });
});

// The calls for 200 pages take 80 s (unpublish) or more, and a call waits at most 2
// minutes for a rate-limited site.
describe('200 pages on a site that is rate-limited for a minute on the way', () => {
  // Runs one of the app's operations on a site that answers 429 for 60 s, 70 s into the run.
  async function run(test, operation) {
    fakeApiClock(test);
    const limited = apiClock.now() + 70000;
    let refused = 0;
    const hlx6 = createHlx6Client({
      org: 'org',
      site: 'site',
      fetchFn: async (url, { method = 'GET' } = {}) => {
        await apiClock.sleep(500);
        if (apiClock.now() >= limited && apiClock.now() < limited + 60000) {
          refused += 1;
          return ok(null, { status: 429, headers: { 'retry-after': '60' } });
        }
        if (method !== 'GET') return ok(null, { status: 201 });
        if (!url.endsWith('/.versions')) return ok('<main>Old</main>');
        return Response.json([{ version: '01A', 'version-comment': 'Backup', 'version-date': '2026-12-01T10:00:00.000Z' }]);
      },
    });
    const messages = [];
    const elements = {
      'search-term': { value: 'Old' },
      'replace-term': { value: 'New' },
      'html-mode': { checked: true },
      'bulk-operation-type': { value: 'unpublish' },
    };
    const operations = loadFunctions(
      'async function createVersion(',
      'async function copySelectedUrlsFromBulk(',
      ['executeReplace', 'bulkRevertLastReplacement', 'bulkOperation'],
      {
        app: {
          context: {},
          fileCache: new Map(),
          orgSiteCache: { hlx6 },
          results: Array.from({ length: 200 }, (_, i) => ({
            file: { path: `/org/site/page-${i}.html` },
            selected: true,
            matches: [{ selected: true }],
            originalContent: '<main>Old</main>',
          })),
        },
        API: {},
        document: { getElementById: (id) => elements[id] },
        validateOrgSite: () => true,
        parseOrgSite: () => ({ org: 'org', site: 'site', hlx6 }),
        createHTMLSearchRegex,
        mapPages,
        confirm: () => true,
        updateProgress() {},
        showMessage: (text) => messages.push(text),
        setTimeout: (callback) => callback(),
        fetch: legacyFetch,
        console: silent,
      },
    );
    await operations[operation]();
    assert.ok(refused > 0);
    return messages;
  }

  it('replaces on every page', async (test) => {
    assert.deepEqual(await run(test, 'executeReplace'), [
      'Updated 200/200 files successfully! Created 200 backup versions.',
    ]);
  });

  it('reverts every page', async (test) => {
    assert.deepEqual(await run(test, 'bulkRevertLastReplacement'), [
      'Successfully reverted 200 files to most recent versions',
    ]);
  });

  it('unpublishes every page', async (test) => {
    assert.deepEqual(await run(test, 'bulkOperation'), ['Unpublished 200/200 files']);
  });
});
