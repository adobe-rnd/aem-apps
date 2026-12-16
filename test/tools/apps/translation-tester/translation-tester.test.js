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
  createBlobImporter,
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
    getGatewayUrl: () => 'http://localhost:8787/gateway',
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

test('merge bundle entry applies a copy for a missing and an existing target', async () => {
  const merge = createMerge(parseHTML('<!DOCTYPE html><html><body></body></html>'));
  const created = await merge.applyCopy({ source: SRC, target: null, path: '/o/s/de/a.html' });
  assert.match(created.html, /<p>Hello/);
  const existing = await merge.applyCopy({ source: SRC, target: SRC, path: '/o/s/de/a.html' });
  assert.equal(typeof existing.report.outcome, 'string');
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

test('blob importer makes a fresh blob url per import and revokes the previous', async () => {
  const created = [];
  const revoked = [];
  const importText = createBlobImporter({
    createObjectURL: () => {
      created.push(`blob:${created.length}`);
      return created.at(-1);
    },
    revokeObjectURL: (u) => revoked.push(u),
    importer: async (u) => ({ url: u }),
  });
  assert.deepEqual(await importText('a'), { url: 'blob:0' });
  assert.deepEqual(await importText('b'), { url: 'blob:1' });
  assert.deepEqual(revoked, ['blob:0']);
});
