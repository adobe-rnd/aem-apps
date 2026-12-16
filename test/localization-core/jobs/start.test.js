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
  PAGE, SHEET, body, counting, created, hang, item, pages, router, started, states, stub,
  vendorFail,
} from './support.js';

const submitOnly = () => router({ '/submit': () => json({ id: 'v1' }) });
const three = [item('a'), item('b'), item('c')];
const batchIds = (env) => env.egressCalls.map((c) => body(c).items.map((i) => i.id));
const utf8 = (value) => new TextEncoder().encode(JSON.stringify(value)).length;

test('start sends the sources with DNT applied and records one submission per batch', async () => {
  const env = setup({ files: pages('a'), vendor: submitOnly() });
  const { job, start } = await started(env, [item('a')], { submitOptions: { projectId: 'p' } });
  assert.deepEqual(start, { ok: true });
  const [sent] = body(env.egressCalls[0]).items;
  assert.deepEqual(
    [sent.id, sent.path, sent.kind, sent.sourceLang],
    ['/en/a.html', '/en/a.html', 'html', 'en'],
  );
  assert.match(sent.html, /<code[^>]*translate="no"/);
  const saved = job.toJSON();
  assert.deepEqual(saved.connector, { id: 'vendor', version: '1.0.0' });
  assert.deepEqual(saved.submissions, [{
    key: `${job.id}-1`,
    sources: ['/en/a.html'],
    targets: ['de'],
    state: { vendorId: 'v1', count: 1 },
    jobs: [{ id: 'v1', targets: ['de'] }],
  }]);
  assert.deepEqual(job.getStatus(), {
    state: 'running',
    items: [{
      key: '/de/a.html', lang: 'de', source: '/en/a.html', target: '/de/a.html', op: 'create', state: 'submitted',
    }],
  });
});

test('start passes title, dueDate, submitOptions and options to the connector submit', async () => {
  const env = stub({ files: pages('a') });
  const job = await created(env, [item('a')], { dueDate: '2026-01-01', submitOptions: { projectId: 'p' } });
  await job.start();
  const [input] = env.named('submit');
  assert.deepEqual(
    [input.title, input.dueDate, input.submitOptions, input.options, input.targets, 'state' in input],
    ['T', '2026-01-01', { projectId: 'p' }, { k: 1 }, ['de'], false],
  );
  assert.equal(input.submissionKey, `${job.id}-1`);
});

test('start sends JSON sheets as html items', async () => {
  const env = setup({ files: { '/o/s/en/data.json': SHEET }, vendor: submitOnly() });
  const { start } = await started(env, [item('data', 'de', 'json')]);
  assert.equal(start.ok, true);
  const [sent] = body(env.egressCalls[0]).items;
  assert.equal(sent.kind, 'html');
  assert.equal(typeof sent.html, 'string');
});

const dntFiles = {
  '/o/s/en/data.json': { body: JSON.stringify({ ':type': 'sheet', data: [{ title: 'Hello', body: 'World' }] }) },
};
const dnt = { dnt: { data: [{ 'dnt-sheet': '/data', 'dnt-columns': 'title' }] } };

async function dntHtml(config) {
  const env = setup({ files: dntFiles, vendor: submitOnly() });
  const { start } = await started(env, [item('data', 'de', 'json')], { config: { dnt, ...config } });
  assert.equal(start.ok, true);
  return body(env.egressCalls[0]).items[0].html;
}

test('DNT rules see the source path below dntRoot', async () => {
  assert.match(await dntHtml({ dntRoot: '/en/' }), /translate="no"/);
  assert.match(await dntHtml({ dntRoot: '/en' }), /translate="no"/);
});

test('DNT rules see the full source path without dntRoot', async () => {
  assert.doesNotMatch(await dntHtml({}), /translate="no"/);
});

test('start groups sources by their set of target languages', async () => {
  const env = setup({ files: pages('a', 'b'), vendor: counting() });
  const items = [item('a', 'de'), item('a', 'fr'), item('b', 'de')];
  const { job } = await started(env, items, { config: { locations: ['/de', '/fr'] } });
  assert.deepEqual(env.egressCalls.map((c) => {
    const sent = body(c);
    return [sent.items.map((i) => i.id), sent.targets];
  }), [[['/en/a.html'], ['de', 'fr']], [['/en/b.html'], ['de']]]);
  assert.deepEqual(job.toJSON().submissions.map((s) => [s.key, s.sources, s.targets]), [
    [`${job.id}-1`, ['/en/a.html'], ['de', 'fr']],
    [`${job.id}-2`, ['/en/b.html'], ['de']],
  ]);
  assert.deepEqual(states(job).map(([, s]) => s), ['submitted', 'submitted', 'submitted']);
});

test('start splits a group into batches by maxBatchItems, one submit call and key each', async () => {
  const env = setup({
    files: pages('a', 'b', 'c'), vendor: counting(), manifest: { capabilities: { maxBatchItems: 2 } },
  });
  const { job } = await started(env, three);
  assert.deepEqual(batchIds(env), [['/en/a.html', '/en/b.html'], ['/en/c.html']]);
  assert.deepEqual(job.toJSON().submissions.map((s) => [s.key, s.sources, s.state.vendorId]), [
    [`${job.id}-1`, ['/en/a.html', '/en/b.html'], 'v1'],
    [`${job.id}-2`, ['/en/c.html'], 'v2'],
  ]);
});

async function batchesUnder(files, names, maxBatchBytes) {
  const env = setup({
    files, vendor: counting(), manifest: { capabilities: { maxBatchItems: 10, maxBatchBytes } },
  });
  const { start } = await started(env, names.map((n) => item(n)));
  return { env, start, sizes: batchIds(env).map((ids) => ids.length) };
}

test('maxBatchBytes counts the UTF-8 JSON array of the batch items', async () => {
  const files = pages('a', 'b', 'c');
  const { env } = await batchesUnder(files, ['a', 'b', 'c'], 1000000);
  const [items] = env.egressCalls.map((c) => body(c).items);
  const two = utf8(items.slice(0, 2));
  const fits = await batchesUnder(files, ['a', 'b', 'c'], two);
  assert.deepEqual(fits.sizes, [2, 1]);
  fits.env.egressCalls.forEach((c) => assert.ok(utf8(body(c).items) <= two));
  assert.deepEqual((await batchesUnder(files, ['a', 'b', 'c'], two - 1)).sizes, [1, 1, 1]);
});

test('maxBatchBytes counts multibyte content as UTF-8 bytes', async () => {
  const page = { body: `<body><main><div><p>${'é'.repeat(100)}</p></div></main></body>` };
  const files = { '/o/s/en/a.html': page, '/o/s/en/b.html': page };
  const { env } = await batchesUnder(files, ['a', 'b'], 1000000);
  const { items } = body(env.egressCalls[0]);
  const limit = utf8(items) - 1;
  assert.ok(JSON.stringify(items).length <= limit);
  assert.deepEqual((await batchesUnder(files, ['a', 'b'], limit)).sizes, [1, 1]);
});

test('start refuses an item over maxBatchBytes before sending anything', async () => {
  const { env, start } = await batchesUnder(pages('a', 'b', 'c'), ['a', 'b', 'c'], 10);
  assert.deepEqual([start.ok, start.error.code], [false, 'payload-too-large']);
  assert.equal(env.egressCalls.length, 0);
});

test('a job whose first batch fails stays planned and can be started again', async () => {
  let fail = true;
  const env = setup({
    files: pages('a'),
    vendor: router({ '/submit': () => (fail ? vendorFail() : json({ id: 'v1' })) }),
  });
  const { job, start } = await started(env, [item('a')]);
  assert.deepEqual([start.ok, start.error.code], [false, 'vendor-error']);
  assert.equal(job.getStatus().state, 'planned');
  assert.deepEqual(job.toJSON().submissions, []);
  fail = false;
  assert.deepEqual(await job.start(), { ok: true });
  assert.equal(job.getStatus().state, 'running');
});

test('a failed batch stops the rest: earlier batches are kept, unsent items fail', async () => {
  let n = 0;
  const env = setup({
    files: pages('a', 'b', 'c'),
    manifest: { capabilities: { maxBatchItems: 1 } },
    vendor: router({
      '/submit': () => {
        n += 1;
        return n === 2 ? vendorFail() : json({ id: `v${n}` });
      },
    }),
  });
  const { job, start } = await started(env, three);
  assert.deepEqual([start.ok, start.error.code], [false, 'vendor-error']);
  assert.equal(n, 2);
  assert.deepEqual(job.toJSON().submissions.map((s) => s.sources), [['/en/a.html']]);
  const { items } = job.getStatus();
  assert.deepEqual(items.map((i) => [i.state, i.error?.code]), [
    ['submitted', undefined], ['failed', 'vendor-error'], ['failed', 'vendor-error'],
  ]);
  assert.equal(job.getStatus().state, 'running');
  assert.equal((await job.start()).error.code, 'invalid-state');
});

test('start refuses a job that was already started', async () => {
  const env = setup({ files: pages('a'), vendor: submitOnly() });
  const { job } = await started(env, [item('a')]);
  const again = await job.start();
  assert.deepEqual([again.ok, again.error.code], [false, 'invalid-state']);
  assert.equal(env.egressCalls.length, 1);
});

test('start passes a connector load failure through and keeps the job planned', async () => {
  const env = setup({ files: pages('a'), deps: { loadConnector: async () => { throw new Error('gone'); } } });
  const { job, start } = await started(env, [item('a')]);
  assert.deepEqual([start.ok, start.error.code], [false, 'not-found']);
  assert.equal(job.getStatus().state, 'planned');
});

test('start passes a DA error on the source read through', async () => {
  const env = setup({ files: pages('a'), vendor: submitOnly() });
  const job = await created(env, [item('a')]);
  env.da.store.delete('/o/s/en/a.html');
  const res = await job.start();
  assert.deepEqual([res.ok, res.error.code, res.error.status], [false, 'da-error', 404]);
  assert.equal(env.egressCalls.length, 0);
});

test('a submit that times out is reconciled and kept when the vendor has it', async () => {
  let n = 0;
  const env = stub({
    module: {
      submit: (input) => {
        n += 1;
        return n === 1 ? hang() : { state: { key: input.submissionKey } };
      },
      reconcile: (input) => ({ state: { key: input.submissionKey, found: true } }),
    },
  });
  const { job, start } = await started(env, [item('a'), item('b')], { submitOptions: { projectId: 'p' } });
  assert.deepEqual(start, { ok: true });
  assert.deepEqual(env.named('reconcile'), [{
    options: { k: 1 },
    submitOptions: { projectId: 'p' },
    submissionKey: `${job.id}-1`,
    items: [{ id: '/en/a.html', path: '/en/a.html' }],
    targets: ['de'],
    site: { org: 'o', site: 's' },
  }]);
  assert.deepEqual(job.toJSON().submissions.map((s) => s.state), [
    { key: `${job.id}-1`, found: true },
    { key: `${job.id}-2` },
  ]);
  assert.deepEqual(states(job).map(([, s]) => s), ['submitted', 'submitted']);
});

test('a timed out submit that the vendor does not have is sent once more under the same key', async () => {
  let n = 0;
  const env = stub({
    module: {
      submit: (input) => {
        n += 1;
        return n === 1 ? hang() : { state: { key: input.submissionKey } };
      },
      reconcile: () => ({ notFound: true }),
    },
  });
  const { job, start } = await started(env, [item('a'), item('b')]);
  assert.deepEqual(start, { ok: true });
  assert.deepEqual(env.named('submit').map((i) => i.submissionKey), [`${job.id}-1`, `${job.id}-1`, `${job.id}-2`]);
  assert.equal(job.toJSON().submissions.some((s) => s.unknown), false);
});

[
  ['the connector has no reconcile', {}],
  ['reconcile fails', { reconcile: () => ({ error: { code: 'vendor-error', message: 'x' } }) }],
  ['reconcile returns neither state nor notFound', { reconcile: () => ({}) }],
  ['the second submit times out too', { reconcile: () => ({ notFound: true }) }],
].forEach(([name, module]) => {
  test(`a timed out submit is kept as unknown and stops the rest when ${name}`, async () => {
    const env = stub({ module: { submit: hang, ...module } });
    const { job, start } = await started(env, [item('a'), item('b')]);
    assert.deepEqual([start.ok, start.error.code], [false, 'timeout']);
    assert.deepEqual(job.toJSON().submissions, [{
      key: `${job.id}-1`, sources: ['/en/a.html'], targets: ['de'], unknown: true,
    }]);
    const { items } = job.getStatus();
    assert.deepEqual(items.map((i) => [i.state, i.error?.code]), [['submitted', undefined], ['failed', 'timeout']]);
  });
});

test('a submit that fails for another reason is not reconciled', async () => {
  const env = stub({
    module: {
      submit: () => ({ error: { code: 'auth-failed', message: 'no' } }),
      reconcile: () => ({ notFound: true }),
    },
  });
  const { job, start } = await started(env, [item('a'), item('b')]);
  assert.deepEqual([start.ok, start.error.code], [false, 'auth-failed']);
  assert.equal(env.named('reconcile').length, 0);
  assert.equal(job.getStatus().state, 'planned');
});

test('start reads the sources once more and sends the plan as it was read', async () => {
  const env = setup({ files: { '/o/s/en/a.html': PAGE }, vendor: submitOnly() });
  const job = await created(env, [item('a')]);
  const reads = env.da.calls.length;
  await job.start();
  assert.equal(env.da.calls.slice(reads).filter((c) => c.path === '/o/s/en/a.html').length, 1);
});
