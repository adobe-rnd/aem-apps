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
import { stubDaFetch } from '../../../fixtures/da-fetch-stub.js';
import { DA_FOLDER_REFUSAL } from '../../../../tools/shared/da-folder.js';

const load = () => import('../../../../tools/apps/publish-requests-inbox/api.js');
const PROXY = 'https://da-etc.adobeaem.workers.dev/cors';
const WORKER = 'https://publish-requests.aem-poc-lab.workers.dev';
const TOKEN = 'user-token';

/**
 * The worker's GET /api/v2/backend answer per site (`worker`: 'hlx6',
 * 'legacy', or an Error for no answer; a site it doesn't list gets a 404) and
 * the admin ping (Helix 6 for the `hlx6` sites, down for the `pingDown` ones).
 * Returns the worker asks.
 */
function sites(test, { worker = {}, hlx6 = [], pingDown = [] } = {}) {
  global.window = { location: { hostname: 'da.live', search: '' } };
  test.after(() => { delete global.window; });
  const asked = [];
  test.mock.method(global, 'fetch', async (url, init = {}) => {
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
  });
  return asked;
}

const published = () => Response.json({ links: { self: 'https://example.test/job' } }, { status: 202 });

// v1 worker answers can't name the backend, so with the user's token the inbox
// asks GET /api/v2/backend (publish-requests-worker#42): its answer wins, the
// admin ping decides when it can't say, and legacy stays the last resort.
describe('v1 inbox: the backend the worker names', () => {
  it('publishes and bulk publishes a site the worker pinned to Helix 6 on api.aem.live while the ping fails', async (test) => {
    const api = await load();
    sites(test, { worker: { pinned: 'hlx6' }, pingDown: ['pinned'] });
    const calls = stubDaFetch(published);
    assert.equal((await api.publishContent('org', 'pinned', '/drafts/x', TOKEN)).success, true);
    assert.equal((await api.bulkPublishContent('org', 'pinned', ['/a'], TOKEN)).success, true);
    assert.deepEqual(calls.map(({ url }) => url), [
      'https://api.aem.live/org/sites/pinned/live/drafts/x',
      'https://api.aem.live/org/sites/pinned/live/',
    ]);
    assert.deepEqual(JSON.parse(calls[1].opts.body), { paths: ['/a'], forceAsync: true });
  });

  it('versions a site the worker pinned to Helix 6 in the source bus while the ping fails', async (test) => {
    const api = await load();
    sites(test, { worker: { 'pinned-version': 'hlx6' }, pingDown: ['pinned-version'] });
    const calls = stubDaFetch(() => new Response(null, { status: 201 }));
    assert.equal((await api.createVersion('org', 'pinned-version', '/drafts/x', TOKEN)).success, true);
    assert.match(calls[0].url, /^https:\/\/api\.aem\.live\/org\/sites\/pinned-version\/source\/drafts\/x\.html\/\.versions\?comment=/);
  });

  it('reads a site the worker pinned to Helix 6 from api.aem.live, and finds it, while the ping fails', async (test) => {
    const api = await load();
    sites(test, { worker: { 'pinned-config': 'hlx6' }, pingDown: ['pinned-config'] });
    const calls = stubDaFetch((url) => Response.json(url.includes('api.aem.live')
      ? { 'publish-workflow-config': [{ pattern: '/*', approvers: 'a@example.com' }] } : {}));
    const { siteConfig } = await api.fetchDaConfigs('org', 'pinned-config', TOKEN);
    assert.equal(siteConfig['publish-workflow-config'].data.length, 1);
    assert.equal(await api.checkSiteExists('org', 'pinned-config', TOKEN), true);
    assert.deepEqual(calls.map(({ url }) => url).sort(), [
      'https://admin.da.live/config/org/',
      'https://api.aem.live/org/sites/pinned-config/config/editor/da.json',
    ]);
  });

  it('keeps a site an operator pinned to da on admin.hlx.page and DA, whatever the ping says', async (test) => {
    const api = await load();
    sites(test, { worker: { 'da-pinned': 'legacy' }, hlx6: ['da-pinned'] });
    const calls = stubDaFetch(published);
    await api.publishContent('org', 'da-pinned', '/drafts/x', TOKEN);
    await api.createVersion('org', 'da-pinned', '/drafts/x', TOKEN);
    assert.deepEqual(calls.map(({ url }) => url), [
      `${PROXY}?url=https://admin.hlx.page/live/org/da-pinned/main/drafts/x`,
      'https://admin.da.live/source/org/da-pinned/drafts/x.html',
      'https://admin.da.live/versionsource/org/da-pinned/drafts/x.html',
    ]);
  });

  it('publishes a legacy site exactly as before when the worker names it legacy', async (test) => {
    const api = await load();
    sites(test, { worker: { 'still-legacy': 'legacy' } });
    const calls = stubDaFetch(published);
    await api.publishContent('org', 'still-legacy', '/drafts/x', TOKEN);
    await api.bulkPublishContent('org', 'still-legacy', ['/a'], TOKEN);
    assert.deepEqual(calls.map(({ url, opts }) => [url, opts.body]), [
      [`${PROXY}?url=https://admin.hlx.page/live/org/still-legacy/main/drafts/x`, undefined],
      [`${PROXY}?url=https://admin.hlx.page/live/org/still-legacy/main/*`, JSON.stringify({ paths: ['/a'] })],
    ]);
  });

  it('follows the admin ping when the worker can\'t say, and keeps the v1 fallback when neither can', async (test) => {
    const api = await load();
    sites(test, {
      worker: { offline: new TypeError('Failed to fetch') }, hlx6: ['older-worker'], pingDown: ['nobody-knows', 'offline'],
    });
    const calls = stubDaFetch(published);
    await api.publishContent('org', 'older-worker', '/drafts/x', TOKEN);
    await api.publishContent('org', 'offline', '/drafts/x', TOKEN);
    await api.publishContent('org', 'nobody-knows', '/drafts/x', TOKEN);
    assert.deepEqual(calls.map(({ url }) => url), [
      'https://api.aem.live/org/sites/older-worker/live/drafts/x',
      `${PROXY}?url=https://admin.hlx.page/live/org/offline/main/drafts/x`,
      `${PROXY}?url=https://admin.hlx.page/live/org/nobody-knows/main/drafts/x`,
    ]);
  });

  it('asks the worker once per site, with the user\'s token', async (test) => {
    const api = await load();
    const asked = sites(test, { worker: { 'asked-once': 'hlx6' } });
    stubDaFetch(published);
    await api.publishContent('org', 'asked-once', '/drafts/x', TOKEN);
    await api.bulkPublishContent('org', 'asked-once', ['/a'], TOKEN);
    await api.createVersion('org', 'asked-once', '/drafts/x', TOKEN);
    assert.deepEqual(asked, [{ site: 'asked-once', authorization: `Bearer ${TOKEN}` }]);
  });
});

// A .da folder holds site configuration and Request Publish data, and on
// Helix 6 a previewed /.da/*.json is public: the inbox never publishes one.
describe('v1 inbox: paths in a .da folder', () => {
  it('never publishes a page in a .da folder, alone or in a bulk publish', async (test) => {
    const api = await load();
    sites(test);
    const calls = stubDaFetch(() => assert.fail('nothing may be published'));
    const single = await api.publishContent('org', 'any-site', '/.da/publish-workflow-requests.json', TOKEN);
    const bulk = await api.bulkPublishContent('org', 'any-site', ['/a', '/foo/.da/b'], TOKEN);
    assert.deepEqual([single.success, single.error], [false, DA_FOLDER_REFUSAL]);
    assert.deepEqual([bulk.success, bulk.error], [false, DA_FOLDER_REFUSAL]);
    assert.deepEqual(calls, []);
  });
});
