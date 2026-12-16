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
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createDaBackend } from '../../../../tools/apps/omnichannel/da.js';
import { menuPosition } from '../../../../tools/apps/omnichannel/model.js';

// A fake fetch that records calls and answers from a handler(url, opts) → { status, body, headers
// }.
function fakeFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method ?? 'GET', auth: opts.headers?.Authorization });
    const { status = 200, body = '', headers = {} } = handler(url, opts) ?? {};
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  };
  return calls;
}
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const backend = () => createDaBackend({ org: 'acme', repo: 'site', token: 'tkn' });

test('publish previews first, then publishes, on the path without .html, with the token', async () => {
  const calls = fakeFetch(() => ({}));
  await backend().publish('/omnichannel/email/index.html');
  assert.deepEqual(calls.map(({ url, method }) => `${method} ${url}`), [
    'POST https://admin.hlx.page/preview/acme/site/main/omnichannel/email/index',
    'POST https://admin.hlx.page/live/acme/site/main/omnichannel/email/index',
  ]);
  assert.ok(calls.every((c) => c.auth === 'Bearer tkn'));
});

test('a failed publish names the step and the AEM error, and stops before publishing', async () => {
  const calls = fakeFetch(() => ({ status: 403, headers: { 'x-error': 'not authorized' } }));
  await assert.rejects(backend().publish('/about.html'), /Preview \/about\.html: HTTP 403 \(not authorized\)/);
  assert.equal(calls.length, 1);
  fakeFetch((url) => (url.includes('/live/') ? { status: 502 } : {}));
  await assert.rejects(backend().publish('/about.html'), /^Error: Publish \/about\.html: HTTP 502$/);
});

test('status counts only environments that answer 200 as previewed or published', async () => {
  fakeFetch(() => ({
    body: {
      preview: { status: 200, url: 'https://main--site--acme.aem.page/x', lastModified: 'p' },
      live: { status: 404, url: 'https://main--site--acme.aem.live/x' },
    },
  }));
  assert.deepEqual(await backend().status('/x.html'), { preview: { url: 'https://main--site--acme.aem.page/x', at: 'p' }, live: null });
});

test('read and list treat 404 as missing; other errors throw', async () => {
  fakeFetch(() => ({ status: 404 }));
  assert.equal(await backend().read('/nope.html'), null);
  assert.deepEqual(await backend().listDocs('/omnichannel'), []);
  fakeFetch(() => ({ status: 500 }));
  await assert.rejects(backend().read('/x.html'), /Read \/x\.html: HTTP 500/);
});

test('listDocs walks folders and returns site-relative html paths, sorted', async () => {
  fakeFetch((url) => ({
    body: url.endsWith('/omnichannel')
      ? [{ path: '/acme/site/omnichannel/email' }, { path: '/acme/site/omnichannel/b.html', ext: 'html' }, { path: '/acme/site/omnichannel/x.json', ext: 'json' }]
      : [{ path: '/acme/site/omnichannel/email/a.html', ext: 'html' }],
  }));
  assert.deepEqual(await backend().listDocs('/omnichannel'), ['/omnichannel/b.html', '/omnichannel/email/a.html']);
});

test('canWrite reads the x-da-actions header', async () => {
  fakeFetch(() => ({ headers: { 'x-da-actions': '/site/x.json=read,write' } }));
  assert.equal(await backend().canWrite('/x.json'), true);
  fakeFetch(() => ({ headers: { 'x-da-actions': '/site/x.json=read' } }));
  assert.equal(await backend().canWrite('/x.json'), false);
  fakeFetch(() => ({}));
  assert.equal(await backend().canWrite('/x.json'), false);
});

test('saving the site config without admin rights says so', async () => {
  fakeFetch(() => ({ status: 403 }));
  await assert.rejects(backend().writeConfig({}), /HTTP 403 \(you need config rights on the site\)/);
});

test('menu opens below, flips up when there is more room above, and scrolls when it fits nowhere', () => {
  assert.deepEqual(menuPosition({ top: 100, bottom: 120 }, 200, 800), { top: 124, maxHeight: 668 });
  assert.deepEqual(menuPosition({ top: 700, bottom: 720 }, 200, 800), { top: 496, maxHeight: 688 });
  // 400px window, button in the middle, 300px menu: fits neither side, opens below (more room) and
  // scrolls.
  const mid = menuPosition({ top: 180, bottom: 200 }, 300, 400);
  assert.equal(mid.top, 204);
  assert.equal(mid.maxHeight, 188);
  // Tiny window near the top: still a usable minimum height.
  assert.equal(menuPosition({ top: 10, bottom: 30 }, 300, 100).maxHeight, 80);
});
