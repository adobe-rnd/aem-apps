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

const SRC = '<body><header></header><main><div><p>Hello <code>npm i</code></p></div></main><footer></footer></body>';
const files = {
  '/o/s/en/a.html': { body: SRC },
  '/o/s/en/data.json': { body: JSON.stringify({ ':type': 'sheet', data: [{ key: 'k', value: 'v' }] }) },
};

function vendorRouter(routes) {
  return (req) => routes[new URL(req.request.url).pathname](req);
}

const intent = (items, extra = {}) => ({
  action: 'translate',
  source: { site: 's', lang: 'en' },
  target: { site: 's' },
  items,
  config: { connector: 'vendor', options: { k: 1 }, locations: ['/de'] },
  title: 'T',
  ...extra,
});

test('createJob plans each item with its target state and op, and sends nothing', async () => {
  const env = setup({ files: { ...files, '/o/s/de/a.html': { body: '<body></body>' } } });
  const res = await env.core.createJob(intent([
    { source: '/en/a.html', target: '/de/a.html', lang: 'de' },
    { source: '/en/data.json', target: '/de/data.json', lang: 'de' },
  ]));
  assert.equal(res.ok, true);
  const { plan } = res.job;
  assert.deepEqual(plan.items.map((i) => [i.key, i.op, i.target.exists]), [
    ['/de/a.html', 'merge', true],
    ['/de/data.json', 'create', false],
  ]);
  assert.match(plan.items[0].source.hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(plan.summary, {
    items: 2, create: 1, merge: 1, replace: 0, languages: ['de'],
  });
  assert.equal(res.job.getStatus().state, 'planned');
  assert.equal(env.egressCalls.length, 0);
});

test('a job runs from start to applied through update, and survives toJSON and getJob', async () => {
  const env = setup({
    files,
    vendor: vendorRouter({
      '/submit': () => json({ id: 'v1' }),
      '/status': () => json({ items: [{ id: '/en/a.html', lang: 'de', status: 'ready' }], progress: 1 }),
      '/fetch': () => json({ items: [{ id: '/en/a.html', lang: 'de', html: '<body><main><div><p>Hallo</p></div></main></body>' }] }),
    }),
  });
  const { job } = await env.core.createJob(intent([{ source: '/en/a.html', target: '/de/a.html', lang: 'de' }]));
  assert.deepEqual(await job.start(), { ok: true });
  assert.equal(job.getStatus().items[0].state, 'submitted');
  const saved = JSON.parse(JSON.stringify(job.toJSON()));
  const { job: restored } = await env.core.getJob(saved);
  assert.deepEqual(await restored.update(), { ok: true });
  const status = restored.getStatus();
  assert.equal(status.state, 'done');
  assert.equal(status.progress, 1);
  assert.deepEqual(status.items.map((i) => [i.target, i.state, i.op]), [['/de/a.html', 'applied', 'create']]);
  assert.match(env.da.store.get('/o/s/de/a.html').body, /Hallo/);
  assert.deepEqual(env.egressCalls.map((c) => c.scope.locations), [['/de'], ['/de'], ['/de']]);
  assert.deepEqual(JSON.parse(env.egressCalls[0].request.body).targets, ['de']);
});

test('start refuses with stale-plan when a source changed after the plan', async () => {
  const env = setup({ files, vendor: vendorRouter({ '/submit': () => json({ id: 'v1' }) }) });
  const { job } = await env.core.createJob(intent([{ source: '/en/a.html', target: '/de/a.html', lang: 'de' }]));
  env.da.store.set('/o/s/en/a.html', { body: `${SRC}<p>new</p>` });
  const res = await job.start();
  assert.deepEqual([res.ok, res.error.code], [false, 'stale-plan']);
  assert.equal(job.getStatus().state, 'planned');
  assert.equal(env.egressCalls.length, 0);
});

test('apply stops with plan-changed when the target now needs another op', async () => {
  const env = setup({
    files,
    vendor: vendorRouter({
      '/submit': () => json({ id: 'v1' }),
      '/status': () => json({ items: [{ id: '/en/a.html', lang: 'de', status: 'ready' }] }),
      '/fetch': () => json({ items: [{ id: '/en/a.html', lang: 'de', html: '<body><p>Hallo</p></body>' }] }),
    }),
  });
  const { job } = await env.core.createJob(intent([{ source: '/en/a.html', target: '/de/a.html', lang: 'de' }]));
  await job.start();
  env.da.store.set('/o/s/de/a.html', { body: '<body>edited</body>' });
  await job.update();
  const [item] = job.getStatus().items;
  assert.deepEqual([item.state, item.error.code], ['plan-changed', 'plan-changed']);
  assert.equal(env.da.store.get('/o/s/de/a.html').body, '<body>edited</body>');
  assert.equal(job.getStatus().state, 'done-with-issues');
});
