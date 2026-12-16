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
  createGatewayClient, isGatewayUrl,
} from '../../tools/localization-core/index.js';

const msg = {
  connector: { id: 'vendor', version: '1.0.0' },
  scope: { org: 'o', site: 's', locations: ['/de'] },
  request: { url: 'https://api.vendor.test/x', method: 'POST', body: 'hi' },
};

function client(respond, baseUrl = 'http://localhost:8787/gateway/') {
  const calls = [];
  const gw = createGatewayClient({
    fetch: async (url, init) => {
      calls.push({ url, init });
      return respond(url, init);
    },
    baseUrl,
    getToken: () => 'ims-token',
    dev: true,
  });
  return { gw, calls };
}

const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('isGatewayUrl allows https, and loopback http only in dev', () => {
  const loopback = ['http://localhost:8787', 'http://127.0.0.1:1', 'http://[::1]:8787/x'];
  assert.equal(isGatewayUrl('https://da-msm.adobeaem.workers.dev/gateway'), true);
  loopback.forEach((url) => assert.equal(isGatewayUrl(url), false, url));
  loopback.forEach((url) => assert.equal(isGatewayUrl(url, { dev: true }), true, url));
  ['http://gateway.example.com', 'ftp://localhost', 'not a url']
    .forEach((url) => assert.equal(isGatewayUrl(url, { dev: true }), false, url));
});

test('egress posts the envelope with the token and returns the vendor response', async () => {
  const { gw, calls } = client(() => answer({ status: 201, headers: {}, body: 'ok' }));
  assert.deepEqual(await gw.egress(msg), { status: 201, headers: {}, body: 'ok' });
  assert.equal(calls[0].url, 'http://localhost:8787/gateway/egress');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.authorization, 'Bearer ims-token');
  assert.deepEqual(JSON.parse(calls[0].init.body), msg);
});

test('egress turns gateway errors into results and an unreachable gateway into vendor-error', async () => {
  const denied = client(() => answer({ error: 'scope-invalid', message: 'no' }, 403));
  assert.deepEqual(await denied.gw.egress(msg), { error: { code: 'scope-invalid', message: 'no', status: 403 } });
  const html = client(() => new Response('<html>', { status: 502 }));
  assert.equal((await html.gw.egress(msg)).error.code, 'gateway-error');
  const down = client(() => { throw new TypeError('Failed to fetch'); });
  assert.equal((await down.gw.egress(msg)).error.code, 'vendor-error');
});

test('a body that fails while it is read is a result, not a rejection', async () => {
  const broken = () => new Response(new ReadableStream({ start(c) { c.error(new TypeError('network')); } }));
  assert.equal((await client(broken).gw.connectors()).error.code, 'gateway-unreachable');
  assert.equal((await client(broken).gw.egress(msg)).error.code, 'vendor-error');
});

test('a token provider that throws is a result, not a rejection', async () => {
  const gw = createGatewayClient({
    fetch: async () => answer({ connectors: {} }),
    baseUrl: 'https://gw.test/gateway',
    getToken: () => { throw new Error('signed out'); },
  });
  assert.equal((await gw.connectors()).error.code, 'gateway-unreachable');
  assert.equal((await gw.egress(msg)).error.code, 'vendor-error');
});

test('a gateway URL that is not allowed throws at construction', () => {
  const fetch = async () => answer({});
  assert.throws(() => createGatewayClient({ fetch, baseUrl: 'http://localhost:8787/gateway' }), /dev: true/);
  assert.throws(() => createGatewayClient({ fetch, baseUrl: 'http://gateway.example.com/gateway', dev: true }), /https/);
  assert.throws(() => createGatewayClient({ baseUrl: 'https://gw.test/gateway' }), /fetch/);
  assert.equal(typeof createGatewayClient({ fetch, baseUrl: 'https://gw.test/gateway' }).egress, 'function');
});

test('connectors reads the list without the browser cache', async () => {
  const list = { vendor: { version: '1.0.0', url: 'http://localhost:3000/' } };
  const { gw, calls } = client(() => answer({ connectors: list }));
  assert.deepEqual(await gw.connectors(), { ok: true, connectors: list });
  assert.equal(calls[0].url, 'http://localhost:8787/gateway/connectors');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.deepEqual(
    await client(() => answer({ nope: 1 })).gw.connectors(),
    { ok: false, error: { code: 'gateway-error', message: 'http://localhost:8787/gateway/connectors answered 200 without a gateway result', status: 200 } },
  );
  const down = client(() => { throw new TypeError('Failed to fetch'); });
  assert.equal((await down.gw.connectors()).error.code, 'gateway-unreachable');
});

test('storeCredential, deleteCredential and credentialHealth use the gateway routes', async () => {
  const { gw, calls } = client((url, init) => {
    if (init.method === 'POST') return answer({ id: 'cred_new' }, 201);
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    return answer({ connectors: { vendor: { apiKey: { status: 'set' } } } });
  });
  assert.deepEqual(await gw.storeCredential({
    org: 'o', site: 's', connector: 'vendor', field: 'apiKey', value: 'secret', replaces: 'cred_old',
  }), { ok: true, id: 'cred_new' });
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    org: 'o', target: { site: 's' }, connector: 'vendor', field: 'apiKey', value: 'secret', replaces: 'cred_old',
  });
  assert.deepEqual(await gw.deleteCredential({ org: 'o', site: 's', id: 'cred_old' }), { ok: true });
  assert.equal(calls[1].url, 'http://localhost:8787/gateway/credentials/cred_old?org=o&site=s');
  assert.deepEqual(await gw.credentialHealth({ org: 'o', site: 's' }), {
    ok: true, connectors: { vendor: { apiKey: { status: 'set' } } },
  });
  assert.equal(calls[2].url, 'http://localhost:8787/gateway/credential-health?org=o&site=s');
  const missing = client(() => answer({ error: 'translation-config-not-found', message: 'x' }, 404));
  assert.deepEqual(await missing.gw.credentialHealth({ org: 'o', site: 's' }), {
    ok: false, error: { code: 'translation-config-not-found', message: 'x', status: 404 },
  });
  const pointer = client(() => answer({ use: 'other', connectors: {} }));
  assert.deepEqual(await pointer.gw.credentialHealth({ org: 'o', site: 's' }), { ok: true, connectors: {}, use: 'other' });
});
