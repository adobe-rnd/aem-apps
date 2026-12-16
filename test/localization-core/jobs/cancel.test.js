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
import {
  created, item, started, states, stub,
} from './support.js';

const cancelling = { cancel: (input) => ({ state: { ...input.state, cancelled: input.lang ?? 'all' } }) };
const twoLangs = [item('a', 'de'), item('a', 'fr'), item('b', 'de'), item('b', 'fr')];
const langs = { config: { locations: ['/de', '/fr'] } };

test('cancel needs capabilities.cancel', async () => {
  const env = stub({ module: cancelling });
  const { job } = await started(env, [item('a'), item('b')]);
  const res = await job.cancel();
  assert.deepEqual([res.ok, res.error.code], [false, 'unsupported-message']);
  assert.equal(env.named('cancel').length, 0);
  assert.deepEqual(states(job).map(([, s]) => s), ['submitted', 'submitted']);
});

test('cancel calls every batch with the language and cancels only that language', async () => {
  const env = stub({ capabilities: { cancel: true }, module: cancelling });
  const { job } = await started(env, twoLangs, langs);
  assert.deepEqual(await job.cancel({ lang: 'de' }), { ok: true });
  assert.deepEqual(env.named('cancel').map((i) => [i.lang, i.state.key]), [
    ['de', `${job.id}-1`], ['de', `${job.id}-2`],
  ]);
  assert.deepEqual(job.toJSON().submissions.map((s) => s.state.cancelled), ['de', 'de']);
  assert.deepEqual(states(job).map(([, s]) => s), ['cancelled', 'submitted', 'cancelled', 'submitted']);
  assert.equal(job.getStatus().state, 'running');
  assert.deepEqual(await job.cancel(), { ok: true });
  assert.deepEqual(env.named('cancel').slice(2).map((i) => 'lang' in i), [false, false]);
  assert.deepEqual(job.toJSON().submissions.map((s) => s.state.cancelled), ['all', 'all']);
  assert.equal(job.getStatus().state, 'cancelled');
});

test('cancel skips batches without open items for the language', async () => {
  const env = stub({ capabilities: { cancel: true }, module: cancelling });
  const { job } = await started(env, [item('a', 'de'), item('b', 'fr')], langs);
  await job.cancel({ lang: 'fr' });
  assert.deepEqual(env.named('cancel').map((i) => i.state.key), [`${job.id}-2`]);
  assert.deepEqual(states(job).map(([, s]) => s), ['submitted', 'cancelled']);
});

test('cancel returns the first failed batch and still cancels the others', async () => {
  let n = 0;
  const env = stub({
    capabilities: { cancel: true },
    module: {
      cancel: (input) => {
        n += 1;
        return n === 1 ? { error: { code: 'vendor-error', message: 'x' } } : { state: { ...input.state, cancelled: true } };
      },
    },
  });
  const { job } = await started(env, [item('a'), item('b')]);
  const res = await job.cancel();
  assert.deepEqual([res.ok, res.error.code], [false, 'vendor-error']);
  assert.deepEqual(job.toJSON().submissions.map((s) => s.state.cancelled), [undefined, true]);
  assert.deepEqual(states(job).map(([, s]) => s), ['submitted', 'cancelled']);
});

test('cancel reconciles unknown submissions first', async () => {
  const env = stub({
    capabilities: { cancel: true },
    module: { ...cancelling, reconcile: (input) => ({ state: { key: input.submissionKey } }) },
  });
  const { job } = await started(env, [item('a'), item('b')]);
  const saved = job.toJSON();
  saved.submissions[0] = { ...saved.submissions[0], unknown: true };
  delete saved.submissions[0].state;
  const { job: restored } = await env.core.getJob(saved);
  assert.deepEqual(await restored.cancel(), { ok: true });
  assert.equal(env.named('reconcile').length, 1);
  assert.deepEqual(restored.toJSON().submissions.map((s) => s.state.cancelled), ['all', 'all']);
  assert.equal(restored.getStatus().state, 'cancelled');
});

test('cancel fails the items of an unknown submission the vendor does not have', async () => {
  const env = stub({
    capabilities: { cancel: true },
    module: { ...cancelling, reconcile: () => ({ notFound: true }) },
  });
  const { job } = await started(env, [item('a'), item('b')]);
  const saved = job.toJSON();
  saved.submissions[0] = { ...saved.submissions[0], unknown: true };
  const { job: restored } = await env.core.getJob(saved);
  assert.deepEqual(await restored.cancel(), { ok: true });
  assert.equal(env.named('cancel').length, 1);
  const { items } = restored.getStatus();
  assert.deepEqual(items.map((i) => [i.state, i.error?.code]), [['failed', 'not-submitted'], ['cancelled', undefined]]);
});

test('cancel leaves applied items as they are', async () => {
  const env = stub({
    capabilities: { cancel: true },
    module: {
      ...cancelling,
      status: (input) => ({ state: input.state, items: [{ id: '/en/a.html', lang: 'de', status: 'ready' }] }),
      fetch: (input) => ({ state: input.state, items: [{ id: '/en/a.html', lang: 'de', html: '<p>Hallo</p>' }] }),
    },
  });
  const { job } = await started(env, [item('a'), item('b')]);
  await job.update();
  assert.deepEqual(await job.cancel(), { ok: true });
  assert.deepEqual(env.named('cancel').map((i) => i.state.key), [`${job.id}-2`]);
  assert.deepEqual(states(job).map(([, s]) => s), ['applied', 'cancelled']);
  assert.equal(job.getStatus().state, 'done');
});

test('cancel before start marks the items cancelled without calling the vendor', async () => {
  const env = stub();
  const job = await created(env, [item('a'), item('b')]);
  assert.deepEqual(await job.cancel(), { ok: true });
  assert.deepEqual(states(job).map(([, s]) => s), ['cancelled', 'cancelled']);
  assert.equal(job.getStatus().state, 'cancelled');
  assert.equal(env.calls.length, 0);
  assert.equal((await job.start()).error.code, 'invalid-state');
});

test('cancel of one language before start leaves the job startable for the others', async () => {
  const env = stub({ capabilities: { maxBatchItems: 10 } });
  const job = await created(env, twoLangs, langs);
  assert.deepEqual(await job.cancel({ lang: 'fr' }), { ok: true });
  assert.equal(env.calls.length, 0);
  assert.equal(job.getStatus().state, 'planned');
  assert.deepEqual(await job.start(), { ok: true });
  assert.deepEqual(env.named('submit').map((i) => [i.items.map((it) => it.id), i.targets]), [
    [['/en/a.html', '/en/b.html'], ['de']],
  ]);
  assert.deepEqual(states(job).map(([, s]) => s), ['submitted', 'cancelled', 'submitted', 'cancelled']);
});
