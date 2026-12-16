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
import { setup, json } from '../helpers.js';
import {
  SHEET, body, counting, created, item, pages, sentTo, started, states, stub, vendorFail,
} from './support.js';

const TRANSLATED = '<body><header></header><main><div><p>Hallo <code translate="no">npm i</code></p></div></main><footer></footer></body>';
const ready = (id, lang = 'de') => ({ id, lang, status: 'ready' });
const busy = (id, lang = 'de') => ({ id, lang, status: 'in-progress' });

function vendor({ status = {}, fetch } = {}) {
  return counting({
    '/status': (req) => {
      const answer = status[body(req).id] ?? { items: [] };
      return typeof answer === 'function' ? answer() : json(answer);
    },
    '/fetch': (req) => {
      const asked = body(req);
      const items = fetch
        ? fetch(asked)
        : asked.ids.map((id) => ({ id, lang: asked.lang, html: TRANSLATED }));
      return json({ items });
    },
  });
}

async function run(options, items, extra) {
  const { capabilities, files = pages('a', 'b', 'c'), ...rest } = options;
  const env = setup({
    files, vendor: vendor(rest), manifest: capabilities && { capabilities },
  });
  const { job, start } = await started(env, items, extra);
  assert.equal(start.ok, true);
  return { env, job };
}

const three = [item('a'), item('b'), item('c')];
const fetched = (env) => sentTo(env, '/fetch').map((f) => [f.id, f.lang, f.ids]);
const polled = (env) => sentTo(env, '/status').map((s) => s.id);

test('update polls every open batch and weights progress by its items', async () => {
  const status = {
    v1: { items: [busy('/en/a.html'), busy('/en/b.html')], progress: 0.5 },
    v2: { items: [busy('/en/c.html')], progress: 0.25 },
  };
  const { env, job } = await run({ status, capabilities: { maxBatchItems: 2 } }, three);
  assert.deepEqual(await job.update(), { ok: true });
  assert.deepEqual(polled(env), ['v1', 'v2']);
  const view = job.getStatus();
  assert.equal(view.progress, (2 * 0.5 + 1 * 0.25) / 3);
  assert.deepEqual(view.items.map((i) => [i.state, i.vendorStatus]), [
    ['translating', 'in-progress'], ['translating', 'in-progress'], ['translating', 'in-progress'],
  ]);
  assert.deepEqual(job.toJSON().submissions.map((s) => s.state.polled), [true, true]);
});

test('update polls only the batches that still have open items', async () => {
  const status = {
    v1: { items: [busy('/en/a.html'), busy('/en/b.html')], progress: 0.5 },
    v2: { items: [ready('/en/c.html')], progress: 1 },
  };
  const { env, job } = await run({ status, capabilities: { maxBatchItems: 2 } }, three);
  await job.update();
  assert.deepEqual(states(job).map(([, s]) => s), ['translating', 'translating', 'applied']);
  env.egressCalls.length = 0;
  await job.update();
  assert.deepEqual(polled(env), ['v1']);
  assert.equal(job.getStatus().progress, 0.5);
});

test('update leaves progress out when a batch reports none', async () => {
  const status = { v1: { items: [], progress: 1 }, v2: { items: [] } };
  const { job } = await run({ status, capabilities: { maxBatchItems: 2 } }, three);
  await job.update();
  assert.equal('progress' in job.getStatus(), false);
});

test('update fetches only ready items, from their own batch, per language', async () => {
  const status = {
    v1: { items: [busy('/en/a.html'), ready('/en/b.html')] },
    v2: { items: [ready('/en/c.html')] },
  };
  const { env, job } = await run({ status, capabilities: { maxBatchItems: 2 } }, three);
  await job.update();
  assert.deepEqual(fetched(env), [['v1', 'de', ['/en/b.html']], ['v2', 'de', ['/en/c.html']]]);
  assert.deepEqual(job.toJSON().submissions.map((s) => s.state.fetched), [true, true]);
  status.v1 = { items: [ready('/en/a.html')] };
  env.egressCalls.length = 0;
  await job.update();
  assert.deepEqual(fetched(env), [['v1', 'de', ['/en/a.html']]]);
  assert.equal(job.getStatus().state, 'done');
});

test('update fetches each language of a batch on its own', async () => {
  const status = { v1: { items: [ready('/en/a.html', 'de'), ready('/en/a.html', 'fr')] } };
  const items = [item('a', 'de'), item('a', 'fr')];
  const { env, job } = await run({ status }, items, { config: { locations: ['/de', '/fr'] } });
  await job.update();
  assert.deepEqual(fetched(env), [['v1', 'de', ['/en/a.html']], ['v1', 'fr', ['/en/a.html']]]);
  assert.deepEqual(states(job), [['/de/a.html', 'applied'], ['/fr/a.html', 'applied']]);
  assert.match(env.da.store.get('/o/s/fr/a.html').body, /Hallo/);
});

test('update maps vendor statuses onto items', async () => {
  const status = {
    v1: {
      items: [
        { id: '/en/a.html', lang: 'de', status: 'queued' },
        { id: '/en/b.html', lang: 'de', status: 'failed' },
        { id: '/en/c.html', lang: 'de', status: 'cancelled' },
      ],
    },
  };
  const { job } = await run({ status }, three);
  await job.update();
  assert.deepEqual(job.getStatus().items.map((i) => [i.state, i.vendorStatus]), [
    ['translating', 'queued'], ['failed', 'failed'], ['cancelled', 'cancelled'],
  ]);
  assert.equal(job.getStatus().state, 'running');
});

test('fetched items that were not asked for are ignored and logged', async () => {
  const status = { v1: { items: [ready('/en/a.html'), busy('/en/b.html')] } };
  const fetch = () => [
    { id: '/en/b.html', lang: 'de', html: '<p>x</p>' },
    { id: '/en/a.html', lang: 'fr', html: '<p>x</p>' },
    { id: '/en/other.html', lang: 'de', html: '<p>x</p>' },
  ];
  const { env, job } = await run({ status, fetch }, [item('a'), item('b')]);
  assert.deepEqual(await job.update(), { ok: true });
  assert.deepEqual(states(job).map(([, s]) => s), ['ready', 'translating']);
  assert.equal(env.logs.filter(([level]) => level === 'warn').length, 3);
  assert.equal(env.da.store.has('/o/s/de/a.html'), false);
});

test('an item a batch returns for another batch is ignored', async () => {
  const status = { v1: { items: [ready('/en/a.html')] }, v2: { items: [ready('/en/c.html')] } };
  const fetch = (asked) => (asked.id === 'v1' ? [{ id: '/en/c.html', lang: 'de', html: '<p>x</p>' }] : []);
  const { job } = await run({ status, fetch, capabilities: { maxBatchItems: 2 } }, three);
  await job.update();
  assert.deepEqual(states(job).map(([, s]) => s), ['ready', 'submitted', 'ready']);
});

test('download items fail with unsupported-message', async () => {
  const status = { v1: { items: [ready('/en/a.html')] } };
  const fetch = () => [{
    id: '/en/a.html', lang: 'de', url: 'https://a.cdn.vendor.test/f.zip', contentType: 'application/zip',
  }];
  const { env, job } = await run({ status, fetch }, [item('a')]);
  await job.update();
  const [row] = job.getStatus().items;
  assert.deepEqual([row.state, row.error.code], ['failed', 'unsupported-message']);
  assert.equal(env.da.store.has('/o/s/de/a.html'), false);
  assert.equal(job.getStatus().state, 'done-with-issues');
});

test('fetched HTML loses its DNT markup and is merged into a new page', async () => {
  const { env, job } = await run({ status: { v1: { items: [ready('/en/a.html')] } } }, [item('a')]);
  await job.update();
  assert.equal(env.mergeCalls.length, 1);
  const [call] = env.mergeCalls;
  assert.deepEqual([call.target, call.path], [null, '/o/s/de/a.html']);
  assert.match(call.source, /Hallo/);
  assert.doesNotMatch(call.source, /translate="no"/);
  assert.deepEqual(env.da.store.get('/o/s/de/a.html'), { body: call.source, type: 'text/html' });
});

test('fetched HTML is merged into an existing page', async () => {
  const files = { ...pages('a'), '/o/s/de/a.html': { body: '<p>old</p>' } };
  const { env, job } = await run({ files, status: { v1: { items: [ready('/en/a.html')] } } }, [item('a')]);
  assert.equal(job.plan.items[0].op, 'merge');
  await job.update();
  assert.equal(env.mergeCalls[0].target, '<p>old</p>');
  assert.match(env.da.store.get('/o/s/de/a.html').body, /Hallo/);
  assert.deepEqual(states(job), [['/de/a.html', 'applied']]);
});

async function mergedWith(applyCopy) {
  const env = setup({
    files: pages('a'),
    vendor: vendor({ status: { v1: { items: [ready('/en/a.html')] } } }),
    deps: { merge: { applyCopy } },
  });
  const { job } = await started(env, [item('a')]);
  await job.update();
  return { env, row: job.getStatus().items[0] };
}

test('a merge with nothing to save leaves the item unchanged with its report', async () => {
  const report = { outcome: 'unchanged' };
  const { env, row } = await mergedWith(async () => ({ html: null, report }));
  assert.deepEqual([row.state, row.report], ['unchanged', report]);
  assert.equal(env.da.store.has('/o/s/de/a.html'), false);
});

[
  ['returns no page', async () => ({})],
  ['throws', async () => { throw new Error('bad page'); }],
].forEach(([name, applyCopy]) => {
  test(`an item fails with merge-error when the merge ${name}`, async () => {
    const { env, row } = await mergedWith(applyCopy);
    assert.deepEqual([row.state, row.error.code], ['failed', 'merge-error']);
    assert.equal(env.da.store.has('/o/s/de/a.html'), false);
  });
});

test('an HTML item fails with merge-error without merge.applyCopy', async () => {
  const { row } = await mergedWith(undefined);
  assert.deepEqual([row.state, row.error.code], ['failed', 'merge-error']);
});

async function jsonJob(env) {
  const { job } = await started(env, [item('data', 'de', 'json')]);
  await job.update();
  return job;
}

test('a JSON item replaces its target without merging, and an equal one stays unchanged', async () => {
  const files = { '/o/s/en/data.json': SHEET, '/o/s/de/data.json': { body: '{"old":1}' } };
  const fetch = (asked) => asked.ids.map((id) => ({ id, lang: 'de', html: JSON.stringify(JSON.parse(SHEET.body)) }));
  const status = { v1: { items: [ready('/en/data.json')] }, v2: { items: [ready('/en/data.json')] } };
  const env = setup({ files, vendor: vendor({ status, fetch }) });
  const first = await jsonJob(env);
  assert.equal(first.plan.items[0].op, 'replace');
  assert.equal(env.mergeCalls.length, 0);
  const written = env.da.store.get('/o/s/de/data.json');
  assert.equal(written.type, 'application/json');
  assert.notEqual(written.body, '{"old":1}');
  assert.deepEqual(states(first), [['/de/data.json', 'applied']]);
  const puts = env.da.calls.filter((c) => c.method === 'PUT').length;
  const second = await jsonJob(env);
  assert.deepEqual(states(second), [['/de/data.json', 'unchanged']]);
  assert.equal(env.da.calls.filter((c) => c.method === 'PUT').length, puts);
});

test('a DA error on write keeps the item ready, and the next update writes it', async () => {
  let failPut = true;
  const base = setup({ files: pages('a') });
  const env = setup({
    files: pages('a'),
    vendor: vendor({ status: { v1: { items: [ready('/en/a.html')] } } }),
    deps: {
      fetch: async (url, init = {}) => (init.method === 'PUT' && failPut
        ? new Response('', { status: 503 })
        : base.da.fetch(url, init)),
    },
  });
  const { job } = await started(env, [item('a')]);
  await job.update();
  const [row] = job.getStatus().items;
  assert.deepEqual([row.state, row.error.code], ['ready', 'da-error']);
  failPut = false;
  await job.update();
  assert.deepEqual(states(job), [['/de/a.html', 'applied']]);
  assert.equal(job.getStatus().items[0].error, undefined);
  assert.match(base.da.store.get('/o/s/de/a.html').body, /Hallo/);
});

test('a DA error reading the target keeps the item ready without merging', async () => {
  let failRead = false;
  const base = setup({ files: pages('a') });
  const env = setup({
    files: pages('a'),
    vendor: vendor({ status: { v1: { items: [ready('/en/a.html')] } } }),
    deps: {
      fetch: async (url, init = {}) => (failRead && url.includes('/de/')
        ? new Response('', { status: 500 })
        : base.da.fetch(url, init)),
    },
  });
  const { job } = await started(env, [item('a')]);
  failRead = true;
  await job.update();
  const [row] = job.getStatus().items;
  assert.deepEqual([row.state, row.error.code, row.error.status], ['ready', 'da-error', 500]);
  assert.equal(env.mergeCalls.length, 0);
});

[
  ['not an array', { items: {} }],
  ['missing', {}],
].forEach(([name, answer]) => {
  test(`update refuses status and fetch items that are ${name}`, async () => {
    const bad = await run({ status: { v1: answer } }, [item('a')]);
    const res = await bad.job.update();
    assert.deepEqual([res.ok, res.error.code], [false, 'vendor-error']);
    const fetch = () => answer.items;
    const env = setup({
      files: pages('a'),
      vendor: counting({
        '/status': () => json({ items: [ready('/en/a.html')] }),
        '/fetch': () => json(fetch() === undefined ? {} : { items: fetch() }),
      }),
    });
    const { job } = await started(env, [item('a')]);
    const fetchRes = await job.update();
    assert.deepEqual([fetchRes.ok, fetchRes.error.code], [false, 'vendor-error']);
    assert.deepEqual(states(job), [['/de/a.html', 'ready']]);
  });
});

test('a failed status batch returns its error and the other batches are still polled', async () => {
  const status = { v1: { items: [busy('/en/a.html')] }, v2: () => vendorFail() };
  const { env, job } = await run({ status, capabilities: { maxBatchItems: 2 } }, three);
  const res = await job.update();
  assert.deepEqual([res.ok, res.error.code], [false, 'vendor-error']);
  assert.deepEqual(polled(env), ['v1', 'v2']);
  assert.deepEqual(job.toJSON().submissions.map((s) => s.state.polled), [true, undefined]);
  assert.deepEqual(states(job).map(([, s]) => s), ['translating', 'submitted', 'submitted']);
});

test('update keeps the submission state when the connector returns none', async () => {
  const env = stub({ files: pages('a'), module: { status: () => ({ items: [] }) } });
  const { job } = await started(env, [item('a')]);
  const before = job.toJSON().submissions;
  assert.deepEqual(await job.update(), { ok: true });
  assert.deepEqual(job.toJSON().submissions, before);
});

test('update refuses a job that was not started and does nothing on a finished job', async () => {
  const env = setup({ files: pages('a'), vendor: vendor({ status: { v1: { items: [ready('/en/a.html')] } } }) });
  const job = await created(env, [item('a')]);
  const early = await job.update();
  assert.deepEqual([early.ok, early.error.code], [false, 'invalid-state']);
  await job.start();
  await job.update();
  const calls = env.egressCalls.length;
  assert.deepEqual(await job.update(), { ok: true });
  assert.equal(env.egressCalls.length, calls);
});

test('vendor state never reaches the log', async () => {
  const secret = 'SECRET-TOKEN';
  const env = stub({
    files: pages('a'),
    module: {
      submit: () => ({ state: { secret } }),
      status: (input) => ({ state: input.state, items: [ready('/en/a.html')] }),
      fetch: (input) => ({ state: input.state, items: [{ id: '/en/other.html', lang: 'de', html: '<p>x</p>' }] }),
    },
  });
  const { job } = await started(env, [item('a')]);
  await job.update();
  assert.ok(env.logs.length > 0);
  assert.doesNotMatch(JSON.stringify(env.logs), new RegExp(secret));
  assert.doesNotMatch(JSON.stringify(job.getStatus()), new RegExp(secret));
});

async function withUnknownFirst(env) {
  const { job } = await started(env, [item('a'), item('b')]);
  const saved = job.toJSON();
  const [first] = saved.submissions;
  saved.submissions[0] = {
    key: first.key, sources: first.sources, targets: first.targets, unknown: true,
  };
  const restored = await env.core.getJob(saved);
  assert.equal(restored.ok, true);
  return restored.job;
}

test('update reconciles unknown submissions first, then polls them', async () => {
  const env = stub({ module: { reconcile: (input) => ({ state: { key: input.submissionKey } }) } });
  const job = await withUnknownFirst(env);
  assert.deepEqual(await job.update(), { ok: true });
  assert.deepEqual(env.named('reconcile').map((i) => i.submissionKey), [`${job.id}-1`]);
  const { submissions } = job.toJSON();
  assert.equal(submissions[0].unknown, undefined);
  assert.deepEqual(submissions.map((s) => s.state.polled), [true, true]);
});

test('update fails the items of an unknown submission the vendor does not have', async () => {
  const env = stub({ module: { reconcile: () => ({ notFound: true }) } });
  const job = await withUnknownFirst(env);
  assert.deepEqual(await job.update(), { ok: true });
  const { items } = job.getStatus();
  assert.deepEqual(items.map((i) => [i.state, i.error?.code]), [['failed', 'not-submitted'], ['submitted', undefined]]);
  assert.deepEqual(job.toJSON().submissions.map((s) => s.sources), [['/en/b.html']]);
  assert.equal(env.named('status').length, 1);
});

test('update keeps an unknown submission when reconcile fails and skips it for polling and fetch', async () => {
  const env = stub({
    module: {
      reconcile: () => ({ error: { code: 'vendor-error', message: 'x' } }),
      status: (input) => ({ state: input.state, items: [ready('/en/a.html'), ready('/en/b.html')] }),
      fetch: (input) => ({ state: input.state, items: [] }),
    },
  });
  const job = await withUnknownFirst(env);
  const res = await job.update();
  assert.deepEqual([res.ok, res.error.code], [false, 'vendor-error']);
  assert.equal(job.toJSON().submissions[0].unknown, true);
  assert.equal(env.named('status').length, 1);
  assert.deepEqual(env.named('fetch').map((i) => i.ids), [['/en/b.html']]);
  assert.deepEqual(states(job).map(([, s]) => s), ['submitted', 'ready']);
});

test('update leaves progress out when reconcile drops every submission', async () => {
  const env = stub({
    files: pages('a'),
    module: { submit: () => new Promise(() => {}), reconcile: () => ({ notFound: true }) },
  });
  const { job, start } = await started(env, [item('a')]);
  assert.equal(start.error.code, 'timeout');
  assert.equal(job.toJSON().submissions[0].unknown, true);
  assert.deepEqual(await job.update(), { ok: true });
  assert.deepEqual(job.toJSON().submissions, []);
  const view = job.getStatus();
  assert.equal('progress' in view, false);
  assert.deepEqual([view.state, view.items[0].error.code], ['done-with-issues', 'not-submitted']);
});

test('update weights progress by planned items, so languages per source count', async () => {
  const status = {
    v1: { items: [busy('/en/a.html'), busy('/en/a.html', 'fr')], progress: 0 },
    v2: { items: [busy('/en/b.html')], progress: 1 },
  };
  const { job } = await run({ status }, [item('a'), item('a', 'fr'), item('b')]);
  await job.update();
  assert.equal(job.getStatus().progress, 1 / 3);
});

test('update writes a target once when the vendor returns the same item twice', async () => {
  const twice = (asked) => [asked.ids[0], asked.ids[0]]
    .map((id) => ({ id, lang: asked.lang, html: TRANSLATED }));
  const status = { v1: { items: [ready('/en/a.html')] } };
  const create = await run({ status, fetch: twice }, [item('a')]);
  await create.job.update();
  assert.deepEqual(states(create.job), [['/de/a.html', 'applied']]);
  assert.equal(create.env.da.calls.filter((c) => c.method === 'PUT').length, 1);
  const files = { ...pages('a'), '/o/s/de/a.html': { body: '<body></body>' } };
  const merge = await run({ status, fetch: twice, files }, [item('a')]);
  await merge.job.update();
  assert.deepEqual(states(merge.job), [['/de/a.html', 'applied']]);
  assert.equal(merge.env.mergeCalls.length, 1);
});
