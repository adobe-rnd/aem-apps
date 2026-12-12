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
/* global globalThis */
/* eslint-disable import/no-relative-packages -- Repository tests import the local app package. */
import assert from 'node:assert/strict';
import test from 'node:test';
import proxy from '../../../../tools/apps/workfront/adobeio/actions/proxy/index.js';

const appOrigin = 'https://main--site--org.aem.page';
const tenant = 'https://cashubv2workfront.my.workfront.com';

function invoke({
  method = 'get', path = '/attask/api/v21.0/user/current', query = '', body, headers = {},
} = {}) {
  return proxy.main({
    __ow_method: method,
    __ow_path: path,
    __ow_query: query,
    __ow_body: body,
    __ow_headers: {
      origin: appOrigin, authorization: 'Bearer token', 'x-workfront-origin': tenant, ...headers,
    },
  });
}

async function withFetch(impl, run) {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

test('preflight allows any origin without a tenant or token', async () => {
  await Promise.all([appOrigin, 'https://any.example', 'null', undefined].map(async (origin) => {
    const result = await invoke({
      method: 'options',
      headers: { origin, authorization: undefined, 'x-workfront-origin': undefined },
    });
    assert.equal(result.statusCode, 204);
    assert.equal(result.headers['Access-Control-Allow-Origin'], '*');
    assert.match(result.headers['Access-Control-Allow-Headers'], /X-Workfront-Origin/);
  }));
});

test('forwards GET requests to the requested tenant with only the allowed headers', async () => {
  let forwarded;
  const result = await withFetch(async (url, init) => {
    forwarded = { url: String(url), init };
    return new Response('{"data":{"ID":"u"}}', { status: 200, headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'x=1' } });
  }, () => invoke({ query: 'fields=ID', headers: { cookie: 'secret=1', accept: 'application/json' } }));
  assert.equal(result.statusCode, 200);
  assert.equal(result.headers['Access-Control-Allow-Origin'], '*');
  assert.equal(result.headers['Set-Cookie'], undefined);
  assert.equal(result.body, '{"data":{"ID":"u"}}');
  assert.equal(forwarded.url, 'https://cashubv2workfront.my.workfront.com/attask/api/v21.0/user/current?fields=ID');
  assert.deepEqual(forwarded.init.headers, { authorization: 'Bearer token', accept: 'application/json' });
  assert.equal(forwarded.init.redirect, 'manual');
});

test('rejects missing and unsafe tenant headers without fetching', async () => {
  await withFetch(async () => { assert.fail('Invalid tenants must not be fetched'); }, async () => {
    await Promise.all([
      undefined, '', 'http://tenant.workfront.com', 'https://attacker.example',
      'https://workfront.com.evil.example', 'https://user@tenant.workfront.com',
      'https://tenant.workfront.com:8443', 'https://tenant.workfront.com/path',
    ].map(async (value) => {
      const result = await invoke({ headers: { 'x-workfront-origin': value } });
      assert.equal(result.statusCode, 400, value);
    }));
  });
});

test('routes different tenants from request headers without deployment inputs', async () => {
  await withFetch(async (url) => {
    assert.equal(url.origin, 'https://another.workfront.com');
    return new Response('{"data":{}}');
  }, async () => {
    const result = await invoke({ headers: { origin: undefined, 'x-workfront-origin': 'https://another.workfront.com' } });
    assert.equal(result.statusCode, 200);
  });
});

test('the app sends tenant routing headers on reads and writes to the Runtime proxy', async () => {
  const { createWorkfrontClient } = await import('../../../../tools/apps/workfront/api.js');
  const action = 'https://namespace.adobeioruntime.net/api/v1/web/workfront/proxy';
  const calls = [];
  await withFetch(async (url, init) => {
    calls.push(init.method);
    assert.equal(url.origin, tenant);
    assert.equal(init.headers['x-workfront-origin'], undefined);
    assert.equal(init.headers.authorization, 'Bearer token');
    if (init.method === 'POST') {
      assert.equal(new URLSearchParams(init.body).get('noteText'), 'Hello');
      return new Response('{"data":{"ID":"note-1","noteText":"Hello"}}');
    }
    return new Response(JSON.stringify({ data: url.pathname.includes('/user/search') ? [{ ID: 'user-1' }] : [] }));
  }, async () => {
    const client = createWorkfrontClient({
      workfrontOrigin: tenant,
      proxyOrigin: action,
      getToken: () => 'token',
      fetchImpl: async (url, init) => {
        assert.equal(init.headers['X-Workfront-Origin'], tenant);
        const request = new URL(url);
        const result = await proxy.main({
          __ow_method: init.method.toLowerCase(),
          __ow_path: request.pathname.slice(new URL(action).pathname.length),
          __ow_query: request.search.slice(1),
          __ow_headers: Object.fromEntries(new Headers(init.headers)),
          __ow_body: init.body?.toString(),
        });
        return new Response(result.body, { status: result.statusCode, headers: result.headers });
      },
    });
    await client.load();
    assert.equal((await client.addNote('task-1', 'Hello')).text, 'Hello');
  });
  assert.deepEqual(calls, ['GET', 'GET', 'GET', 'GET', 'POST']);
});
test('forwards form bodies as text and decodes base64 JSON bodies', async () => {
  const bodies = [];
  await withFetch(async (url, init) => {
    bodies.push(Buffer.from(init.body).toString('utf8'));
    return new Response('{"data":{}}', { status: 200 });
  }, async () => {
    await invoke({
      method: 'post',
      path: '/attask/api/v21.0/task',
      body: 'name=Write+copy',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    });
    await invoke({
      method: 'put',
      path: '/attask/api/v21.0/task/1',
      body: Buffer.from('{"name":"x"}').toString('base64'),
      headers: { 'content-type': 'application/json' },
    });
  });
  assert.deepEqual(bodies, ['name=Write+copy', '{"name":"x"}']);
});

test('rejects request bodies other than form or JSON', async () => {
  const result = await invoke({
    method: 'post',
    path: '/attask/api/v21.0/task',
    body: '<task/>',
    headers: { 'content-type': 'application/xml' },
  });
  assert.equal(result.statusCode, 415);
});

test('rejects paths outside the API, including traversal, before calling Workfront', async () => {
  let called = false;
  await withFetch(async () => { called = true; return new Response('{}'); }, async () => {
    const paths = ['/login', '/attask/api/v21.0/../../login', '/attask/api/v21.0/%2e%2e/%2e%2e/x', '//evil.example/attask/api/v21.0/x'];
    await Promise.all(paths.map(async (path) => {
      assert.equal((await invoke({ path })).statusCode, 404, path);
    }));
  });
  assert.equal(called, false);
});

test('rejects unsupported methods, missing tokens and upstream redirects', async () => {
  assert.equal((await invoke({ method: 'delete' })).statusCode, 405);
  assert.equal((await invoke({ headers: { authorization: undefined } })).statusCode, 401);
  const redirected = await withFetch(
    async () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere' } }),
    () => invoke(),
  );
  assert.equal(redirected.statusCode, 502);
});
