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
import { resultsTable } from '../../../../tools/apps/translation-tester/flow.js';
import {
  ROOT, defaultTargetPath, daEditUrl, redactHeaders, summarize, isCurrentJob,
  createGeneration,
  createBlobImporter,
} from '../../../../tools/apps/translation-tester/util.js';
import connectorModule from './fixtures/sample-connector.js';

const SRC = '<body><header></header><main><div><p>Hello <code translate="no">npm i</code></p></div></main><footer></footer></body>';
const MANIFEST = {
  id: 'sample', version: '1.0.0', egressHosts: ['api.sample.example.com'],
};
const SOURCE = `${ROOT}/sample/en/a.html`;
const TARGET = `${ROOT}/sample/de/a.html`;

function setup() {
  const store = new Map([[`/o/s${SOURCE}`, SRC]]);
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
    fetch: async () => { throw new Error('no network'); },
    baseUrl: 'http://localhost:8787/gateway',
    stub,
    isStubEnabled: () => true,
    log: (kind, data) => logs.push([kind, data]),
  });
  const core = createLocalizationCore({
    org: 'o',
    fetch: daFetch,
    gateway,
    dev: gateway.dev,
    backend: 'helix5',
    sleep: async () => {},
    loadConnector: async () => ({ manifest: MANIFEST, module: connectorModule }),
    dom: { DOMParser },
    merge: createMerge(parseHTML('<!DOCTYPE html><html><body></body></html>')),
  });
  return {
    core, store, logs, stub,
  };
}

const intent = () => ({
  action: 'translate',
  source: { site: 's', lang: 'en' },
  target: { site: 's' },
  items: [{ source: SOURCE, target: defaultTargetPath(SOURCE, 'de'), lang: 'de' }],
  config: {
    connector: 'sample',
    options: { project: 'demo' },
    locations: [`${ROOT}/sample/de`],
    dnt: {},
    dntRoot: `${ROOT}/sample/en`,
  },
  title: 'Translation test',
});

async function runJob(core) {
  const { job } = await core.createJob(intent());
  assert.equal((await job.start()).ok, true);
  assert.equal((await job.update()).ok, true);
  assert.equal(job.getStatus().state, 'running');
  assert.equal((await job.update()).ok, true);
  return job;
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

test('summarize shortens page content', () => {
  assert.deepEqual(summarize({ html: 'abc', a: 1 }), { html: '[3 chars]', a: 1 });
});

test('translateHtml upper-cases text but not do-not-translate elements', () => {
  const out = translateHtml('<html><body><p class="x">Hello <span translate="no">keep</span></p></body></html>', DOMParser);
  assert.match(out, /HELLO/);
  assert.match(out, /keep/);
  assert.match(out, /class="x"/);
});

test('stub vendor drives the sample connector end to end through the core job', async () => {
  const env = setup();
  const { ok, connector } = await env.core.getConnector({
    site: 's', connector: 'sample', options: { project: 'demo' },
  });
  assert.equal(ok, true);
  const langs = await connector.getLanguages();
  assert.deepEqual(langs.languages[0], { source: 'en', targets: ['de', 'fr', 'es', 'it', 'ja'] });

  const job = await runJob(env.core);
  assert.equal(job.plan.items[0].op, 'create');
  const status = job.getStatus();
  assert.equal(status.state, 'done');
  assert.deepEqual(status.items.map((i) => [i.target, i.state]), [[TARGET, 'applied']]);
  assert.match(env.store.get(`/o/s${TARGET}`), /HELLO/);
  assert.match(env.store.get(`/o/s${TARGET}`), /npm i/);
  const table = resultsTable({
    entry: {
      org: 'o', site: 's', targets: ['de'], status,
    },
  });
  assert.deepEqual(table.rows[0].cells.map((c) => c.state), ['written']);

  const again = await runJob(env.core);
  assert.equal(again.plan.items[0].op, 'merge');
  assert.equal(again.getStatus().items[0].state, 'unchanged');
  assert.ok(env.logs.some(([kind, d]) => kind === 'egress' && d.stub));
  assert.equal(env.logs.some(([, d]) => JSON.stringify(d).includes('secret')), false);
});

test('a saved job resumes through getJob and finishes on a later update', async () => {
  const env = setup();
  const { job } = await env.core.createJob(intent());
  await job.start();
  await job.update();
  const saved = JSON.parse(JSON.stringify(job.toJSON()));
  const restored = await env.core.getJob(saved);
  assert.equal(restored.ok, true);
  await restored.job.update();
  assert.equal(restored.job.getStatus().state, 'done');
  const other = createLocalizationCore({ org: 'x', fetch: async () => new Response(''), dom: { DOMParser } });
  assert.equal((await other.getJob(saved)).error.code, 'invalid-job');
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

test('isCurrentJob matches on the job id only', () => {
  assert.equal(isCurrentJob({ id: 'a' }, { id: 'a', state: 1 }), true);
  assert.equal(isCurrentJob({ id: 'a' }, { id: 'b' }), false);
  assert.equal(isCurrentJob(null, { id: 'a' }), false);
  assert.equal(isCurrentJob({ id: 'a' }, undefined), false);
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
