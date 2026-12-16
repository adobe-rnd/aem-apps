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
  counting, created, intent, item, pages, started, states, stub,
} from './support.js';

async function saved() {
  const env = stub();
  const { job } = await started(env, [item('a'), item('b')]);
  return { env, record: job.toJSON() };
}

test('getJob restores a saved job that carries on where it stopped', async () => {
  const { env, record } = await saved();
  const res = await env.core.getJob(JSON.parse(JSON.stringify(record)));
  assert.equal(res.ok, true);
  assert.equal(res.job.id, record.id);
  assert.deepEqual(res.job.plan, record.plan);
  assert.deepEqual(res.job.toJSON(), record);
  assert.deepEqual(await res.job.update(), { ok: true });
  assert.deepEqual(env.named('status').map((i) => i.state.key), [`${record.id}-1`, `${record.id}-2`]);
});

test('toJSON returns a copy that later calls do not change', async () => {
  const env = stub();
  const job = await created(env, [item('a')]);
  const before = job.toJSON();
  before.items[0].state = 'applied';
  job.plan.items[0].op = 'merge';
  await job.start();
  assert.deepEqual(states(job), [['/de/a.html', 'submitted']]);
  assert.equal(job.plan.items[0].op, 'create');
  assert.equal(before.state, 'planned');
});

[
  ['nothing', () => null],
  ['another org', (r) => ({ ...r, org: 'other' })],
  ['another version', (r) => ({ ...r, version: 2 })],
  ['no id', (r) => ({ ...r, id: '' })],
  ['an unknown job state', (r) => ({ ...r, state: 'paused' })],
  ['an invalid intent', (r) => ({ ...r, intent: { ...r.intent, action: 'publish' } })],
  ['fewer items than its plan', (r) => ({ ...r, items: r.items.slice(1) })],
  ['items in another order than its plan', (r) => ({ ...r, items: [...r.items].reverse() })],
  ['an unknown item state', (r) => ({ ...r, items: r.items.map((i) => ({ ...i, state: 'lost' })) })],
  ['no plan', (r) => ({ ...r, plan: undefined })],
  ['invalid submissions', (r) => ({ ...r, submissions: [{ key: 1, sources: [] }] })],
  ['a null submission', (r) => ({ ...r, submissions: [null] })],
  ['a submission without targets', (r) => ({ ...r, submissions: r.submissions.map(({ targets, ...s }) => s) })],
  ['a null plan', (r) => ({ ...r, plan: null })],
  ['a null plan item', (r) => ({ ...r, plan: { ...r.plan, items: [null, r.plan.items[1]] } })],
  ['a null item', (r) => ({ ...r, items: [null, r.items[1]] })],
  ['a plan item without a source', (r) => ({ ...r, plan: { ...r.plan, items: r.plan.items.map(({ source, ...p }) => p) } })],
  ['a plan item with an unknown op', (r) => ({ ...r, plan: { ...r.plan, items: r.plan.items.map((p) => ({ ...p, op: 'delete' })) } })],
  ['an invalid connector', (r) => ({ ...r, connector: { id: 'vendor' } })],
  ['submissions but no connector', (r) => ({ ...r, connector: undefined })],
  ['submissions sent with another connector', (r) => ({ ...r, connector: { id: 'other', version: '1.0.0' } })],
  ['a null intent item', (r) => ({ ...r, intent: { ...r.intent, items: [null] } })],
  ['submitted items but no submissions', (r) => ({ ...r, submissions: [] })],
  ['a submission for a source it did not plan', (r) => ({ ...r, submissions: r.submissions.map((s, i) => (i ? s : { ...s, sources: ['/en/x.html'] })) })],
  ['a submission for a language it did not plan', (r) => ({ ...r, submissions: r.submissions.map((s) => ({ ...s, targets: ['fr'] })) })],
  ['one source in two submissions', (r) => ({ ...r, submissions: [...r.submissions, { ...r.submissions[0], key: 'again' }] })],
  ['a plan that does not match its intent', (r) => ({ ...r, intent: { ...r.intent, items: [...r.intent.items].reverse() } })],
  ['a job state its items do not have', (r) => ({ ...r, state: 'done' })],
].forEach(([name, change]) => {
  test(`getJob refuses a record with ${name} as invalid-job`, async () => {
    const { env, record } = await saved();
    const res = await env.core.getJob(change(record));
    assert.deepEqual([res.ok, res.error.code, res.job], [false, 'invalid-job', undefined]);
  });
});

test('a job started with another connector version is refused as connector-changed', async () => {
  const { record } = await saved();
  const upgraded = setup({ files: pages('a', 'b'), module: {}, manifest: { version: '2.0.0' } });
  const { job } = await upgraded.core.getJob(record);
  const res = await job.update();
  assert.deepEqual([res.ok, res.error.code], [false, 'connector-changed']);
  assert.equal(upgraded.egressCalls.length, 0);
});

test('a second call on the same handle while one runs is refused as busy', async () => {
  const env = stub({
    capabilities: { cancel: true },
    module: { cancel: (input) => ({ state: input.state }) },
  });
  const job = await created(env, [item('a')]);
  const [first, second] = await Promise.all([job.start(), job.start()]);
  assert.deepEqual(first, { ok: true });
  assert.deepEqual([second.ok, second.error.code], [false, 'busy']);
  const [update, cancel] = await Promise.all([job.update(), job.cancel()]);
  assert.deepEqual(update, { ok: true });
  assert.deepEqual([cancel.ok, cancel.error.code], [false, 'busy']);
  assert.equal(env.named('submit').length, 1);
  assert.deepEqual(await job.cancel(), { ok: true });
});

test('handle methods turn unexpected failures into internal-error instead of throwing', async () => {
  const env = setup({
    files: pages('a'),
    vendor: counting({
      '/status': () => json({ items: [{ id: '/en/a.html', lang: 'de', status: 'ready' }] }),
      '/fetch': () => json({ items: [{ id: '/en/other.html', lang: 'de', html: '<p>x</p>' }] }),
    }),
    deps: { log: { warn: () => { throw new Error('log down'); } } },
  });
  const { job } = await started(env, [item('a')]);
  const res = await job.update();
  assert.deepEqual([res.ok, res.error.code], [false, 'internal-error']);
  assert.match(res.error.message, /log down/);
  assert.equal(job.getStatus().state, 'running');
  assert.deepEqual(await job.update(), res);
});

test('job calls send the job locations as the egress scope, config calls send none', async () => {
  const env = setup({
    files: pages('a'),
    vendor: counting({
      '/languages': () => json({ pairs: [] }),
      '/status': () => json({ items: [{ id: '/en/a.html', lang: 'de', status: 'ready' }] }),
      '/fetch': () => json({ items: [] }),
    }),
  });
  const { connector } = await env.core.getConnector({ site: 's', connector: 'vendor' });
  await connector.getLanguages();
  const { job } = await started(env, [item('a')], { config: { locations: ['/de', '/fr'] } });
  await job.update();
  assert.deepEqual(env.egressCalls.map((c) => c.scope), [
    { org: 'o', site: 's', locations: [] },
    { org: 'o', site: 's', locations: ['/de', '/fr'] },
    { org: 'o', site: 's', locations: ['/de', '/fr'] },
    { org: 'o', site: 's', locations: ['/de', '/fr'] },
  ]);
});

test('a job without locations sends an empty egress scope', async () => {
  const env = setup({ files: pages('a'), vendor: counting() });
  const noLocations = intent([item('a')]);
  delete noLocations.config.locations;
  const res = await env.core.createJob(noLocations);
  assert.deepEqual(await res.job.start(), { ok: true });
  assert.deepEqual(env.egressCalls[0].scope, { org: 'o', site: 's', locations: [] });
});
