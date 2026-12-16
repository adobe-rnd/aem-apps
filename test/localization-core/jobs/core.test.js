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
import { BASE, setup, json } from '../helpers.js';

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
  assert.deepEqual(job.batches, [{
    submissionKey: `${job.submissionKey}-1`, ids: ['/en/a.html'], state: { vendorId: 'v1', count: 1 }, jobs: [{ id: 'v1', targets: ['de'] }],
  }]);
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
  assert.equal(res.job.batches[0].state.polled, true);
  assert.equal(job.batches[0].state.polled, undefined);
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
  assert.equal(res.job.batches[0].state.fetched, true);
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
  assert.deepEqual(res.job.batches, job.batches);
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

const threePages = {
  '/o/s/en/a.html': files['/o/s/en/a.html'],
  '/o/s/en/b.html': files['/o/s/en/a.html'],
  '/o/s/en/c.html': files['/o/s/en/a.html'],
};
const threePaths = ['/en/a.html', '/en/b.html', '/en/c.html'];

async function batched(env, capabilities, paths = threePaths) {
  const loaded = await env.core.loadConnector(BASE);
  const { manifest } = loaded.connector;
  const connector = {
    ...loaded.connector,
    manifest: { ...manifest, capabilities: { ...manifest.capabilities, ...capabilities } },
  };
  const res = await env.core.submit({
    connector, options: {}, org: 'o', site: 's', paths, sourceLang: 'en', targets: ['de'], title: 'T',
  });
  return { connector, ...res };
}

function countingVendor(extra = {}) {
  let n = 0;
  return vendorRouter({
    '/submit': () => { n += 1; return json({ id: `v${n}` }); },
    ...extra,
  });
}

test('submit splits items into batches by maxBatchItems, one submit call each', async () => {
  const env = setup({ files: threePages, vendor: countingVendor() });
  const { job, error } = await batched(env, { maxBatchItems: 2 });
  assert.equal(error, undefined);
  const sent = env.egressCalls.map((c) => JSON.parse(c.request.body).items.map((i) => i.id));
  assert.deepEqual(sent, [['/en/a.html', '/en/b.html'], ['/en/c.html']]);
  assert.deepEqual(job.batches.map((b) => [b.submissionKey, b.ids, b.state.vendorId]), [
    [`${job.submissionKey}-1`, ['/en/a.html', '/en/b.html'], 'v1'],
    [`${job.submissionKey}-2`, ['/en/c.html'], 'v2'],
  ]);
  assert.equal(job.items.length, 3);
});

test('submit gives each batch its own submissionKey and no state', async () => {
  const seen = [];
  const env = setup({ files: threePages, vendor: countingVendor() });
  const loaded = await env.core.loadConnector(BASE);
  const submit = (input, host) => {
    seen.push(input);
    return loaded.connector.module.submit(input, host);
  };
  const connector = {
    ...loaded.connector,
    manifest: { ...loaded.connector.manifest, capabilities: { maxBatchItems: 1 } },
    module: { ...loaded.connector.module, submit },
  };
  const { job } = await env.core.submit({
    connector, options: {}, org: 'o', site: 's', paths: threePaths, sourceLang: 'en', targets: ['de'], title: 'T',
  });
  assert.deepEqual(seen.map((i) => i.submissionKey), job.batches.map((b) => b.submissionKey));
  assert.equal(new Set(seen.map((i) => i.submissionKey)).size, 3);
  seen.forEach((i) => assert.equal('state' in i, false));
});

test('submit measures maxBatchBytes as the JSON array of the batch items', async () => {
  const env = setup({ files: threePages, vendor: countingVendor() });
  const { job } = await batched(env, { maxBatchItems: 10, maxBatchBytes: 361 });
  assert.deepEqual(job.batches.map((b) => b.ids.length), [2, 1]);
  env.egressCalls.forEach((c) => {
    const { items } = JSON.parse(c.request.body);
    assert.ok(new TextEncoder().encode(JSON.stringify(items)).length <= 361);
  });
  const tight = setup({ files: threePages, vendor: countingVendor() });
  const res = await batched(tight, { maxBatchItems: 10, maxBatchBytes: 360 });
  assert.deepEqual(res.job.batches.map((b) => b.ids.length), [1, 1, 1]);
});

test('submit counts multibyte content as UTF-8 bytes', async () => {
  const page = `<body><main><div><p>${'é'.repeat(100)}</p></div></main></body>`;
  const env = setup({
    files: { '/o/s/en/a.html': { body: page }, '/o/s/en/b.html': { body: page } },
    vendor: countingVendor(),
  });
  const { job } = await batched(env, { maxBatchBytes: 400 }, ['/en/a.html', '/en/b.html']);
  assert.equal(job.batches.length, 2);
});

test('submit refuses an item larger than maxBatchBytes before calling the connector', async () => {
  const env = setup({ files: threePages, vendor: countingVendor() });
  const res = await batched(env, { maxBatchBytes: 10 });
  assert.equal(res.error.code, 'payload-too-large');
  assert.equal(res.job, undefined);
  assert.equal(env.egressCalls.length, 0);
});

test('a failed batch stops submit and returns the batches already submitted', async () => {
  let n = 0;
  const env = setup({
    files: threePages,
    vendor: vendorRouter({
      '/submit': () => {
        n += 1;
        return n === 2 ? { status: 500, headers: {}, body: '' } : json({ id: `v${n}` });
      },
    }),
  });
  const res = await batched(env, { maxBatchItems: 1 });
  assert.equal(res.error.code, 'vendor-error');
  assert.deepEqual(res.job.batches.map((b) => b.ids), [['/en/a.html']]);
  assert.deepEqual(res.job.items.map((i) => i.id), ['/en/a.html']);
  assert.equal(n, 2);
});

test('status polls every batch and weights progress by batch size', async () => {
  const env = setup({
    files: threePages,
    vendor: countingVendor({
      '/status': (req) => {
        const { id } = JSON.parse(req.request.body);
        const progress = id === 'v1' ? 1 : 0.25;
        return json({ items: [{ id, lang: 'de', status: 'x' }], progress });
      },
    }),
  });
  const { connector, job } = await batched(env, { maxBatchItems: 2 });
  const res = await env.core.status({ connector, options: {}, job });
  assert.deepEqual(res.items.map((i) => i.id), ['v1', 'v2']);
  assert.equal(res.progress, (2 * 1 + 1 * 0.25) / 3);
  assert.deepEqual(res.job.batches.map((b) => b.state.polled), [true, true]);
});

test('status leaves progress out when a batch reports none', async () => {
  const env = setup({
    files: threePages,
    vendor: countingVendor({
      '/status': (req) => {
        const { id } = JSON.parse(req.request.body);
        return json({ items: [], progress: id === 'v1' ? 1 : undefined });
      },
    }),
  });
  const { connector, job } = await batched(env, { maxBatchItems: 2 });
  const res = await env.core.status({ connector, options: {}, job });
  assert.equal('progress' in res, false);
});

test('a failed status batch returns the error with the states polled so far', async () => {
  const env = setup({
    files: threePages,
    vendor: countingVendor({
      '/status': (req) => (JSON.parse(req.request.body).id === 'v1'
        ? json({ items: [] })
        : { status: 500, headers: {}, body: '' }),
    }),
  });
  const { connector, job } = await batched(env, { maxBatchItems: 2 });
  const res = await env.core.status({ connector, options: {}, job });
  assert.equal(res.error.code, 'vendor-error');
  assert.deepEqual(res.job.batches.map((b) => b.state.polled), [true, undefined]);
});

test('fetch asks only the batches that hold the requested ids', async () => {
  const fetched = [];
  const env = setup({
    files: threePages,
    vendor: countingVendor({
      '/fetch': (req) => {
        const body = JSON.parse(req.request.body);
        fetched.push(body);
        return json({ items: body.ids.map((id) => ({ id, lang: 'de', html: '<p>x</p>' })) });
      },
    }),
  });
  const { connector, job } = await batched(env, { maxBatchItems: 2 });
  const res = await env.core.fetch({
    connector, options: {}, job, lang: 'de', ids: ['/en/b.html', '/en/c.html'],
  });
  assert.deepEqual(fetched.map((f) => [f.id, f.ids]), [['v1', ['/en/b.html']], ['v2', ['/en/c.html']]]);
  assert.deepEqual(res.items.map((i) => i.id), ['/en/b.html', '/en/c.html']);
  assert.deepEqual(res.job.batches.map((b) => b.state.fetched), [true, true]);

  fetched.length = 0;
  await env.core.fetch({
    connector, options: {}, job, lang: 'de', ids: ['/en/c.html'],
  });
  assert.deepEqual(fetched.map((f) => f.id), ['v2']);
});

test('fetch rejects an item a batch returns for another batch', async () => {
  const env = setup({
    files: threePages,
    vendor: countingVendor({
      '/fetch': () => json({ items: [{ id: '/en/c.html', lang: 'de', html: '<p>x</p>' }] }),
    }),
  });
  const { connector, job } = await batched(env, { maxBatchItems: 2 });
  const res = await env.core.fetch({
    connector, options: {}, job, lang: 'de', ids: ['/en/a.html'],
  });
  assert.equal(res.items[0].error.code, 'vendor-error');
});

test('choices passes the field, scope and options to the connector', async () => {
  const env = setup();
  const loaded = await env.core.loadConnector(BASE);
  let seen;
  const choices = (input) => {
    seen = input;
    return { items: [{ value: 'p1', label: 'Project 1' }], incomplete: true };
  };
  const connector = { ...loaded.connector, module: { ...loaded.connector.module, choices } };
  const res = await env.core.choices({
    connector, options: { a: 1 }, submitOptions: { b: 2 }, scope: 'submit', field: 'projectId', org: 'o', site: 's',
  });
  assert.deepEqual(res, { items: [{ value: 'p1', label: 'Project 1' }], incomplete: true });
  assert.deepEqual(seen, {
    options: { a: 1 }, submitOptions: { b: 2 }, scope: 'submit', field: 'projectId', site: { org: 'o', site: 's' },
  });
});

test('choices is unsupported without the method and rejects non-array items', async () => {
  const env = setup();
  const { connector } = await env.core.loadConnector(BASE);
  const args = {
    connector, options: {}, scope: 'site', field: 'x', org: 'o', site: 's',
  };
  assert.equal((await env.core.choices(args)).error.code, 'unsupported-message');
  const bad = { ...connector, module: { ...connector.module, choices: () => ({ items: {} }) } };
  assert.equal((await env.core.choices({ ...args, connector: bad })).error.code, 'vendor-error');
});

test('job calls send the job locations as the egress scope, config calls send none', async () => {
  const env = setup({
    files,
    vendor: vendorRouter({
      '/languages': () => json({ pairs: [] }),
      '/submit': () => json({ id: 'v1' }),
      '/status': () => json({ items: [] }),
      '/fetch': () => json({ items: [] }),
    }),
  });
  const { connector } = await env.core.loadConnector(BASE);
  await env.core.languages({
    connector, options: {}, org: 'o', site: 's',
  });
  const { job } = await env.core.submit({
    connector, options: {}, org: 'o', site: 's', paths: ['/en/a.html'], sourceLang: 'en', targets: ['de'], title: 'T', locations: ['/de', '/fr'],
  });
  assert.deepEqual(job.locations, ['/de', '/fr']);
  await env.core.status({ connector, options: {}, job });
  await env.core.fetch({
    connector, options: {}, job, lang: 'de',
  });
  assert.deepEqual(env.egressCalls.map((c) => c.scope.locations), [[], ['/de', '/fr'], ['/de', '/fr'], ['/de', '/fr']]);
});

test('submit without locations stores and sends none', async () => {
  const env = setup({ files, vendor: vendorRouter({ '/submit': () => json({ id: 'v1' }) }) });
  const { job } = await submitted(env);
  assert.deepEqual(job.locations, []);
  assert.deepEqual(env.egressCalls[0].scope, { org: 'o', site: 's', locations: [] });
});

test('submit rejects locations that are not absolute paths', async () => {
  const env = setup({ files });
  const { connector } = await env.core.loadConnector(BASE);
  const results = await Promise.all([['de'], '/de', [1]].map((locations) => env.core.submit({
    connector, options: {}, org: 'o', site: 's', paths: ['/en/a.html'], sourceLang: 'en', targets: ['de'], title: 'T', locations,
  })));
  results.forEach((res) => assert.equal(res.error.code, 'invalid-path'));
  assert.equal(env.egressCalls.length, 0);
});
