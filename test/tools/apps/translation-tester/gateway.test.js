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
import createGateway, { gatewayUrlError, isDevGateway } from '../../../../tools/apps/translation-tester/gateway.js';

const msg = {
  connector: { id: 'c', version: '1.0.0' },
  scope: { org: 'o', site: 's', locations: ['/de'] },
  request: {
    url: 'https://api.vendor.test/x', method: 'POST', headers: { a: 'b' }, body: 'hi',
  },
};

function make({ url = 'http://localhost:8787/gateway', respond, stubbed = false } = {}) {
  const calls = [];
  const logs = [];
  const gateway = createGateway({
    fetch: async (u, init) => {
      calls.push({ url: u, init });
      return respond ? respond(u, init) : new Response(JSON.stringify({ status: 201, headers: { x: 'y' }, body: 'ok' }), { status: 200 });
    },
    baseUrl: url,
    getToken: () => 'ims-token',
    stub: { matches: () => true, handle: () => ({ status: 200, headers: {}, body: 'stub' }) },
    isStubEnabled: () => stubbed,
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

test('the DA token goes to https and loopback gateways; other URLs are refused', async () => {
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
    assert.equal(gateway.dev, url.startsWith('http:'), url);
    assert.equal(gatewayUrlError(url), null, url);
  }));
  ['http://gateway.example.com/gateway', 'not a url', ''].forEach((url) => {
    assert.throws(() => make({ url }), TypeError, url);
    assert.equal(gatewayUrlError(url).code, 'no-gateway', url);
  });
  assert.equal(isDevGateway('https://localhost/gateway'), false);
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

test('the stub answers matching requests without calling the gateway', async () => {
  const { gateway, calls, logs } = make({ stubbed: true });
  assert.equal((await gateway.egress(msg)).body, 'stub');
  assert.equal(calls.length, 0);
  assert.ok(logs.some(([kind, d]) => kind === 'egress' && d.stub && d.headers.a === '[redacted]'));
});

test('connectors and the credential calls go through the same client', async () => {
  const { gateway, calls, logs } = make({
    respond: (u) => {
      if (u.endsWith('/connectors')) return new Response(JSON.stringify({ connectors: { sample: { version: '1.0.0', url: 'http://127.0.0.1:7431/sample/' } } }));
      if (u.includes('/credential-health')) return new Response(JSON.stringify({ connectors: {} }));
      return new Response(JSON.stringify({ id: 'cred_1' }));
    },
  });
  const list = await gateway.connectors();
  assert.equal(list.ok, true);
  assert.deepEqual(Object.keys(list.connectors), ['sample']);
  assert.equal(calls[0].init.cache, 'no-store');
  assert.deepEqual(logs.at(-1), ['gateway-connectors', { gateway: 'http://localhost:8787/gateway', ids: ['sample'] }]);
  assert.deepEqual(await gateway.storeCredential({
    org: 'o', site: 's', connector: 'sample', field: 'apiKey', value: 'v',
  }), { ok: true, id: 'cred_1' });
  assert.equal((await gateway.credentialHealth({ org: 'o', site: 's' })).ok, true);
  assert.deepEqual(calls.map((c) => c.init.headers.authorization), Array(3).fill('Bearer ims-token'));
});
