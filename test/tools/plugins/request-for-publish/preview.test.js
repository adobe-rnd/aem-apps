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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pingFetch, stubDaFetch } from '../../../fixtures/da-fetch-stub.js';
import { DA_FOLDER_REFUSAL } from '../../../../tools/shared/da-folder.js';
import fakeApiClock from '../../../fixtures/api-clock.js';

const PROXY = 'https://da-etc.adobeaem.workers.dev/cors';
const load = () => import('../../../../tools/plugins/request-for-publish/utils.js');

it('previews a legacy page through the proxied admin.hlx.page call', async (test) => {
  const { previewContent } = await load();
  test.mock.method(global, 'fetch', pingFetch(['org/hlx6-site']));
  const calls = stubDaFetch(() => new Response(null, { status: 200 }));
  assert.deepEqual(await previewContent('org', 'legacy-site', '/drafts/x'), { success: true, backend: 'legacy' });
  const target = 'https://admin.hlx.page/preview/org/legacy-site/main/drafts/x';
  assert.deepEqual(calls.map(({ url, opts }) => [url, opts.method]), [
    [`${PROXY}?url=${encodeURIComponent(target)}`, 'POST'],
  ]);
});

it('previews a Helix 6 page on api.aem.live', async (test) => {
  const { previewContent } = await load();
  test.mock.method(global, 'fetch', pingFetch(['org/hlx6-site']));
  const calls = stubDaFetch(() => new Response(null, { status: 200 }));
  assert.deepEqual(await previewContent('org', 'hlx6-site', 'drafts/x'), { success: true, backend: 'hlx6' });
  assert.deepEqual(calls.map(({ url, opts }) => [url, opts.method]), [
    ['https://api.aem.live/org/sites/hlx6-site/preview/drafts/x', 'POST'],
  ]);
});

it('previews through the proxied admin.hlx.page call when the admin ping fails', async (test) => {
  const { previewContent } = await load();
  test.mock.method(global, 'fetch', async () => new Response(null, { status: 503, headers: { 'retry-after': '0' } }));
  const calls = stubDaFetch(() => new Response(null, { status: 200 }));
  assert.deepEqual(await previewContent('org', 'ping-down', '/drafts/x'), { success: true, backend: 'legacy' });
  const target = 'https://admin.hlx.page/preview/org/ping-down/main/drafts/x';
  assert.deepEqual(calls.map(({ url, opts }) => [url, opts.method]), [
    [`${PROXY}?url=${encodeURIComponent(target)}`, 'POST'],
  ]);
});

// v1 worker answers can't name the backend, so with the user's token the plugin
// asks GET /api/v2/backend (publish-requests-worker#42): its answer wins, the
// admin ping decides when it can't say, and legacy stays the last resort.
describe('the backend the worker names', () => {
  const WORKER = 'https://publish-requests.aem-poc-lab.workers.dev';
  const legacyProxy = (site) => `${PROXY}?url=${encodeURIComponent(`https://admin.hlx.page/preview/org/${site}/main/drafts/x`)}`;

  /**
   * The worker's answer per site (`worker`: 'hlx6', 'legacy', or an Error for
   * no answer; a site it doesn't list gets a 404) and the admin ping (Helix 6
   * for the `hlx6` sites, down for the `pingDown` ones).
   */
  function sites({ worker = {}, hlx6 = [], pingDown = [] } = {}) {
    const asked = [];
    const fetchFn = async (url, init = {}) => {
      const ask = new RegExp(`^${WORKER}/api/v2/backend\\?org=org&site=([^&]+)$`).exec(url);
      if (ask) {
        asked.push({ site: ask[1], authorization: init.headers?.Authorization });
        const answer = worker[ask[1]];
        if (answer instanceof Error) throw answer;
        return answer ? Response.json({ backend: answer }) : Response.json({ error: 'Not found' }, { status: 404 });
      }
      const ping = /^https:\/\/admin\.hlx\.page\/ping\/org\/([^/]+)$/.exec(url);
      if (!ping) throw new Error(`unexpected fetch ${url}`);
      if (pingDown.includes(ping[1])) return new Response(null, { status: 503 });
      const headers = hlx6.includes(ping[1]) ? { 'x-api-upgrade-available': 'true' } : {};
      return new Response(null, { status: 200, headers });
    };
    return { fetchFn, asked };
  }

  async function preview(test, setup, site) {
    const { previewContent } = await load();
    const { fetchFn, asked } = sites(setup);
    test.mock.method(global, 'fetch', fetchFn);
    global.window = { location: { hostname: 'da.live', search: '' } };
    try {
      const calls = stubDaFetch(() => new Response(null, { status: setup.previewStatus ?? 200 }));
      const result = await previewContent('org', site, '/drafts/x', 'user-token');
      return { result, asked, urls: calls.map(({ url }) => url) };
    } finally {
      delete global.window;
    }
  }

  it('previews a site the worker pinned to Helix 6 on api.aem.live while the admin ping fails', async (test) => {
    const { result, asked, urls } = await preview(test, { worker: { pinned: 'hlx6' }, pingDown: ['pinned'] }, 'pinned');
    assert.deepEqual(result, { success: true, backend: 'hlx6' });
    assert.deepEqual(urls, ['https://api.aem.live/org/sites/pinned/preview/drafts/x']);
    assert.deepEqual(asked, [{ site: 'pinned', authorization: 'Bearer user-token' }]);
  });

  it('previews a site an operator pinned to da on admin.hlx.page, whatever the ping says', async (test) => {
    const { result, urls } = await preview(test, { worker: { 'da-pinned': 'legacy' }, hlx6: ['da-pinned'] }, 'da-pinned');
    assert.deepEqual(result, { success: true, backend: 'legacy' });
    assert.deepEqual(urls, [legacyProxy('da-pinned')]);
  });

  it('previews a legacy site exactly as before when the worker names it legacy', async (test) => {
    const { result, urls } = await preview(test, { worker: { 'still-legacy': 'legacy' } }, 'still-legacy');
    assert.deepEqual(result, { success: true, backend: 'legacy' });
    assert.deepEqual(urls, [legacyProxy('still-legacy')]);
  });

  it('follows the admin ping when the worker can\'t say', async (test) => {
    const older = await preview(test, { hlx6: ['older-worker'] }, 'older-worker');
    assert.deepEqual(older.result, { success: true, backend: 'hlx6' });
    const offline = await preview(test, { worker: { offline: new TypeError('Failed to fetch') } }, 'offline');
    assert.deepEqual(offline.urls, [legacyProxy('offline')]);
  });

  it('keeps the v1 fallback to admin.hlx.page when neither the worker nor the ping can say', async (test) => {
    const { result, urls } = await preview(test, { pingDown: ['nobody-knows'] }, 'nobody-knows');
    assert.deepEqual(result, { success: true, backend: 'legacy' });
    assert.deepEqual(urls, [legacyProxy('nobody-knows')]);
  });

  it('reports a failed preview with the backend it ran on', async (test) => {
    const { result } = await preview(test, { worker: { failing: 'hlx6' }, previewStatus: 503 }, 'failing');
    assert.deepEqual(result, { success: false, error: 'Preview failed (503)', backend: 'hlx6' });
  });
});

it('refuses a page in a .da folder without asking the worker, pinging or previewing', async (test) => {
  const { previewContent } = await load();
  test.mock.method(global, 'fetch', async () => assert.fail('nothing may be asked'));
  const calls = stubDaFetch(() => assert.fail('nothing may be previewed'));
  assert.deepEqual(
    await previewContent('org', 'any-site', '/.da/publish-workflow-requests.json', 'user-token'),
    { success: false, error: DA_FOLDER_REFUSAL },
  );
  assert.deepEqual(calls, []);
});

// The API host rate-limits a site for 60 s (429). The plugin waits for the site,
// then says it is busy.
describe('a Helix 6 preview while the site is rate-limited', () => {
  const SITE = (name) => `https://api.aem.live/org/sites/${name}/preview/drafts/x`;

  async function previewBusy(test, site, answers) {
    const { previewContent } = await load();
    test.mock.method(global, 'fetch', pingFetch([`org/${site}`]));
    fakeApiClock(test);
    const calls = stubDaFetch(() => (answers.length > 1 ? answers.shift() : answers[0])());
    const waits = [];
    const result = await previewContent('org', site, '/drafts/x', undefined, { onWait: (ms) => waits.push(ms) });
    return { result, calls, waits };
  }

  it('waits for the site and previews', async (test) => {
    const { result, calls, waits } = await previewBusy(test, 'busy-then-ok', [
      () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }),
      () => new Response(null, { status: 200 }),
    ]);
    assert.deepEqual(result, { success: true, backend: 'hlx6' });
    assert.deepEqual(calls.map(({ url, opts }) => [url, opts.method]), [
      [SITE('busy-then-ok'), 'POST'], [SITE('busy-then-ok'), 'POST'],
    ]);
    assert.deepEqual(waits, [60000, 0]);
  });

  it('says the site is busy after one retry', async (test) => {
    const { result, calls } = await previewBusy(test, 'still-busy', [
      () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }),
    ]);
    assert.deepEqual(result, {
      success: false, busy: true, error: 'The site is busy right now. Try again in about a minute.', backend: 'hlx6',
    });
    assert.equal(calls.length, 2);
  });

  it('reports a network error as a failed preview, sent once, not a busy site', async (test) => {
    const { result, calls, waits } = await previewBusy(test, 'net-error', [
      () => new Response(null, { status: 500, statusText: 'Failed to fetch' }),
    ]);
    assert.deepEqual(result, { success: false, error: 'Preview failed (500)', backend: 'hlx6' });
    assert.equal(calls.length, 1);
    assert.deepEqual(waits, []);
  });

  it('keeps a legacy preview as before: no wait, no retry', async (test) => {
    const { previewContent } = await load();
    test.mock.method(global, 'fetch', pingFetch([]));
    fakeApiClock(test);
    const calls = stubDaFetch(() => new Response(null, { status: 500, statusText: 'Failed to fetch' }));
    assert.deepEqual(
      await previewContent('org', 'legacy-busy', '/drafts/x'),
      { success: false, error: 'Preview failed (500)', backend: 'legacy' },
    );
    assert.equal(calls.length, 1);
  });
});
