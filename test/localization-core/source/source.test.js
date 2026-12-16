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
import createSource from '../../../tools/localization-core/source/source.js';
import { setup, json } from '../helpers.js';

function fakeTime() {
  let t = 1000;
  const waits = [];
  return {
    waits,
    clock: { now: () => t },
    sleep: async (ms) => {
      waits.push(ms);
      t += ms;
    },
  };
}

const H6 = 'https://api.aem.live/o/sites/s/source';
const H5 = 'https://admin.da.live/source/o/s';

function pingFetch(headers, status = 200) {
  const calls = [];
  const publicFetch = async (url) => {
    calls.push(url);
    return new Response('', { status, headers });
  };
  return { publicFetch, calls };
}

function recorder(respond) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    return respond(url, init, calls.length);
  };
  return { fetch, calls };
}

test('detects helix6 from the upgrade header and caches per site', async () => {
  const { publicFetch, calls } = pingFetch({ 'x-api-upgrade-available': 'true' });
  const source = createSource({ ...fakeTime(), fetch: async () => new Response(''), publicFetch });
  assert.deepEqual(await source.backend('o', 's'), { backend: 'helix6' });
  assert.deepEqual(await source.backend('o', 's'), { backend: 'helix6' });
  assert.deepEqual(calls, ['https://admin.hlx.page/ping/o/s']);
  await source.backend('o', 'other');
  assert.equal(calls.length, 2);
});

test('detects helix5 when the header is absent', async () => {
  const { publicFetch } = pingFetch({});
  const source = createSource({ ...fakeTime(), fetch: async () => new Response(''), publicFetch });
  assert.deepEqual(await source.backend('o', 's'), { backend: 'helix5' });
});

test('a failed ping is backend-unknown and not cached', async () => {
  let mode = 'throw';
  const publicFetch = async () => {
    if (mode === 'throw') throw new Error('offline');
    if (mode === 'http') return new Response('', { status: 503 });
    return new Response('', { status: 200 });
  };
  const { fetch, calls } = recorder(() => new Response('x'));
  const source = createSource({ ...fakeTime(), fetch, publicFetch });
  assert.equal((await source.write('o', 's', '/a.html', 'x', 'html')).error.code, 'backend-unknown');
  mode = 'http';
  assert.equal((await source.read('o', 's', '/a.html')).error.code, 'backend-unknown');
  assert.equal(calls.length, 0);
  mode = 'ok';
  assert.deepEqual(await source.backend('o', 's'), { backend: 'helix5' });
});

test('upgrade header wins over an HTTP error status', async () => {
  const { publicFetch } = pingFetch({ 'x-api-upgrade-available': '1' }, 404);
  const source = createSource({ ...fakeTime(), fetch: async () => new Response(''), publicFetch });
  assert.deepEqual(await source.backend('o', 's'), { backend: 'helix6' });
});

test('backend override as string and function skips the ping', async () => {
  const publicFetch = async () => assert.fail('ping must not run');
  const fetch = async () => new Response('');
  const asString = createSource({
    ...fakeTime(), fetch, publicFetch, backend: 'helix6',
  });
  assert.deepEqual(await asString.backend('o', 's'), { backend: 'helix6' });
  const seen = [];
  const asFn = createSource({
    ...fakeTime(),
    fetch,
    publicFetch,
    backend: (org, site) => {
      seen.push(`${org}/${site}`);
      return site === 'new' ? 'helix6' : 'helix5';
    },
  });
  assert.deepEqual(await asFn.backend('o', 'new'), { backend: 'helix6' });
  assert.deepEqual(await asFn.backend('o', 'old'), { backend: 'helix5' });
  assert.deepEqual(seen, ['o/new', 'o/old']);
  const bad = createSource({
    ...fakeTime(), fetch, publicFetch, backend: 'helix7',
  });
  assert.equal((await bad.backend('o', 's')).error.code, 'backend-unknown');
});

test('helix6 read, 404 and error', async () => {
  const { fetch, calls } = recorder((url) => {
    if (url.endsWith('/missing.html')) return new Response('', { status: 404 });
    if (url.endsWith('/bad.html')) return new Response('', { status: 500 });
    return new Response('<p>hi</p>');
  });
  const source = createSource({ ...fakeTime(), fetch, backend: 'helix6' });
  assert.deepEqual(await source.read('o', 's', '/en/a.html'), { text: '<p>hi</p>' });
  assert.equal(calls[0].url, `${H6}/en/a.html`);
  assert.deepEqual(await source.read('o', 's', '/missing.html'), { text: null });
  const bad = await source.read('o', 's', '/bad.html');
  assert.equal(bad.error.code, 'da-error');
  assert.equal(bad.error.status, 500);
});

test('helix6 write posts the raw body with a content type', async () => {
  const { fetch, calls } = recorder(() => new Response('', { status: 201 }));
  const source = createSource({ ...fakeTime(), fetch, backend: 'helix6' });
  assert.deepEqual(await source.write('o', 's', '/a.html', '<p>x</p>', 'html'), { ok: true, status: 201 });
  await source.write('o', 's', '/d.json', '{"a":1}', 'json');
  assert.equal(calls[0].url, `${H6}/a.html`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.body, '<p>x</p>');
  assert.equal(calls[0].init.headers['Content-Type'], 'text/html');
  assert.equal(calls[1].init.headers['Content-Type'], 'application/json');
});

test('helix5 keeps PUT with multipart data', async () => {
  const { fetch, calls } = recorder(() => new Response('', { status: 201 }));
  const source = createSource({ ...fakeTime(), fetch, backend: 'helix5' });
  assert.deepEqual(await source.write('o', 's', '/a.html', '<p>x</p>', 'html'), { ok: true, status: 201 });
  assert.equal(calls[0].url, `${H5}/a.html`);
  assert.equal(calls[0].init.method, 'PUT');
  assert.equal(await calls[0].init.body.get('data').text(), '<p>x</p>');
  const failing = createSource({ ...fakeTime(), fetch: async () => new Response('', { status: 403 }), backend: 'helix5' });
  const res = await failing.write('o', 's', '/a.html', 'x', 'html');
  assert.equal(res.error.status, 403);
});

test('retries a 429 honoring Retry-After, then succeeds', async () => {
  const time = fakeTime();
  const { fetch, calls } = recorder((url, init, n) => {
    if (n === 1) return new Response('', { status: 429, headers: { 'retry-after': '3' } });
    if (n === 2) return new Response('', { status: 429, headers: { 'retry-after': '500' } });
    if (n === 3) return new Response('', { status: 429 });
    return new Response('ok');
  });
  const source = createSource({ fetch, backend: 'helix6', ...time });
  assert.deepEqual(await source.read('o', 's', '/a.html'), { text: 'ok' });
  assert.equal(calls.length, 4);
  assert.deepEqual(time.waits, [3000, 60000, 4000]);
});

test('retries network errors with backoff and gives up after 3 retries', async () => {
  const time = fakeTime();
  const { fetch, calls } = recorder(() => {
    throw new Error('Failed to fetch');
  });
  const source = createSource({ fetch, backend: 'helix6', ...time });
  const res = await source.write('o', 's', '/a.html', 'x', 'html');
  assert.equal(res.error.code, 'da-error');
  assert.match(res.error.message, /Failed to fetch/);
  assert.equal(calls.length, 4);
  assert.deepEqual(time.waits.filter((ms) => ms >= 1000), [1000, 2000, 4000]);
});

test('persistent 429 ends in da-error with status', async () => {
  const { fetch, calls } = recorder(() => new Response('', { status: 429 }));
  const source = createSource({ fetch, backend: 'helix6', ...fakeTime() });
  const res = await source.read('o', 's', '/a.html');
  assert.equal(res.error.status, 429);
  assert.equal(calls.length, 4);
});

test('helix5 retries a 429 too', async () => {
  const time = fakeTime();
  const { fetch, calls } = recorder((url, init, n) => (n === 1
    ? new Response('', { status: 429 })
    : new Response('ok')));
  const source = createSource({ fetch, backend: 'helix5', ...time });
  assert.deepEqual(await source.read('o', 's', '/a.html'), { text: 'ok' });
  assert.equal(calls.length, 2);
  assert.deepEqual(time.waits, [1000]);
});

test('other statuses are not retried', async () => {
  const { fetch, calls } = recorder(() => new Response('', { status: 503 }));
  const source = createSource({ fetch, backend: 'helix5', ...fakeTime() });
  assert.equal((await source.read('o', 's', '/a.html')).error.status, 503);
  assert.equal(calls.length, 1);
});

test('the backend ping is retried and goes through the site queue', async () => {
  const time = fakeTime();
  const pings = [];
  const publicFetch = async () => {
    pings.push(time.clock.now());
    return pings.length === 1 ? new Response('', { status: 429 }) : new Response('', { status: 200 });
  };
  const reads = [];
  const fetch = async () => {
    reads.push(time.clock.now());
    return new Response('ok');
  };
  const source = createSource({ fetch, publicFetch, ...time });
  assert.deepEqual(await source.read('o', 's', '/a.html'), { text: 'ok' });
  assert.equal(pings.length, 2);
  assert.ok(pings[1] - pings[0] >= 1000);
  assert.ok(reads[0] - pings[1] >= 125);
});

test('a job reads, submits and writes end to end against helix6', async () => {
  const store = new Map([['/en/a.html', '<body><header></header><main><div><p>Hello</p></div></main><footer></footer></body>']]);
  const urls = [];
  const fetch = async (url, init = {}) => {
    urls.push(`${init.method ?? 'GET'} ${url}`);
    const path = url.slice(H6.length);
    if (init.method === 'POST') {
      store.set(path, init.body);
      return new Response('', { status: 201 });
    }
    return store.has(path) ? new Response(store.get(path)) : new Response('', { status: 404 });
  };
  const routes = {
    '/submit': () => json({ id: 'v1' }),
    '/status': () => json({ items: [{ id: '/en/a.html', lang: 'de', status: 'ready' }] }),
    '/fetch': () => json({ items: [{ id: '/en/a.html', lang: 'de', html: '<p>Hallo</p>' }] }),
  };
  const env = setup({
    deps: { fetch, backend: 'helix6' },
    vendor: (req) => routes[new URL(req.request.url).pathname](req),
  });
  const intent = (source) => ({
    action: 'translate',
    source: { site: 's', lang: 'en' },
    target: { site: 's' },
    items: [{ source, target: '/de/a.html', lang: 'de' }],
    config: { connector: 'vendor', locations: ['/de'] },
  });
  const { job } = await env.core.createJob(intent('/en/a.html'));
  assert.deepEqual(await job.start(), { ok: true });
  assert.equal(JSON.parse(env.egressCalls[0].request.body).items[0].path, '/en/a.html');
  const missing = await env.core.createJob(intent('/en/none.html'));
  assert.equal(missing.error.code, 'da-error');
  assert.equal(missing.error.status, 404);
  assert.deepEqual(await job.update(), { ok: true });
  assert.equal(job.getStatus().items[0].state, 'applied');
  assert.match(store.get('/de/a.html'), /Hallo/);
  assert.ok(urls.includes(`GET ${H6}/en/a.html`));
  assert.ok(urls.includes(`POST ${H6}/de/a.html`));
  assert.equal(urls.some((u) => u.includes('admin.da.live')), false);
});
