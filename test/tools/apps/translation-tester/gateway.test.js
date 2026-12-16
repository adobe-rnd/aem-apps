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
import createGateway from '../../../../tools/apps/translation-tester/gateway.js';

const msg = {
  connector: { id: 'c', version: '1.0.0' },
  scope: { org: 'o', site: 's', locations: ['/de'] },
  request: {
    url: 'https://api.vendor.test/x', method: 'POST', headers: { a: 'b' }, body: 'hi',
  },
};

function make({ url = 'http://localhost:8787/gateway', respond } = {}) {
  const calls = [];
  const logs = [];
  const gateway = createGateway({
    fetch: async (u, init) => {
      calls.push({ url: u, init });
      return respond ? respond(u, init) : new Response(JSON.stringify({ status: 201, headers: { x: 'y' }, body: 'ok' }), { status: 200 });
    },
    getExtraHeaders: () => ({ 'x-direct': 'no' }),
    getGatewayUrl: () => url,
    getToken: () => 'ims-token',
    stub: { matches: () => false },
    isStubEnabled: () => false,
    log: (kind, data) => logs.push([kind, data]),
  });
  return { gateway, calls, logs };
}

test('gateway mode posts the egress envelope without credentials to <gateway>/egress', async () => {
  const { gateway, calls } = make({ url: 'http://localhost:8787/gateway/' });
  const res = await gateway.egress(msg);
  assert.deepEqual(res, { status: 201, headers: { x: 'y' }, body: 'ok' });
  assert.equal(calls[0].url, 'http://localhost:8787/gateway/egress');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['content-type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].init.body), msg);
});

test('gateway mode sends the DA token to https and loopback gateways only', async () => {
  const urls = [
    'https://da-msm.adobeaem.workers.dev/gateway',
    'http://localhost:8787/gateway',
    'http://127.0.0.1:8787/gateway',
    'http://[::1]:8787/gateway',
  ];
  await Promise.all(urls.map(async (url) => {
    const { gateway, calls } = make({ url });
    await gateway.egress(msg);
    assert.equal(calls[0].init.headers.authorization, 'Bearer ims-token', url);
  }));
  const other = make({ url: 'http://gateway.example.com/gateway' });
  await other.gateway.egress(msg);
  assert.equal(other.calls[0].init.headers.authorization, undefined);
});

test('gateway mode does not add the direct-mode headers', async () => {
  const { gateway, calls } = make();
  await gateway.egress(msg);
  assert.equal(JSON.parse(calls[0].init.body).request.headers['x-direct'], undefined);
});

test('gateway mode keeps a base64 vendor body', async () => {
  const { gateway } = make({
    respond: () => new Response(JSON.stringify({
      status: 200, headers: {}, body: 'aGk=', bodyEncoding: 'base64',
    }), { status: 200 }),
  });
  assert.equal((await gateway.egress(msg)).bodyEncoding, 'base64');
});

test('gateway errors become error results with the gateway code', async () => {
  const { gateway } = make({
    respond: () => new Response(JSON.stringify({ error: 'egress-denied', message: 'no' }), { status: 403 }),
  });
  assert.deepEqual(await gateway.egress(msg), { error: { code: 'egress-denied', message: 'no', status: 403 } });
});

test('a gateway answer that is not the gateway shape is a gateway-error', async () => {
  const { gateway } = make({ respond: () => new Response('<html>', { status: 502 }) });
  const res = await gateway.egress(msg);
  assert.equal(res.error.code, 'gateway-error');
  assert.match(res.error.message, /502/);
});

test('an unreachable gateway is a vendor-error with a hint', async () => {
  const { gateway, logs } = make({ respond: () => { throw new TypeError('Failed to fetch'); } });
  const res = await gateway.egress(msg);
  assert.equal(res.error.code, 'vendor-error');
  assert.ok(logs.some(([kind, d]) => kind === 'egress-failed' && /gateway/.test(d.hint)));
});

test('without a gateway URL the direct mode is used', async () => {
  const { gateway, calls } = make({
    url: '',
    respond: () => new Response('direct', { status: 200 }),
  });
  const res = await gateway.egress(msg);
  assert.equal(calls[0].url, 'https://api.vendor.test/x');
  assert.equal(res.body, 'direct');
});
