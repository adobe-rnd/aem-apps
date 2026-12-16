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
import { BASE, setup } from '../helpers.js';

const PAGE = { body: '<body><main><div><p>Hello</p></div></main></body>' };
const files = { '/o/s/en/a.html': PAGE, '/o/s/en/b.html': PAGE };
const paths = ['/en/a.html', '/en/b.html'];
const hang = () => new Promise(() => {});

function make({ module = {}, capabilities = {} } = {}) {
  const env = setup({ files, deps: { callTimeoutMs: 20 } });
  const calls = [];
  const record = (name, fn) => (input) => {
    calls.push([name, input]);
    return fn(input);
  };
  const connector = async () => {
    const { connector: loaded } = await env.core.loadConnector(BASE);
    const wrapped = Object.fromEntries(Object.entries({
      submit: (input) => ({
        state: { key: input.submissionKey },
        jobs: [{ id: input.submissionKey, targets: input.targets }],
      }),
      status: (input) => ({ state: { ...input.state, polled: true }, items: [] }),
      fetch: (input) => ({ state: input.state, items: [] }),
      ...module,
    }).map(([name, fn]) => [name, record(name, fn)]));
    return {
      ...loaded,
      manifest: { ...loaded.manifest, capabilities: { maxBatchItems: 1, ...capabilities } },
      module: { ...loaded.module, ...wrapped },
    };
  };
  return { env, calls, connector };
}

async function submit(t, extra = {}) {
  const connector = await t.connector();
  return {
    connector,
    ...(await t.env.core.submit({
      connector, options: { k: 1 }, org: 'o', site: 's', paths, sourceLang: 'en', targets: ['de'], title: 'T', ...extra,
    })),
  };
}

const named = (calls, name) => calls.filter(([n]) => n === name).map(([, input]) => input);

test('a submit that times out is reconciled and kept when the vendor has it', async () => {
  let n = 0;
  const t = make({
    module: {
      submit: (input) => {
        n += 1;
        return n === 1 ? hang() : { state: { key: input.submissionKey } };
      },
      reconcile: (input) => ({ state: { key: input.submissionKey, found: true } }),
    },
  });
  const { job, error } = await submit(t, { submitOptions: { projectId: 'p' } });
  assert.equal(error, undefined);
  const [rec] = named(t.calls, 'reconcile');
  assert.deepEqual(rec, {
    options: { k: 1 },
    submitOptions: { projectId: 'p' },
    submissionKey: `${job.submissionKey}-1`,
    items: [{ id: '/en/a.html', path: '/en/a.html' }],
    targets: ['de'],
    site: { org: 'o', site: 's' },
  });
  assert.deepEqual(job.batches.map((b) => b.state), [
    { key: `${job.submissionKey}-1`, found: true },
    { key: `${job.submissionKey}-2` },
  ]);
  assert.deepEqual(job.submitOptions, { projectId: 'p' });
});

test('a timed out submit that the vendor does not have is submitted again under the same key', async () => {
  let n = 0;
  const t = make({
    module: {
      submit: (input) => {
        n += 1;
        return n === 1 ? hang() : { state: { key: input.submissionKey } };
      },
      reconcile: () => ({ notFound: true }),
    },
  });
  const { job, error } = await submit(t);
  assert.equal(error, undefined);
  const keys = named(t.calls, 'submit').map((i) => i.submissionKey);
  assert.deepEqual(keys, [`${job.submissionKey}-1`, `${job.submissionKey}-1`, `${job.submissionKey}-2`]);
  assert.equal(job.batches.length, 2);
  assert.equal(job.batches.some((b) => b.unknown), false);
});

[
  ['the connector has no reconcile', {}],
  ['reconcile fails', { reconcile: () => ({ error: { code: 'vendor-error', message: 'x' } }) }],
  ['reconcile returns neither state nor notFound', { reconcile: () => ({}) }],
  ['the second submit times out too', { reconcile: () => ({ notFound: true }) }],
].forEach(([name, module]) => {
  test(`a timed out submit is kept as unknown and stops the submit when ${name}`, async () => {
    const t = make({ module: { submit: hang, ...module } });
    const { job, error } = await submit(t);
    assert.equal(error.code, 'timeout');
    assert.deepEqual(job.batches, [{ submissionKey: `${job.submissionKey}-1`, ids: ['/en/a.html'], unknown: true }]);
    assert.deepEqual(job.items.map((i) => i.id), ['/en/a.html']);
  });
});

test('a submit that fails for another reason is not reconciled', async () => {
  const t = make({
    module: {
      submit: () => ({ error: { code: 'auth-failed', message: 'no' } }),
      reconcile: () => ({ notFound: true }),
    },
  });
  const res = await submit(t);
  assert.equal(res.error.code, 'auth-failed');
  assert.equal(res.job, undefined);
  assert.equal(named(t.calls, 'reconcile').length, 0);
});

async function unknownJob(t) {
  const connector = await t.connector();
  const { job } = await t.env.core.submit({
    connector, options: {}, org: 'o', site: 's', paths, sourceLang: 'en', targets: ['de'], title: 'T',
  });
  return {
    connector,
    job: {
      ...job,
      batches: [{ submissionKey: `${job.submissionKey}-1`, ids: ['/en/a.html'], unknown: true }, job.batches[1]],
    },
  };
}

test('status reconciles unknown batches first, then polls them', async () => {
  const t = make({ module: { reconcile: (input) => ({ state: { key: input.submissionKey } }) } });
  const { connector, job } = await unknownJob(t);
  const res = await t.env.core.status({ connector, options: {}, job });
  assert.equal(res.error, undefined);
  assert.equal(res.job.batches[0].unknown, undefined);
  assert.deepEqual(res.job.batches.map((b) => b.state.polled), [true, true]);
  assert.equal(res.dropped, undefined);
});

test('status drops an unknown batch the vendor does not have and names its ids', async () => {
  const t = make({ module: { reconcile: () => ({ notFound: true }) } });
  const { connector, job } = await unknownJob(t);
  const res = await t.env.core.status({ connector, options: {}, job });
  assert.deepEqual(res.dropped, ['/en/a.html']);
  assert.deepEqual(res.job.batches.map((b) => b.ids), [['/en/b.html']]);
  assert.deepEqual(res.job.items.map((i) => i.id), ['/en/b.html']);
});

test('status returns the error and keeps the batch unknown when reconcile fails', async () => {
  const t = make({ module: { reconcile: () => ({ error: { code: 'vendor-error', message: 'x' } }) } });
  const { connector, job } = await unknownJob(t);
  const res = await t.env.core.status({ connector, options: {}, job });
  assert.equal(res.error.code, 'vendor-error');
  assert.equal(res.job.batches[0].unknown, true);
  assert.equal(named(t.calls, 'status').length, 0);
});

test('reconcile settles unknown batches without polling', async () => {
  const t = make({ module: { reconcile: () => ({ notFound: true }) } });
  const { connector, job } = await unknownJob(t);
  const res = await t.env.core.reconcile({ connector, options: {}, job });
  assert.deepEqual(res.dropped, ['/en/a.html']);
  assert.equal(named(t.calls, 'status').length, 0);
});

test('fetch skips unknown batches', async () => {
  const t = make();
  const { connector, job } = await unknownJob(t);
  await t.env.core.fetch({
    connector, options: {}, job, lang: 'de',
  });
  assert.deepEqual(named(t.calls, 'fetch').map((i) => i.ids), [['/en/b.html']]);
});

test('cancel needs capabilities.cancel', async () => {
  const t = make({ module: { cancel: (input) => ({ state: input.state }) } });
  const { connector, job } = await submit(t);
  const res = await t.env.core.cancel({ connector, options: {}, job });
  assert.equal(res.error.code, 'unsupported-message');
  assert.equal(named(t.calls, 'cancel').length, 0);
});

test('cancel calls every batch with the language and keeps the new states', async () => {
  const t = make({
    capabilities: { cancel: true },
    module: { cancel: (input) => ({ state: { ...input.state, cancelled: input.lang ?? 'all' } }) },
  });
  const { connector, job } = await submit(t);
  const res = await t.env.core.cancel({
    connector, options: {}, job, lang: 'de',
  });
  assert.equal(res.error, undefined);
  assert.deepEqual(named(t.calls, 'cancel').map((i) => i.lang), ['de', 'de']);
  assert.deepEqual(res.job.batches.map((b) => b.state.cancelled), ['de', 'de']);
  const all = await t.env.core.cancel({ connector, options: {}, job: res.job });
  assert.deepEqual(all.job.batches.map((b) => b.state.cancelled), ['all', 'all']);
});

test('cancel stops at a failed batch and returns the job so far', async () => {
  let n = 0;
  const t = make({
    capabilities: { cancel: true },
    module: {
      cancel: (input) => {
        n += 1;
        return n === 2 ? { error: { code: 'vendor-error', message: 'x' } } : { state: { ...input.state, cancelled: true } };
      },
    },
  });
  const { connector, job } = await submit(t);
  const res = await t.env.core.cancel({ connector, options: {}, job });
  assert.equal(res.error.code, 'vendor-error');
  assert.deepEqual(res.job.batches.map((b) => b.state.cancelled), [true, undefined]);
});

test('cancel reconciles unknown batches first', async () => {
  const t = make({
    capabilities: { cancel: true },
    module: {
      reconcile: (input) => ({ state: { key: input.submissionKey } }),
      cancel: (input) => ({ state: { ...input.state, cancelled: true } }),
    },
  });
  const { connector, job } = await unknownJob(t);
  const res = await t.env.core.cancel({ connector, options: {}, job });
  assert.deepEqual(res.job.batches.map((b) => b.state.cancelled), [true, true]);
});

test('status leaves progress out when reconcile drops every batch', async () => {
  const t = make({ module: { submit: hang, reconcile: () => ({ notFound: true }) } });
  const { connector, job } = await submit(t);
  const res = await t.env.core.status({ connector, options: {}, job });
  assert.deepEqual(res.job.batches, []);
  assert.deepEqual(res.dropped, ['/en/a.html']);
  assert.equal('progress' in res, false);
});
