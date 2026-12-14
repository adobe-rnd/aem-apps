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
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as hlx6 from '../../../../tools/shared/hlx6.js';
import * as workflow from '../../../../tools/plugins/request-for-publish-v2/workflow.js';
import * as daFolder from '../../../../tools/shared/da-folder.js';
import fakeApiClock from '../../../fixtures/api-clock.js';

const source = readFileSync(new URL('../../../../tools/plugins/request-for-publish-v2/request-for-publish-v2.js', import.meta.url), 'utf8');
const makePanelSource = source.slice(source.indexOf('function makePanel('), source.indexOf('export default'));

function loadPanel(overrides = {}) {
  return vm.runInNewContext(`(${makePanelSource.trim()})`, {
    URL,
    Headers,
    document: { createElement: () => ({}) },
    window: { location: new URL('https://apps.example.com/') },
    setImsDetails: () => {},
    daFetch: () => assert.fail('Unexpected content request'),
    workerOrigin: () => 'https://worker.example.com',
    createWorkspaceActions: () => ({ save: async () => {} }),
    createClient: (options) => options,
    normalizeContext: workflow.normalizeContext,
    adminUrl: hlx6.adminUrl,
    isHlx6: async () => false,
    writeBackend: hlx6.writeBackend,
    pacedAemApiFetch: hlx6.pacedAemApiFetch,
    isRateLimited: hlx6.isRateLimited,
    SITE_BUSY: hlx6.SITE_BUSY,
    isDaFolderPath: daFolder.isDaFolderPath,
    DA_FOLDER_REFUSAL: daFolder.DA_FOLDER_REFUSAL,
    ...overrides,
  });
}

const flush = () => new Promise((resolve) => { setImmediate(resolve); });
const pageContext = { org: 'example', repo: 'website', path: '/drafts/page' };

// The client resolves the backend first (writeBackend) and hands it over with the page.
it('previews and publishes the page content ref through Admin', async () => {
  const calls = [];
  const makePanel = loadPanel({ daFetch: async (...args) => calls.push(args) });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  const page = {
    org: 'example', site: 'website', path: '/drafts/page.html', ref: 'release-42', backend: 'legacy',
  };
  await panel.client.preview(page);
  await panel.client.publish(page);
  assert.equal(calls.length, 2);
  ['preview', 'live'].forEach((operation, index) => {
    assert.equal(
      new URL(calls[index][0]).searchParams.get('url'),
      `https://admin.hlx.page/${operation}/example/website/release-42/drafts/page.html`,
    );
    assert.equal(calls[index][1].method, 'POST');
  });
});

// The last guard before Admin: whatever the client resolved, a page in a .da folder is never sent.
it('never previews or publishes a page in a .da folder', async () => {
  const makePanel = loadPanel({ daFetch: () => assert.fail('A .da page reached Admin') });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  await Promise.all(['hlx6', 'legacy'].map(async (backend) => {
    const page = {
      org: 'example', site: 'website', path: '/foo/.da/notes', ref: 'main', backend,
    };
    await assert.rejects(panel.client.preview(page), { message: daFolder.DA_FOLDER_REFUSAL });
    await assert.rejects(panel.client.publish(page), { message: daFolder.DA_FOLDER_REFUSAL });
  }));
});

it('uses plain fetch with the SDK bearer token and preserves worker JSON options', async () => {
  const calls = [];
  const response = { ok: true };
  const rejectDaFetch = () => assert.fail('Worker calls must not use DA fetch');
  const makePanel = loadPanel({
    daFetch: rejectDaFetch,
    fetch: async (...args) => { calls.push(args); return response; },
  });
  const panel = makePanel({
    context: {}, token: 'sdk-token', actions: { daFetch: rejectDaFetch },
  });
  const options = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Request-ID': 'request-42' },
    body: JSON.stringify({ org: 'example', site: 'website', path: '/drafts/page' }),
    credentials: 'omit',
  };
  const href = 'https://worker.example.com/api/v2/requests';
  assert.equal(await panel.client.request(href, options), response);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], href);
  const sent = calls[0][1];
  assert.equal(sent.method, options.method);
  assert.equal(sent.body, options.body);
  assert.equal(sent.credentials, options.credentials);
  const headers = new Headers(sent.headers);
  assert.equal(headers.get('Authorization'), 'Bearer sdk-token');
  assert.equal(headers.get('Content-Type'), 'application/json');
  assert.equal(headers.get('X-Request-ID'), 'request-42');
  assert.equal(options.headers.Authorization, undefined);
});

it('returns worker GET 401 responses without invoking either DA fetch', async () => {
  const response = { ok: false, status: 401 };
  const rejectDaFetch = () => assert.fail('Worker 401 must not invoke DA sign-in');
  const makePanel = loadPanel({
    daFetch: rejectDaFetch,
    fetch: async (href, options) => {
      assert.equal(href, 'https://worker.example.com/api/v2/config');
      assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer sdk-token');
      return response;
    },
  });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  assert.equal(await panel.client.request('https://worker.example.com/api/v2/config'), response);
});

it('retains host DA fetch for Admin preview and live calls', async () => {
  const calls = [];
  const makePanel = loadPanel({
    daFetch: () => assert.fail('Host DA fetch should take precedence for Admin'),
    fetch: () => assert.fail('Admin calls must not use plain worker fetch'),
    setImsDetails: (token) => assert.equal(token, 'sdk-token'),
  });
  const panel = makePanel({
    context: {},
    token: 'sdk-token',
    actions: { daFetch: async (...args) => calls.push(args) },
  });
  const page = {
    org: 'example', site: 'website', path: '/drafts/page', ref: 'main', backend: 'legacy',
  };
  await panel.client.preview(page);
  await panel.client.publish(page);
  assert.equal(calls.length, 2);
  ['preview', 'live'].forEach((operation, index) => {
    assert.equal(new URL(calls[index][0]).origin, 'https://da-etc.adobeaem.workers.dev');
    assert.equal(
      new URL(calls[index][0]).searchParams.get('url'),
      `https://admin.hlx.page/${operation}/example/website/main/drafts/page`,
    );
    // Legacy sites keep the exact request they sent before Helix 6 support.
    assert.equal(
      calls[index][0],
      `https://da-etc.adobeaem.workers.dev/cors?url=${encodeURIComponent(`https://admin.hlx.page/${operation}/example/website/main/drafts/page`)}`,
    );
    assert.equal(calls[index][1].method, 'POST');
  });
});

it('previews and publishes Helix 6 pages on api.aem.live without the proxy', async () => {
  const calls = [];
  const pinged = [];
  const makePanel = loadPanel({
    isHlx6: async (org, site) => { pinged.push(`${org}/${site}`); return true; },
    daFetch: () => assert.fail('Host DA fetch should take precedence for Admin'),
    fetch: () => assert.fail('Admin calls must not use plain worker fetch'),
  });
  const panel = makePanel({
    context: {},
    token: 'sdk-token',
    actions: { daFetch: async (...args) => calls.push(args) },
  });
  const page = {
    org: 'example', site: 'website', path: '/drafts/page', ref: 'release-42', backend: 'hlx6',
  };
  await panel.client.preview(page);
  await panel.client.publish(page);
  // api.aem.live has no ref in the path; the ref only picks the aem.page host.
  assert.deepEqual(calls.map(([href, options]) => [href, options.method]), [
    ['https://api.aem.live/example/sites/website/preview/drafts/page', 'POST'],
    ['https://api.aem.live/example/sites/website/live/drafts/page', 'POST'],
  ]);
  // The page carries the backend the client resolved: no ping of its own.
  assert.deepEqual(pinged, []);
});

it('previews a Helix 6 /media file with its extension', async () => {
  const calls = [];
  const makePanel = loadPanel({
    isHlx6: async () => true,
    daFetch: async (...args) => calls.push(args),
  });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  await panel.client.preview({
    org: 'example', site: 'website', path: '/docs/guide.pdf', ref: 'main', file: true, backend: 'hlx6',
  });
  assert.equal(calls[0][0], 'https://api.aem.live/example/sites/website/preview/docs/guide.pdf');
});

// A failed ping used to send a Helix 6 write to admin.hlx.page. Without a
// resolved backend nothing is previewed or published.
it('refuses to preview or publish a page without a resolved backend', async () => {
  const calls = [];
  const makePanel = loadPanel({ daFetch: async (...args) => calls.push(args) });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  await Promise.all(['unknown', undefined].map(async (backend) => {
    const page = {
      org: 'example', site: 'ping-down', path: '/drafts/page', ref: 'main', backend,
    };
    await assert.rejects(panel.client.preview(page));
    await assert.rejects(panel.client.publish(page));
  }));
  assert.deepEqual(calls, []);
});

it('gives the client the shared policy for where to preview and publish', async () => {
  const seen = [];
  const makePanel = loadPanel({
    writeBackend: async (...args) => { seen.push(args); return 'hlx6'; },
  });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  const page = { org: 'example', site: 'website', path: '/drafts/page' };
  assert.equal(await panel.client.resolveBackend(page, 'legacy'), 'hlx6');
  assert.deepEqual(seen, [['example', 'website', 'legacy']]);
});

it('holds the comparison back once the admin ping finds a Helix 6 site', async () => {
  let answer;
  const pinged = [];
  const opened = [];
  const makePanel = loadPanel({
    createWorkspaceActions: workflow.createWorkspaceActions,
    isHlx6: (org, site) => {
      pinged.push(`${org}/${site}`);
      return new Promise((resolve) => { answer = resolve; });
    },
  });
  const panel = makePanel({
    context: pageContext,
    token: 'sdk-token',
    actions: { openComparison: (selection) => { opened.push(selection); } },
  });
  assert.deepEqual(pinged, ['example/website']);
  // Until the ping answers, the site counts as legacy.
  assert.equal(panel.workspace.canCompare, true);
  answer(true);
  await flush();
  assert.equal(panel.workspace.canCompare, false);
  assert.match(panel.workspace.compareComingSoon, /Helix 6/);
  await assert.rejects(panel.workspace.review('approver'), /Helix 6/);
  assert.deepEqual(opened, []);
});

it('keeps the comparison when the admin ping finds a legacy site or fails', async () => {
  const pings = [
    async () => false,
    (org, site) => hlx6.isHlx6(org, site, async () => new Response(null, { status: 503 })),
  ];
  await Promise.all(pings.map(async (ping, index) => {
    const answers = [];
    const opened = [];
    const makePanel = loadPanel({
      createWorkspaceActions: workflow.createWorkspaceActions,
      isHlx6: (org, site) => {
        const answer = ping(org, site);
        answers.push(answer);
        return answer;
      },
    });
    const panel = makePanel({
      context: { ...pageContext, repo: `compare-legacy-${index}` },
      token: 'sdk-token',
      actions: { openComparison: (selection) => { opened.push(selection); } },
    });
    assert.equal(answers.length, 1);
    await Promise.all(answers);
    await flush();
    assert.equal(panel.workspace.canCompare, true);
    assert.equal(panel.workspace.compareComingSoon, '');
    await panel.workspace.review('approver');
    assert.deepEqual(opened, [{ candidate: 'preview', baseline: 'live' }]);
  }));
});

it('does not ping for a context the panel cannot use', async () => {
  const pinged = [];
  const makePanel = loadPanel({ isHlx6: async (org, site) => { pinged.push(`${org}/${site}`); return true; } });
  makePanel({ context: { org: 'example', path: '/drafts/page' }, token: 'sdk-token', actions: {} });
  makePanel({ context: undefined, token: 'sdk-token', actions: {} });
  await flush();
  assert.deepEqual(pinged, []);
});

// Helix 6 preview and publish go at the site's pace and wait while the API host
// rate-limits it (429).
it('waits for a busy Helix 6 site, then previews', async (test) => {
  fakeApiClock(test);
  const answers = [
    () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }),
    () => new Response(null, { status: 200 }),
  ];
  const calls = [];
  const makePanel = loadPanel({
    daFetch: async (...args) => { calls.push(args); return answers.shift()(); },
  });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  const waits = [];
  const resp = await panel.client.preview({
    org: 'example', site: 'busy-then-ok', path: '/drafts/page', ref: 'main', backend: 'hlx6',
  }, { onWait: (ms) => waits.push(ms) });
  assert.equal(resp.status, 200);
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, [60000, 0]);
});

it('gives up on a Helix 6 site that stays busy with the busy message', async (test) => {
  fakeApiClock(test);
  const calls = [];
  const makePanel = loadPanel({
    daFetch: async (...args) => {
      calls.push(args);
      return new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    },
  });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  await assert.rejects(panel.client.preview({
    org: 'example', site: 'still-busy', path: '/drafts/page', ref: 'main', backend: 'hlx6',
  }), { message: hlx6.SITE_BUSY, rateLimited: true });
  assert.equal(calls.length, 2);
});

it('answers a network error on a Helix 6 preview as it is: sent once, not the busy message', async (test) => {
  fakeApiClock(test);
  const calls = [];
  const makePanel = loadPanel({
    daFetch: async (...args) => {
      calls.push(args);
      return new Response(null, { status: 500, statusText: 'Failed to fetch' });
    },
  });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  const resp = await panel.client.preview({
    org: 'example', site: 'offline', path: '/drafts/page', ref: 'main', backend: 'hlx6',
  });
  assert.equal(resp.status, 500);
  assert.equal(calls.length, 1);
});

// The workflow checks the request again just before it publishes, so a publish
// goes out at most once and the user's next click checks again.
it('publishes on a busy Helix 6 site at most once, and not while the site is paused', async (test) => {
  fakeApiClock(test);
  const calls = [];
  const makePanel = loadPanel({
    daFetch: async (...args) => {
      calls.push(args);
      return new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    },
  });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  const page = {
    org: 'example', site: 'busy-live', path: '/drafts/page', ref: 'main', backend: 'hlx6',
  };
  await assert.rejects(panel.client.publish(page), { message: hlx6.SITE_BUSY, rateLimited: true });
  await assert.rejects(panel.client.publish(page), { message: hlx6.SITE_BUSY, rateLimited: true });
  assert.equal(calls.length, 1);
});

it('keeps a legacy preview as before: no wait, no retry', async (test) => {
  fakeApiClock(test);
  const calls = [];
  const makePanel = loadPanel({
    daFetch: async (...args) => {
      calls.push(args);
      return new Response(null, { status: 500, statusText: 'Failed to fetch' });
    },
  });
  const panel = makePanel({ context: {}, token: 'sdk-token', actions: {} });
  const resp = await panel.client.preview({
    org: 'example', site: 'legacy-busy', path: '/drafts/page', ref: 'main', backend: 'legacy',
  });
  assert.equal(resp.status, 500);
  assert.equal(calls.length, 1);
});
