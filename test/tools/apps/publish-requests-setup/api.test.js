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
// The setup app's config reads. A Helix 6 site keeps its DA config in config/editor/da.json on
// api.aem.live; admin.da.live answers for it too, but only after DA's own config permission
// check, which says nothing about the site's roles.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pingFetch, stubDaFetch } from '../../../fixtures/da-fetch-stub.js';
import { detectVersion, rowsOf } from '../../../../tools/apps/publish-requests-setup/model.js';
import fakeApiClock from '../../../fixtures/api-clock.js';

// api.js loads daFetch from da.live, so it is imported once the stub is in place.
const { readConfig, getWorkerBackend } = await import('../../../../tools/apps/publish-requests-setup/api.js');

// isHlx6 remembers each site's answer, so every test uses its own site names.
const HLX6 = ['org/hlx6-site', 'org/hlx6-denied'];
const EDITOR_DA = 'https://api.aem.live/org/sites/hlx6-site/config/editor/da.json';

describe('setup app config reads', () => {
  it('reads a Helix 6 site config from config/editor/da.json in DA sheet shape, never from DA', async (test) => {
    test.mock.method(global, 'fetch', pingFetch(HLX6));
    const calls = stubDaFetch((url) => (url === EDITOR_DA
      ? Response.json({
        data: [{ key: 'editor.path', value: '/x' }],
        library: [{ title: 'Request', path: '/tools/plugins/request-for-publish-v2/request-for-publish-v2.html' }],
        apps: [{ title: 'Inbox', path: '/tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2' }],
      })
      : new Response(null, { status: 403 })));
    const read = await readConfig('org', 'hlx6-site');
    assert.equal(read.status, 200);
    assert.equal(read.hlx6, true);
    assert.equal(detectVersion(read.config), 'v2');
    assert.deepEqual(rowsOf(read.config, 'data'), [{ key: 'editor.path', value: '/x' }]);
    assert.deepEqual(calls.map(({ url }) => url), [EDITOR_DA]);
  });

  it('reports a Helix 6 read that api.aem.live refuses with its status', async (test) => {
    test.mock.method(global, 'fetch', pingFetch(HLX6));
    const calls = stubDaFetch(() => new Response(null, { status: 403 }));
    assert.deepEqual({ ...await readConfig('org', 'hlx6-denied') }, { config: null, status: 403, hlx6: true });
    assert.deepEqual(calls.map(({ url }) => url), ['https://api.aem.live/org/sites/hlx6-denied/config/editor/da.json']);
  });

  it('keeps the org config on DA, without a ping', async (test) => {
    const ping = test.mock.method(global, 'fetch', pingFetch(HLX6));
    const calls = stubDaFetch(() => Response.json({ ':type': 'sheet', ':sheetname': 'library', data: [{ path: '/x' }] }));
    const read = await readConfig('org');
    assert.equal(read.status, 200);
    assert.deepEqual(rowsOf(read.config, 'library'), [{ path: '/x' }]);
    assert.deepEqual(calls.map(({ url }) => url), ['https://admin.da.live/config/org/']);
    assert.equal(ping.mock.callCount(), 0);
  });

  it('reads a legacy site from DA, as before', async (test) => {
    test.mock.method(global, 'fetch', pingFetch(HLX6));
    const calls = stubDaFetch((url) => (url.endsWith('/denied-site/')
      ? new Response(null, { status: 403 })
      : Response.json({
        ':names': ['library'],
        ':type': 'multi-sheet',
        library: { data: [{ path: '/tools/plugins/request-for-publish/request-for-publish.html' }] },
      })));
    const read = await readConfig('org', 'legacy-site');
    assert.equal(read.status, 200);
    assert.equal(read.hlx6, false);
    assert.equal(detectVersion(read.config), 'v1');
    assert.deepEqual({ ...await readConfig('org', 'denied-site') }, { config: null, status: 403, hlx6: false });
    assert.deepEqual(calls.map(({ url }) => url), [
      'https://admin.da.live/config/org/legacy-site/',
      'https://admin.da.live/config/org/denied-site/',
    ]);
  });

  it('reads the site from DA, as before, when the admin ping fails', async (test) => {
    test.mock.method(global, 'fetch', async () => { throw new TypeError('network'); });
    const calls = stubDaFetch(() => Response.json({}));
    const read = await readConfig('org', 'ping-down');
    assert.equal(read.hlx6, false);
    assert.deepEqual(calls.map(({ url }) => url), ['https://admin.da.live/config/org/ping-down/']);
  });

  it('reads where the worker says the site is, without a ping', async (test) => {
    const ping = test.mock.method(global, 'fetch', pingFetch(['org/da-pinned']));
    const calls = stubDaFetch(() => Response.json({}));
    assert.equal((await readConfig('org', 'pinned', { backend: 'hlx6' })).hlx6, true);
    assert.equal((await readConfig('org', 'da-pinned', { backend: 'legacy' })).hlx6, false);
    assert.deepEqual(calls.map(({ url }) => url), [
      'https://api.aem.live/org/sites/pinned/config/editor/da.json',
      'https://admin.da.live/config/org/da-pinned/',
    ]);
    assert.equal(ping.mock.callCount(), 0);
  });

  it('reads a Helix 6 config in the default cache mode, waiting while the site is busy', async (test) => {
    test.mock.method(global, 'fetch', pingFetch([]));
    fakeApiClock(test);
    const answers = [
      () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }),
      () => Response.json({ data: [{ key: 'editor.path', value: '/x' }] }),
    ];
    const calls = stubDaFetch(() => answers.shift()());
    const waits = [];
    const read = await readConfig('org', 'busy-config', { backend: 'hlx6', onWait: (ms) => waits.push(ms) });
    assert.equal(read.status, 200);
    assert.deepEqual(rowsOf(read.config, 'data'), [{ key: 'editor.path', value: '/x' }]);
    assert.equal(calls.length, 2);
    assert.deepEqual(waits, [60000, 0]);
  });

  it('says a Helix 6 site stayed busy', async (test) => {
    test.mock.method(global, 'fetch', pingFetch([]));
    fakeApiClock(test);
    stubDaFetch(() => new Response(null, { status: 429, headers: { 'retry-after': '60' } }));
    assert.deepEqual({ ...await readConfig('org', 'still-busy', { backend: 'hlx6' }) }, {
      config: null, status: 429, hlx6: true, busy: true,
    });
  });

  it('reports a network error on a Helix 6 read as a failed read, not a busy site', async (test) => {
    test.mock.method(global, 'fetch', pingFetch([]));
    fakeApiClock(test);
    stubDaFetch(() => new Response(null, { status: 500, statusText: 'Failed to fetch' }));
    assert.deepEqual({ ...await readConfig('org', 'offline', { backend: 'hlx6' }) }, {
      config: null, status: 500, hlx6: true,
    });
    stubDaFetch(() => { throw new TypeError('Failed to fetch'); });
    assert.deepEqual({ ...await readConfig('org', 'thrown-offline', { backend: 'hlx6' }) }, {
      config: null, status: 500, hlx6: true,
    });
  });
});

// /api/setup (Single Step) names no backend: the app asks GET /api/v2/backend.
describe('setup app worker backend', () => {
  it("asks the worker's GET /api/v2/backend with the user's token, on CI with env=ci", async (test) => {
    const seen = [];
    test.mock.method(global, 'fetch', async (url, init) => {
      seen.push([url, init.headers.Authorization]);
      return Response.json({ backend: 'legacy' });
    });
    global.window = { location: { search: '?env=ci', hostname: 'da.live' } };
    test.after(() => { delete global.window; });
    assert.equal(await getWorkerBackend('org', 'setup-backend', 'tok'), 'legacy');
    assert.deepEqual(seen, [[
      'https://publish-requests-ci.aem-poc-lab.workers.dev/api/v2/backend?org=org&site=setup-backend', 'Bearer tok',
    ]]);
  });
});
