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
import { BASE, setup, json } from './helpers.js';

const SRC = '<body><header></header><main><div><p>Hello <code>npm i</code></p></div></main><footer></footer></body>';
const files = {
  '/o/s/en/a.html': { body: SRC },
  '/o/s/en/data.json': { body: JSON.stringify({ ':type': 'sheet', data: [{ key: 'k', value: 'v' }] }) },
};

function vendorRouter(routes) {
  return (req) => {
    const path = new URL(req.request.url).pathname;
    return routes[path](req);
  };
}

async function submitted(env, paths = ['/en/a.html']) {
  const { connector } = await env.core.loadConnector(BASE);
  const res = await env.core.submit({
    connector, options: { k: 1 }, org: 'o', site: 's', paths, sourceLang: 'en', targets: ['de'], title: 'T',
  });
  return { connector, ...res };
}

test('submit reads sources, applies DNT and builds the job', async () => {
  const env = setup({ files, vendor: vendorRouter({ '/submit': () => json({ id: 'v1' }) }) });
  const { job, error } = await submitted(env);
  assert.equal(error, undefined);
  assert.equal(job.connector.id, 'vendor');
  assert.equal(job.connector.baseUrl, BASE);
  assert.deepEqual(job.items, [{ id: '/en/a.html', path: '/en/a.html', fileType: 'html' }]);
  assert.deepEqual(job.state, { vendorId: 'v1', count: 1 });
  assert.deepEqual(job.jobs, [{ id: 'v1', targets: ['de'] }]);
  assert.deepEqual(job.targets, ['de']);
  assert.match(job.submissionKey, /^[0-9a-f-]{36}$/);
  const sent = JSON.parse(env.egressCalls[0].request.body);
  assert.equal(sent.items[0].kind, 'html');
  assert.equal(sent.items[0].sourceLang, 'en');
  assert.match(sent.items[0].html, /<code[^>]*translate="no"/);
});

test('submit handles json sheets as html items', async () => {
  const env = setup({ files, vendor: vendorRouter({ '/submit': () => json({ id: 'v1' }) }) });
  const { job, error } = await submitted(env, ['/en/data.json']);
  assert.equal(error, undefined);
  assert.equal(job.items[0].fileType, 'json');
  assert.equal(typeof JSON.parse(env.egressCalls[0].request.body).items[0].html, 'string');
});

test('submit validates paths and DA reads', async () => {
  const env = setup({ files });
  const { connector } = await env.core.loadConnector(BASE);
  const base = {
    connector, options: {}, org: 'o', site: 's', sourceLang: 'en', targets: ['de'], title: 'T',
  };
  const results = await Promise.all(['en/a.html', '/en/a.txt']
    .map((p) => env.core.submit({ ...base, paths: [p] })));
  results.forEach((res) => assert.equal(res.error.code, 'invalid-path'));
  const missing = await env.core.submit({ ...base, paths: ['/en/missing.html'] });
  assert.match(missing.error.message, /\/en\/missing\.html/);
  assert.equal(env.egressCalls.length, 0);
});

test('submit passes connector errors through', async () => {
  const env = setup({ files, vendor: () => ({ status: 500, headers: {}, body: '' }) });
  const res = await submitted(env);
  assert.equal(res.error.code, 'vendor-error');
  assert.equal(res.job, undefined);
});

const dntFiles = {
  '/o/s/en/data.json': { body: JSON.stringify({ ':type': 'sheet', data: [{ title: 'Hello', body: 'World' }] }) },
};
const dntConfig = { dnt: { data: [{ 'dnt-sheet': '/data', 'dnt-columns': 'title' }] } };

async function submitWithDnt(sourceRoot, paths = ['/en/data.json']) {
  const env = setup({ files: dntFiles, vendor: vendorRouter({ '/submit': () => json({ id: 'v1' }) }) });
  const { connector } = await env.core.loadConnector(BASE);
  const res = await env.core.submit({
    connector, options: {}, org: 'o', site: 's', paths, sourceLang: 'en', targets: ['de'], title: 'T', dntConfig, sourceRoot,
  });
  return { env, res };
}

test('submit with sourceRoot passes the language-agnostic path to DNT', async () => {
  const { env, res } = await submitWithDnt('/en/');
  assert.equal(res.error, undefined);
  assert.deepEqual(res.job.items, [{ id: '/en/data.json', path: '/en/data.json', fileType: 'json' }]);
  assert.match(JSON.parse(env.egressCalls[0].request.body).items[0].html, /translate="no"/);
});

test('submit without sourceRoot keeps the full path for DNT', async () => {
  const { env } = await submitWithDnt();
  assert.doesNotMatch(JSON.parse(env.egressCalls[0].request.body).items[0].html, /translate="no"/);
});

test('submit rejects paths outside sourceRoot', async () => {
  const { res } = await submitWithDnt('/en', ['/fr/data.json']);
  assert.equal(res.error.code, 'invalid-path');
});

test('status and fetch reject a non-array items result', async () => {
  const env = setup({
    files,
    vendor: vendorRouter({
      '/submit': () => json({ id: 'v1' }),
      '/status': () => json({ items: {} }),
      '/fetch': () => json({ items: {} }),
    }),
  });
  const { connector, job } = await submitted(env);
  const status = await env.core.status({ connector, options: {}, job });
  assert.equal(status.error.code, 'vendor-error');
  const fetched = await env.core.fetch({
    connector, options: {}, job, lang: 'de',
  });
  assert.equal(fetched.error.code, 'vendor-error');
});

test('status and fetch reject a missing items result', async () => {
  const env = setup({
    files,
    vendor: vendorRouter({
      '/submit': () => json({ id: 'v1' }),
      '/status': () => json({}),
      '/fetch': () => json({}),
    }),
  });
  const { connector, job } = await submitted(env);
  assert.equal((await env.core.status({ connector, options: {}, job })).error.code, 'vendor-error');
  assert.equal((await env.core.fetch({
    connector, options: {}, job, lang: 'de',
  })).error.code, 'vendor-error');
});

test('status updates state and returns items', async () => {
  const env = setup({
    files,
    vendor: vendorRouter({
      '/submit': () => json({ id: 'v1' }),
      '/status': () => json({ items: [{ id: '/en/a.html', lang: 'de', status: 'in-progress' }], progress: 0.5 }),
    }),
  });
  const { connector, job } = await submitted(env);
  const res = await env.core.status({ connector, options: {}, job });
  assert.equal(res.job.state.polled, true);
  assert.equal(job.state.polled, undefined);
  assert.equal(res.progress, 0.5);
  assert.equal(res.items[0].status, 'in-progress');
});

test('fetch removes DNT and updates state', async () => {
  const translated = '<body><header></header><main><div><p>Hallo <code translate="no">npm i</code></p></div></main><footer></footer></body>';
  const env = setup({
    files,
    vendor: vendorRouter({
      '/submit': () => json({ id: 'v1' }),
      '/fetch': (req) => {
        assert.deepEqual(JSON.parse(req.request.body).ids, ['/en/a.html']);
        return json({ items: [{ id: '/en/a.html', lang: 'de', html: translated }] });
      },
    }),
  });
  const { connector, job } = await submitted(env);
  const res = await env.core.fetch({
    connector, options: {}, job, lang: 'de',
  });
  assert.equal(res.job.state.fetched, true);
  assert.equal(res.items.length, 1);
  const [item] = res.items;
  assert.deepEqual(
    {
      id: item.id, lang: item.lang, path: item.path, fileType: item.fileType,
    },
    {
      id: '/en/a.html', lang: 'de', path: '/en/a.html', fileType: 'html',
    },
  );
  assert.match(item.content, /Hallo/);
  assert.doesNotMatch(item.content, /translate="no"/);
});

test('fetch reports download items as unsupported', async () => {
  const env = setup({
    files,
    vendor: vendorRouter({
      '/submit': () => json({ id: 'v1' }),
      '/fetch': () => json({
        items: [{
          id: '/en/a.html', lang: 'de', url: 'https://a.cdn.vendor.test/f.zip', contentType: 'application/zip',
        }],
      }),
    }),
  });
  const { connector, job } = await submitted(env);
  const res = await env.core.fetch({
    connector, options: {}, job, lang: 'de', ids: ['/en/a.html'],
  });
  assert.equal(res.items[0].error.code, 'unsupported-message');
  assert.equal(res.items[0].content, undefined);
});

test('write html merges into a new page', async () => {
  const env = setup();
  const res = await env.core.write({
    org: 'o', site: 's', path: '/de/a.html', content: '<p>x</p>', fileType: 'html',
  });
  assert.deepEqual(res, { ok: true, status: 201, written: true });
  assert.deepEqual(env.mergeCalls, [{ source: '<p>x</p>', target: null, path: '/o/s/de/a.html' }]);
  assert.deepEqual(env.da.store.get('/o/s/de/a.html'), { body: '<p>x</p>', type: 'text/html' });
});

test('write html merges into an existing page', async () => {
  const env = setup({ files: { '/o/s/de/a.html': { body: '<p>old</p>' } } });
  await env.core.write({
    org: 'o', site: 's', path: '/de/a.html', content: '<p>new</p>', fileType: 'html',
  });
  assert.equal(env.mergeCalls[0].target, '<p>old</p>');
  assert.equal(env.da.store.get('/o/s/de/a.html').body, '<p>new</p>');
});

test('write json overwrites without merging', async () => {
  const env = setup({ files: { '/o/s/de/d.json': { body: '{"old":1}' } } });
  await env.core.write({
    org: 'o', site: 's', path: '/de/d.json', content: '{"new":1}', fileType: 'json',
  });
  assert.equal(env.mergeCalls.length, 0);
  assert.deepEqual(env.da.store.get('/o/s/de/d.json'), { body: '{"new":1}', type: 'application/json' });
});

test('write reports DA errors', async () => {
  const failing = setup({ deps: { fetch: async (url, init) => new Response('', { status: init ? 403 : 404 }) } });
  const put = await failing.core.write({
    org: 'o', site: 's', path: '/de/a.html', content: 'x', fileType: 'html',
  });
  assert.equal(put.error.code, 'da-error');
  assert.match(put.error.message, /403/);
  const read = setup({ deps: { fetch: async () => new Response('', { status: 500 }) } });
  const res = await read.core.write({
    org: 'o', site: 's', path: '/de/a.html', content: 'x', fileType: 'html',
  });
  assert.match(res.error.message, /500/);
  assert.equal(read.mergeCalls.length, 0);
});

test('status keeps the job state when the connector returns none', async () => {
  const env = setup({ files, vendor: vendorRouter({ '/submit': () => json({ id: 'v1' }) }) });
  const { connector, job } = await submitted(env);
  const status = async () => ({ items: [] });
  const stateless = { ...connector, module: { ...connector.module, status } };
  const res = await env.core.status({ connector: stateless, options: {}, job });
  assert.deepEqual(res.job.state, job.state);
});

test('write saves nothing when the merge has nothing to save', async () => {
  const report = { outcome: 'unchanged' };
  const env = setup({ deps: { merge: { applyCopy: async () => ({ html: null, report }) } } });
  const res = await env.core.write({
    org: 'o', site: 's', path: '/de/a.html', content: '<p>x</p>', fileType: 'html',
  });
  assert.deepEqual(res, { ok: true, written: false, report });
  assert.equal(env.da.store.has('/o/s/de/a.html'), false);
});

test('write refuses a merge result without a page', async () => {
  const env = setup({ deps: { merge: { applyCopy: async () => ({}) } } });
  const res = await env.core.write({
    org: 'o', site: 's', path: '/de/a.html', content: '<p>x</p>', fileType: 'html',
  });
  assert.equal(res.error.code, 'merge-error');
  assert.equal(env.da.store.has('/o/s/de/a.html'), false);
});

test('DA network errors become da-error results', async () => {
  const env = setup({ deps: { fetch: async () => { throw new Error('offline'); } } });
  const res = await env.core.write({
    org: 'o', site: 's', path: '/de/a.json', content: '{}', fileType: 'json',
  });
  assert.equal(res.error.code, 'da-error');
  assert.match(res.error.message, /offline/);
});

test('fetch rejects items that were not submitted in the job', async () => {
  const env = setup({
    files,
    vendor: vendorRouter({
      '/submit': () => json({ id: 'v1' }),
      '/fetch': () => json({ items: [{ id: '/en/other.html', lang: 'de', html: '<p>x</p>' }] }),
    }),
  });
  const { connector, job } = await submitted(env);
  const res = await env.core.fetch({
    connector, options: {}, job, lang: 'de',
  });
  assert.equal(res.items[0].error.code, 'vendor-error');
  assert.equal(res.items[0].content, undefined);
  assert.equal(res.items[0].path, undefined);
});

[
  ['an id that was not requested', { id: '/en/b.html', lang: 'de' }],
  ['a different lang', { id: '/en/a.html', lang: 'fr' }],
].forEach(([name, returned]) => {
  test(`fetch rejects ${name}`, async () => {
    const env = setup({
      files: { ...files, '/o/s/en/b.html': files['/o/s/en/a.html'] },
      vendor: vendorRouter({
        '/submit': () => json({ id: 'v1' }),
        '/fetch': () => json({ items: [{ ...returned, html: '<p>x</p>' }] }),
      }),
    });
    const { connector, job } = await submitted(env, ['/en/a.html', '/en/b.html']);
    const res = await env.core.fetch({
      connector, options: {}, job, lang: 'de', ids: ['/en/a.html'],
    });
    assert.equal(res.items[0].error.code, 'vendor-error');
    assert.equal(res.items[0].content, undefined);
    assert.equal(res.items[0].path, undefined);
  });
});
