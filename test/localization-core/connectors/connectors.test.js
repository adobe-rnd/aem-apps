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
import callConnector from '../../../tools/localization-core/connectors/call.js';
import { loadConnector } from '../../../tools/localization-core/connectors/load.js';
import { BASE, setup, json } from '../helpers.js';

const manifest = { id: 'x', version: '1.0.0', egressHosts: ['api.vendor.test', '*.cdn.vendor.test'] };

function make(method, deps = {}) {
  const calls = [];
  const connector = {
    id: 'x', version: '1.0.0', manifest, module: { [method.name]: method.fn },
  };
  const fullDeps = {
    gateway: { egress: async (r) => { calls.push(r); return { status: 200, headers: {}, body: 'ok' }; } },
    log: { info: (...a) => calls.push(['info', ...a]) },
    ...deps,
  };
  const run = (input = {}) => callConnector(fullDeps, {
    connector, method: method.name, input, org: 'o', site: 's',
  });
  return { run, calls };
}

test('loadConnector happy path', async () => {
  const { core } = setup();
  const { connector, error } = await core.loadConnector(`${BASE}/`);
  assert.equal(error, undefined);
  assert.equal(connector.id, 'vendor');
  assert.equal(connector.version, '1.0.0');
  assert.equal(connector.baseUrl, BASE);
  assert.equal(typeof connector.module.submit, 'function');
});

test('loadConnector rejects a bad manifest', async () => {
  const publicFetch = async () => new Response(JSON.stringify({ id: 'x', version: '1.0.0' }));
  const result = await loadConnector({ publicFetch, importModule: async () => ({}) }, BASE);
  assert.equal(result.error.code, 'invalid-connector');
});

test('loadConnector reports a missing manifest', async () => {
  const publicFetch = async () => new Response('', { status: 404 });
  const result = await loadConnector({ publicFetch }, BASE);
  assert.equal(result.error.code, 'not-found');
});

test('loadConnector rejects a module with missing methods', async () => {
  const publicFetch = async () => new Response(JSON.stringify(manifest));
  const importModule = async () => ({ default: { languages() {}, submit() {} } });
  const result = await loadConnector({ publicFetch, importModule }, BASE);
  assert.equal(result.error.code, 'invalid-connector');
  assert.match(result.error.message, /status, fetch/);
});

test('egress to an allowed host goes through the gateway with scope', async () => {
  const { run, calls } = make({
    name: 'languages',
    fn: (input, host) => host.message({
      type: 'egress', url: 'https://api.vendor.test/x', method: 'POST', body: 'b',
    }),
  });
  const result = await run();
  assert.equal(result.status, 200);
  assert.deepEqual(calls[0], {
    connector: { id: 'x', version: '1.0.0' },
    scope: { org: 'o', site: 's', locations: [] },
    request: { url: 'https://api.vendor.test/x', method: 'POST', body: 'b' },
  });
});

test('egress allows wildcard subdomains but not the apex', async () => {
  const urls = ['https://a.cdn.vendor.test/f', 'https://cdn.vendor.test/f'];
  const { run } = make({
    name: 'languages',
    fn: async (input, host) => ({ r: await Promise.all(urls.map((url) => host.message({ type: 'egress', url }))) }),
  });
  const { r } = await run();
  assert.equal(r[0].status, 200);
  assert.equal(r[1].error.code, 'egress-denied');
});

test('egress is denied for unknown hosts, http and bad urls', async () => {
  const urls = ['https://evil.test/x', 'http://api.vendor.test/x', 'nonsense'];
  const { run, calls } = make({
    name: 'languages',
    fn: async (input, host) => ({ r: await Promise.all(urls.map((url) => host.message({ type: 'egress', url }))) }),
  });
  const { r } = await run();
  r.forEach((res) => assert.equal(res.error.code, 'egress-denied'));
  assert.equal(calls.length, 0);
});

test('a throwing gateway becomes a vendor-error for the connector', async () => {
  const { run } = make({
    name: 'languages',
    fn: (input, host) => host.message({ type: 'egress', url: 'https://api.vendor.test/x' }),
  }, { gateway: { egress: async () => { throw new Error('down'); } } });
  assert.equal((await run()).error.code, 'vendor-error');
});

test('log messages go to deps.log and return {}', async () => {
  const { run, calls } = make({
    name: 'languages',
    fn: async (input, host) => ({
      r: await host.message({
        type: 'log', level: 'info', message: 'hi', data: { a: 1 },
      }),
    }),
  });
  const { r } = await run();
  assert.deepEqual(r, {});
  assert.deepEqual(calls[0], ['info', 'hi', { a: 1 }]);
});

test('upload and unknown messages are unsupported', async () => {
  const { run } = make({
    name: 'languages',
    fn: async (input, host) => ({
      r: [await host.message({ type: 'upload' }), await host.message({ type: 'nope' }), await host.message(null)],
    }),
  });
  const { r } = await run();
  r.forEach((res) => assert.equal(res.error.code, 'unsupported-message'));
});

test('thrown errors and bad results become vendor-error', async () => {
  const thrown = await make({ name: 'languages', fn: () => { throw new Error('boom'); } }).run();
  assert.equal(thrown.error.code, 'vendor-error');
  const results = await Promise.all([undefined, null, 'x', [1]]
    .map((bad) => make({ name: 'languages', fn: () => bad }).run()));
  results.forEach((res) => assert.equal(res.error.code, 'vendor-error'));
});

test('connector error results pass through', async () => {
  const error = { code: 'rate-limited', message: 'slow', retryAfter: 5 };
  const res = await make({ name: 'languages', fn: () => ({ error }) }).run();
  assert.deepEqual(res, { error });
});

test('oversized state is payload-too-large', async () => {
  const big = await make({ name: 'submit', fn: () => ({ state: { x: 'a'.repeat(65 * 1024) } }) }).run();
  assert.equal(big.error.code, 'payload-too-large');
  const multibyte = await make({ name: 'submit', fn: () => ({ state: { x: 'é'.repeat(33 * 1024) } }) }).run();
  assert.equal(multibyte.error.code, 'payload-too-large');
  const ok = await make({ name: 'submit', fn: () => ({ state: { x: 'a'.repeat(60 * 1024) } }) }).run();
  assert.equal(ok.error, undefined);
});

test('slow calls time out', async () => {
  const res = await make(
    { name: 'languages', fn: () => new Promise(() => {}) },
    { callTimeoutMs: 20 },
  ).run();
  assert.equal(res.error.code, 'timeout');
});

test('a missing method is unsupported', async () => {
  const { core } = setup();
  const res = await core.languages({
    connector: {
      id: 'x', version: '1', manifest, module: {},
    },
    options: {},
    org: 'o',
    site: 's',
  });
  assert.equal(res.error.code, 'unsupported-message');
});

test('languages goes through the fixture connector', async () => {
  const { core } = setup({ vendor: () => json({ pairs: 'any' }) });
  const { connector } = await core.loadConnector(BASE);
  assert.deepEqual(await core.languages({
    connector, options: {}, org: 'o', site: 's',
  }), { pairs: 'any' });
});

test('state that cannot be serialized is a vendor-error', async () => {
  const state = {};
  state.self = state;
  const { run } = make({ name: 'status', fn: async () => ({ state, items: [] }) });
  const res = await run();
  assert.equal(res.error.code, 'vendor-error');
});

test('function-valued state is a vendor-error', async () => {
  const { run } = make({ name: 'status', fn: async () => ({ state: () => 1, items: [] }) });
  const res = await run();
  assert.equal(res.error.code, 'vendor-error');
});

[
  ['NaN', { cursor: NaN }],
  ['Infinity', { cursor: Infinity }],
  ['undefined', { cursor: undefined }],
  ['a Map', { cursor: new Map() }],
  ['a Date', { at: new Date() }],
  ['a function', { f: () => 1 }],
  ['a nested undefined', { a: [{ b: undefined }] }],
  ['a sparse array', { a: new Array(2) }],
  ['an array with an extra property', { list: Object.assign(['job-1'], { cursor: 'page-2' }) }],
  ['null state', null],
  ['array state', [1]],
  ['a string state', 'x'],
].forEach(([name, state]) => {
  test(`state with ${name} is a vendor-error`, async () => {
    const { run } = make({ name: 'status', fn: async () => ({ state, items: [] }) });
    const res = await run();
    assert.equal(res.error.code, 'vendor-error');
  });
});

test('valid nested state passes through unchanged', async () => {
  const state = {
    cursor: 'c', n: 1.5, ok: true, none: null, list: [1, 'a', { deep: [false] }], o: { p: {} },
  };
  const { run } = make({ name: 'status', fn: async () => ({ state, items: [] }) });
  assert.deepEqual((await run()).state, state);
});

const LIMIT = 10 * 1024 * 1024;

[
  ['a plain body', { body: 'a'.repeat(LIMIT) }, { body: 'a'.repeat(LIMIT + 1) }],
  ['a multi-byte body', { body: 'é'.repeat(LIMIT / 2) }, { body: `${'é'.repeat(LIMIT / 2)}a` }],
  ['a base64 body', { body: 'QUJD'.repeat(LIMIT / 4), bodyEncoding: 'base64' }, { body: `${'QUJD'.repeat(LIMIT / 4)}QQ==`, bodyEncoding: 'base64' }],
].forEach(([name, atLimit, over]) => {
  test(`egress limits ${name} to the SDK body size`, async () => {
    const { run, calls } = make({
      name: 'languages',
      fn: async (input, host) => ({
        over: await host.message({ type: 'egress', url: 'https://api.vendor.test/x', ...over }),
        ok: await host.message({ type: 'egress', url: 'https://api.vendor.test/x', ...atLimit }),
      }),
    });
    const { over: o, ok } = await run();
    assert.equal(o.error.code, 'payload-too-large');
    assert.equal(ok.status, 200);
    assert.equal(calls.length, 1);
  });
});

test('every connector input gets the calling site', async () => {
  let seen;
  const { run } = make({ name: 'status', fn: (input) => { seen = input; return {}; } });
  await run({ options: { k: 1 }, site: 'spoofed' });
  assert.deepEqual(seen, { options: { k: 1 }, site: { org: 'o', site: 's' } });
});
