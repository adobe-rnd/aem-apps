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
import { setup } from '../helpers.js';
import {
  PAGE, SHEET, intent, item,
} from './support.js';

const files = { '/o/s/en/a.html': PAGE, '/o/s/en/data.json': SHEET };

async function refused(change, items = [item('a')]) {
  const env = setup({ files });
  const base = intent(items);
  const res = await env.core.createJob(change(base) ?? base);
  assert.equal(env.egressCalls.length, 0);
  assert.equal(res.ok, false);
  assert.equal(res.job, undefined);
  return res.error;
}

test('createJob plans a replace for an existing JSON target', async () => {
  const env = setup({ files: { ...files, '/o/s/de/data.json': SHEET } });
  const res = await env.core.createJob(intent([item('data', 'de', 'json')]));
  assert.deepEqual(res.job.plan.items.map((i) => [i.op, i.source.fileType]), [['replace', 'json']]);
  assert.deepEqual(res.job.plan.summary, {
    items: 1, create: 0, merge: 0, replace: 1, languages: ['de'],
  });
});

test('createJob gives each job its own id and reads each source once', async () => {
  const env = setup({ files });
  const items = [item('a', 'de'), item('a', 'fr')];
  const first = await env.core.createJob(intent(items, { config: { locations: ['/de', '/fr'] } }));
  const second = await env.core.createJob(intent([item('a')]));
  assert.match(first.job.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(first.job.id, second.job.id);
  const sourceReads = env.da.calls.filter((c) => c.path === '/o/s/en/a.html');
  assert.equal(sourceReads.length, 2);
  assert.deepEqual(first.job.plan.summary.languages, ['de', 'fr']);
});

[
  ['a source without a leading slash', [{ source: 'en/a.html', target: '/de/a.html', lang: 'de' }]],
  ['a target without a leading slash', [{ source: '/en/a.html', target: 'de/a.html', lang: 'de' }]],
  ['a .txt source', [{ source: '/en/a.txt', target: '/de/a.txt', lang: 'de' }]],
  ['mismatched file types', [{ source: '/en/a.html', target: '/de/a.json', lang: 'de' }]],
  ['an item without a lang', [{ source: '/en/a.html', target: '/de/a.html' }]],
].forEach(([name, items]) => {
  test(`createJob refuses ${name} with invalid-path`, async () => {
    assert.equal((await refused(() => null, items)).code, 'invalid-path');
  });
});

test('createJob refuses two items with the same target', async () => {
  const twice = await refused(() => null, [item('a'), item('a')]);
  assert.equal(twice.code, 'invalid-input');
  assert.match(twice.message, /\/de\/a\.html/);
});

test('createJob refuses locations that are not absolute paths', async () => {
  const results = await Promise.all([['de'], '/de', [1]].map((locations) => refused((base) => {
    base.config.locations = locations;
  })));
  results.forEach((error) => assert.equal(error.code, 'invalid-path'));
});

test('createJob refuses a source outside dntRoot', async () => {
  const error = await refused((base) => {
    base.config.dntRoot = '/fr';
  });
  assert.equal(error.code, 'invalid-path');
  assert.match(error.message, /\/fr\//);
});

[
  ['no intent', () => undefined, 'invalid-input'],
  ['an action other than translate', (b) => ({ ...b, action: 'publish' }), 'unsupported'],
  ['a source without a lang', (b) => ({ ...b, source: { site: 's' } }), 'invalid-input'],
  ['no target site', (b) => ({ ...b, target: {} }), 'invalid-input'],
  ['no connector', (b) => ({ ...b, config: { ...b.config, connector: '' } }), 'invalid-input'],
  ['options that are not an object', (b) => ({ ...b, config: { ...b.config, options: 'x' } }), 'invalid-input'],
  ['a dntRoot that is not a string', (b) => ({ ...b, config: { ...b.config, dntRoot: 1 } }), 'invalid-input'],
  ['no items', (b) => ({ ...b, items: [] }), 'invalid-input'],
].forEach(([name, change, code]) => {
  test(`createJob refuses ${name} with ${code}`, async () => {
    const env = setup({ files });
    const res = await env.core.createJob(change(intent([item('a')])));
    assert.deepEqual([res.ok, res.error.code], [false, code]);
  });
});

test('createJob reports a missing source as da-error with its path', async () => {
  const error = await refused(() => null, [item('missing')]);
  assert.deepEqual([error.code, error.status], ['da-error', 404]);
  assert.match(error.message, /\/en\/missing\.html/);
});

test('createJob reports DA errors on target reads', async () => {
  const env = setup({ files });
  const { fetch } = env.da;
  const failing = setup({
    files,
    deps: {
      fetch: (url, init) => (url.includes('/de/') ? Promise.resolve(new Response('', { status: 403 })) : fetch(url, init)),
    },
  });
  const res = await failing.core.createJob(intent([item('a')]));
  assert.deepEqual([res.ok, res.error.code, res.error.status], [false, 'da-error', 403]);
});

test('createJob turns an unexpected failure into internal-error instead of throwing', async () => {
  const env = setup({ files });
  const res = await env.core.createJob(intent([item('a')], { submitOptions: { f() {} } }));
  assert.deepEqual([res.ok, res.error.code], [false, 'internal-error']);
});
