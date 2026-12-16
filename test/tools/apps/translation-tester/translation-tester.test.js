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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser, parseHTML } from 'linkedom';
import createLocalizationCore from '../../../../tools/localization-core/index.js';
import { createMerge } from '../../../../tools/deps/translation-tester/merge-entry.js';
import createGateway from '../../../../tools/apps/translation-tester/gateway.js';
import { createStubVendor, translateHtml } from '../../../../tools/apps/translation-tester/stub-vendor.js';
import {
  ROOT, defaultTargetPath, daEditUrl, redactHeaders, isSettled, summarize, isCurrentJob,
  createGeneration,
  createLocalConnectorSource, findConnectorFiles, LOCAL_BASE,
  fetchGatewayConnectors, fetchConnectorBundle, bundleBase, sha384,
} from '../../../../tools/apps/translation-tester/util.js';

const SRC = '<body><header></header><main><div><p>Hello <code translate="no">npm i</code></p></div></main><footer></footer></body>';
const MANIFEST = {
  id: 'sample', version: '1.0.0', egressHosts: ['api.sample.example.com'],
};

function setup({ stubOn = true, fetchImpl } = {}) {
  const store = new Map([['/o/s/en/a.html', SRC]]);
  const daFetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace(/^\/source/, '');
    if (init.method === 'PUT') {
      store.set(path, await init.body.get('data').text());
      return new Response('', { status: 201 });
    }
    return store.has(path) ? new Response(store.get(path)) : new Response('', { status: 404 });
  };
  const logs = [];
  const stub = createStubVendor({ DOMParser });
  const gateway = createGateway({
    fetch: fetchImpl ?? (async () => { throw new Error('no network'); }),
    getExtraHeaders: () => ({ 'x-api-key': 'secret' }),
    stub,
    isStubEnabled: () => stubOn,
    log: (kind, data) => logs.push([kind, data]),
  });
  const core = createLocalizationCore({
    fetch: daFetch,
    publicFetch: async () => new Response(JSON.stringify(MANIFEST)),
    importModule: () => import('./fixtures/sample-connector.js'),
    gateway,
    DOMParser,
    merge: createMerge(parseHTML('<!DOCTYPE html><html><body></body></html>')),
  });
  return {
    core, store, logs, stub,
  };
}

test('defaultTargetPath replaces the language folder under the connector folder', () => {
  assert.equal(defaultTargetPath(`${ROOT}/sample/en/page.html`, 'de'), `${ROOT}/sample/de/page.html`);
  assert.equal(defaultTargetPath(`${ROOT}/sample/en/sub/data.json`, 'fr'), `${ROOT}/sample/fr/sub/data.json`);
  assert.equal(defaultTargetPath('/en/a.html', 'de'), '/en/a.html');
});

test('daEditUrl builds editor and sheet links', () => {
  assert.equal(daEditUrl('o', 's', '/drafts/x/de/page.html'), 'https://da.live/edit#/o/s/drafts/x/de/page');
  assert.equal(daEditUrl('o', 's', '/drafts/x/de/data.json'), 'https://da.live/sheet#/o/s/drafts/x/de/data');
});

test('redactHeaders hides values', () => {
  assert.deepEqual(redactHeaders({ 'x-api-key': 'secret' }), { 'x-api-key': '[redacted]' });
});

test('isSettled and summarize', () => {
  assert.equal(isSettled([{ status: 'ready' }, { status: 'failed' }]), true);
  assert.equal(isSettled([{ status: 'ready' }, { status: 'queued' }]), false);
  assert.equal(isSettled([]), false);
  assert.deepEqual(summarize({ html: 'abc', a: 1 }), { html: '[3 chars]', a: 1 });
});

test('translateHtml upper-cases text but not do-not-translate elements', () => {
  const out = translateHtml('<html><body><p class="x">Hello <span translate="no">keep</span></p></body></html>', DOMParser);
  assert.match(out, /HELLO/);
  assert.match(out, /keep/);
  assert.match(out, /class="x"/);
});

test('stub vendor drives the sample connector end to end through the core', async () => {
  const env = setup();
  const { connector, error } = await env.core.loadConnector('http://localhost:8090');
  assert.equal(error, undefined);
  const options = { project: 'demo' };

  const langs = await env.core.languages({
    connector, options, org: 'o', site: 's',
  });
  assert.equal(langs.pairs[0].source, 'en');

  const { job, error: submitError } = await env.core.submit({
    connector, options, org: 'o', site: 's', paths: ['/en/a.html'], sourceLang: 'en', targets: ['de'], title: 'T',
  });
  assert.equal(submitError, undefined);
  assert.equal(job.batches[0].state.jobId, 'stub-job-1');

  const first = await env.core.status({ connector, options, job });
  assert.equal(first.items[0].status, 'in-progress');
  const second = await env.core.status({ connector, options, job: first.job });
  assert.equal(second.items[0].status, 'ready');
  assert.equal(isSettled(second.items), true);

  const fetched = await env.core.fetch({
    connector, options, job: second.job, lang: 'de',
  });
  const [item] = fetched.items;
  assert.match(item.content, /HELLO/);
  assert.match(item.content, /npm i/);

  const target = '/o/s/de/a.html'.replace('/o/s', '');
  const written = await env.core.write({
    org: 'o', site: 's', path: target, content: item.content, fileType: item.fileType,
  });
  assert.equal(written.written, true);
  assert.equal(written.report.outcome, 'written');
  assert.match(env.store.get('/o/s/de/a.html'), /HELLO/);

  const unchangedRewrite = await env.core.write({
    org: 'o', site: 's', path: target, content: item.content, fileType: item.fileType,
  });
  assert.equal(unchangedRewrite.written, false);
  assert.equal(unchangedRewrite.report.outcome, 'unchanged');
  assert.equal(env.logs.some(([, d]) => JSON.stringify(d).includes('secret')), false);
});

test('merge engine returns no html when the target already matches', async () => {
  const merge = createMerge(parseHTML('<!DOCTYPE html><html><body></body></html>'));
  const first = await merge.applyCopy({ source: SRC, target: null, path: '/o/s/de/a.html' });
  const second = await merge.applyCopy({ source: SRC, target: first.html, path: '/o/s/de/a.html' });
  assert.equal(second.html, null);
  assert.equal(second.report.outcome, 'unchanged');
});

test('direct mode reports network failure with a CORS hint', async () => {
  const env = setup({ stubOn: false });
  const { connector } = await env.core.loadConnector('http://localhost:8090');
  const res = await env.core.languages({
    connector, options: { project: 'demo' }, org: 'o', site: 's',
  });
  assert.equal(res.error.code, 'vendor-error');
  assert.ok(env.logs.some(([kind, d]) => kind === 'egress-failed' && /CORS/.test(d.hint)));
});

test('direct mode sends extra headers, lowercases response headers, decodes base64', async () => {
  const seen = [];
  const env = setup({
    stubOn: false,
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return new Response('{"pairs":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const gateway = createGateway({
    fetch: async (url, init) => {
      seen.push({ url, init });
      return new Response('ok', { headers: { 'X-Foo': 'bar' } });
    },
    getExtraHeaders: () => ({ 'x-api-key': 'secret' }),
    stub: env.stub,
    isStubEnabled: () => false,
    log: () => {},
  });
  const res = await gateway.egress({
    connector: { id: 'c' },
    scope: {},
    request: {
      url: 'https://v.example.com/x', method: 'POST', headers: { a: 'b' }, body: btoa('hi'), bodyEncoding: 'base64',
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers['x-foo'], 'bar');
  assert.equal(res.body, 'ok');
  const { init } = seen.at(-1);
  assert.equal(init.headers['x-api-key'], 'secret');
  assert.equal(init.headers.a, 'b');
  assert.equal(init.redirect, 'error');
  assert.equal(new TextDecoder().decode(init.body), 'hi');
});

test('merge bundle entry applies a copy for a missing and an existing target', async () => {
  const merge = createMerge(parseHTML('<!DOCTYPE html><html><body></body></html>'));
  const created = await merge.applyCopy({ source: SRC, target: null, path: '/o/s/de/a.html' });
  assert.match(created.html, /<p>Hello/);
  const existing = await merge.applyCopy({ source: SRC, target: SRC, path: '/o/s/de/a.html' });
  assert.equal(typeof existing.report.outcome, 'string');
});

test('direct mode refuses redirects and logs the failure', async () => {
  const logs = [];
  const gateway = createGateway({
    fetch: async () => { throw new TypeError('redirect mode is set to error'); },
    getExtraHeaders: () => ({ 'x-api-key': 'secret' }),
    stub: { matches: () => false },
    isStubEnabled: () => false,
    log: (kind, data) => logs.push([kind, data]),
  });
  const res = await gateway.egress({ connector: { id: 'c' }, scope: {}, request: { url: 'https://v.example.com/x' } });
  assert.equal(res.error.code, 'vendor-error');
  assert.ok(logs.some(([kind, d]) => kind === 'egress-failed' && /redirect/.test(d.hint)));
});

test('isCurrentJob matches on submissionKey only', () => {
  assert.equal(isCurrentJob({ submissionKey: 'a' }, { submissionKey: 'a', state: 1 }), true);
  assert.equal(isCurrentJob({ submissionKey: 'a' }, { submissionKey: 'b' }), false);
  assert.equal(isCurrentJob(null, { submissionKey: 'a' }), false);
  assert.equal(isCurrentJob({ submissionKey: 'a' }, undefined), false);
  assert.equal(isCurrentJob({}, {}), false);
});

test('createGeneration invalidates earlier generations', () => {
  const gen = createGeneration();
  const a = gen.next();
  assert.equal(gen.isCurrent(a), true);
  const b = gen.next();
  assert.equal(gen.isCurrent(a), false);
  assert.equal(gen.isCurrent(b), true);
  gen.next();
  assert.equal(gen.isCurrent(b), false);
});

test('local connector source serves the manifest and falls through otherwise', async () => {
  const src = createLocalConnectorSource();
  const fallback = (u) => `fb:${u}`;
  assert.equal(src.fetch(`${LOCAL_BASE}/connector.json`, fallback), `fb:${LOCAL_BASE}/connector.json`);
  src.set({ manifestText: JSON.stringify(MANIFEST), moduleText: 'export default {};' });
  const resp = await src.fetch(`${LOCAL_BASE}/connector.json`, fallback);
  assert.deepEqual(await resp.json(), MANIFEST);
  assert.equal(src.fetch('https://x.test/connector.json', fallback), 'fb:https://x.test/connector.json');
});

test('local connector source makes a fresh blob url per import and revokes the previous', async () => {
  const src = createLocalConnectorSource();
  const created = [];
  const revoked = [];
  const deps = {
    createObjectURL: () => {
      created.push(`blob:${created.length}`);
      return created.at(-1);
    },
    revokeObjectURL: (u) => revoked.push(u),
    importer: async (u) => ({ url: u }),
  };
  const fallback = (u) => `fb:${u}`;
  src.set({ manifestText: '{}', moduleText: 'a' });
  assert.deepEqual(await src.importModule(`${LOCAL_BASE}/connector.js`, fallback, deps), { url: 'blob:0' });
  src.set({ manifestText: '{}', moduleText: 'b' });
  assert.deepEqual(await src.importModule(`${LOCAL_BASE}/connector.js`, fallback, deps), { url: 'blob:1' });
  assert.deepEqual(revoked, ['blob:0']);
  assert.equal(src.importModule('https://x.test/connector.js', fallback, deps), 'fb:https://x.test/connector.js');
});

const pick = (...paths) => paths.map((webkitRelativePath) => ({
  webkitRelativePath, name: webkitRelativePath.split(/[/\\]/).at(-1),
}));

test('findConnectorFiles prefers the top of the chosen folder', () => {
  const files = pick(
    'sample/connector.json',
    'sample/connector.js',
    'sample/dist/connector.json',
    'sample/dist/connector.js',
  );
  const found = findConnectorFiles(files);
  assert.equal(found.manifestFile, files[0]);
  assert.equal(found.moduleFile, files[1]);
  assert.equal(found.location, 'sample');
});

test('findConnectorFiles falls back to the dist subfolder and ignores everything else', () => {
  const files = pick(
    'sample/src/connector.js',
    'sample/test/connector.json',
    'sample/node_modules/x/connector.js',
    'sample/dist/connector.json',
    'sample/dist/connector.js',
  );
  const found = findConnectorFiles(files);
  assert.equal(found.manifestFile, files[3]);
  assert.equal(found.moduleFile, files[4]);
  assert.equal(found.location, 'sample/dist');
});

test('findConnectorFiles works when the dist folder itself is chosen', () => {
  const found = findConnectorFiles(pick('dist/connector.json', 'dist/connector.js', 'dist/connector.js.map'));
  assert.equal(found.location, 'dist');
});

test('findConnectorFiles names the missing file and where it looked', () => {
  const found = findConnectorFiles(pick('sample/connector.json', 'sample/dist/connector.json', 'sample/src/connector.js'));
  assert.equal(found.error.code, 'missing-files');
  assert.equal(
    found.error.message,
    'No connector.js in sample/ or sample/dist/ — run `npm run build -w connectors/sample`',
  );
  assert.equal(findConnectorFiles(pick('sample/dist/connector.js')).error.message.startsWith('No connector.json in'), true);
});

test('findConnectorFiles ignores files nested deeper than dist', () => {
  const found = findConnectorFiles(pick(
    'sample/dist/nested/connector.json',
    'sample/dist/nested/connector.js',
    'sample/a/b/connector.json',
  ));
  assert.equal(found.error.code, 'missing-files');
});

test('findConnectorFiles does not match Windows-style separators and handles no selection', () => {
  const files = pick('sample\\dist\\connector.json', 'sample\\dist\\connector.js');
  assert.equal(findConnectorFiles(files).error.code, 'no-folder');
  assert.equal(findConnectorFiles([]).error.code, 'no-folder');
  assert.equal(findConnectorFiles().error.message, 'Choose your connector folder');
});

test('findConnectorFiles asks for a build when the chosen folder is dist', () => {
  const found = findConnectorFiles(pick('dist/connector.json'));
  assert.match(found.error.message, /build the connector first/);
});

test('fetchGatewayConnectors reads the list without the browser cache', async () => {
  const seen = [];
  const list = { sample: { version: '1.0.0', url: 'http://localhost:3000/' } };
  const fetch = async (url, init) => {
    seen.push([url, init?.cache]);
    return Response.json({ connectors: list });
  };
  assert.deepEqual(await fetchGatewayConnectors(fetch, 'http://localhost:8787/gateway/'), { connectors: list });
  assert.deepEqual(seen, [['http://localhost:8787/gateway/connectors', 'no-store']]);
});

test('fetchGatewayConnectors names a missing gateway, a bad answer and a network failure', async () => {
  assert.equal((await fetchGatewayConnectors(async () => {}, '')).error.code, 'no-gateway');
  const bad = await fetchGatewayConnectors(async () => new Response('nope', { status: 404 }), 'http://localhost:8787/gateway');
  assert.equal(bad.error.code, 'gateway-error');
  assert.equal(bad.error.status, 404);
  const down = await fetchGatewayConnectors(async () => { throw new TypeError('Failed to fetch'); }, 'http://localhost:8787/gateway');
  assert.equal(down.error.code, 'gateway-unreachable');
});

test('bundleBase uses the url entry or the exact jsDelivr version', () => {
  assert.equal(bundleBase('x', { version: '1.0.0', url: 'http://localhost:3000' }), 'http://localhost:3000/');
  assert.equal(
    bundleBase('smartling', { version: '1.2.3', integrity: 'sha384-a' }),
    'https://cdn.jsdelivr.net/npm/@adobe/aem-translation-connector-smartling@1.2.3/dist/',
  );
});

function bundleFetch(files, seen = []) {
  return async (url, init) => {
    seen.push([url, init?.cache]);
    const name = url.split('/').pop();
    return name in files ? new Response(files[name]) : new Response('', { status: 404 });
  };
}

test('fetchConnectorBundle loads a url entry without the browser cache', async () => {
  const seen = [];
  const fetch = bundleFetch({ 'connector.json': '{"id":"x"}', 'connector.js': 'export default {}' }, seen);
  const res = await fetchConnectorBundle(fetch, 'x', { version: '1.0.0', url: 'http://localhost:3000/' });
  assert.deepEqual(res, { manifestText: '{"id":"x"}', moduleText: 'export default {}', location: 'http://localhost:3000' });
  assert.deepEqual(seen, [
    ['http://localhost:3000/connector.json', 'no-store'],
    ['http://localhost:3000/connector.js', 'no-store'],
  ]);
});

test('fetchConnectorBundle checks the jsDelivr bundle against the allow list integrity', async () => {
  const code = 'export default {}';
  const integrity = await sha384(new TextEncoder().encode(code));
  assert.match(integrity, /^sha384-[A-Za-z0-9+/]{64}$/);
  const entry = { version: '1.0.0', integrity };
  const manifest = JSON.stringify({ id: 'x', integrity });
  const ok = await fetchConnectorBundle(bundleFetch({ 'connector.json': manifest, 'connector.js': code }), 'x', entry);
  assert.equal(ok.moduleText, code);
  const tampered = await fetchConnectorBundle(bundleFetch({ 'connector.json': manifest, 'connector.js': `${code};` }), 'x', entry);
  assert.equal(tampered.error.code, 'integrity-mismatch');
  const otherManifest = JSON.stringify({ id: 'x', integrity: 'sha384-other' });
  const stale = await fetchConnectorBundle(bundleFetch({ 'connector.json': otherManifest, 'connector.js': code }), 'x', entry);
  assert.equal(stale.error.code, 'integrity-mismatch');
});

test('fetchConnectorBundle rejects a bad entry, a missing file, bad JSON and another id', async () => {
  const files = { 'connector.json': '{"id":"y"}', 'connector.js': '' };
  const url = { version: '1.0.0', url: 'http://localhost:3000/' };
  assert.equal((await fetchConnectorBundle(bundleFetch(files), 'x', { version: '1' })).error.code, 'invalid-connector');
  assert.equal((await fetchConnectorBundle(bundleFetch({}), 'x', url)).error.code, 'missing-files');
  const broken = await fetchConnectorBundle(bundleFetch({ ...files, 'connector.json': '{' }), 'x', url);
  assert.equal(broken.error.code, 'invalid-connector');
  const other = await fetchConnectorBundle(bundleFetch(files), 'x', url);
  assert.match(other.error.message, /has id y/);
  const down = await fetchConnectorBundle(async () => { throw new TypeError('Failed to fetch'); }, 'x', url);
  assert.equal(down.error.code, 'missing-files');
});
