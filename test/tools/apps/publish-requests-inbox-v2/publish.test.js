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
import describeInboxPublish from '../../../fixtures/inbox-publish-cases.js';
import { pingFetch, stubDaFetch } from '../../../fixtures/da-fetch-stub.js';
import fakeApiClock from '../../../fixtures/api-clock.js';
import { DA_FOLDER_REFUSAL } from '../../../../tools/shared/da-folder.js';

const load = () => import('../../../../tools/apps/publish-requests-inbox-v2/api.js');

describeInboxPublish('publish-requests-inbox-v2 publish', load);

const PROXY = 'https://da-etc.adobeaem.workers.dev/cors';

/**
 * The worker and the admin ping in one fetch: the worker's page lookup names
 * `backend` (left out when undefined), the ping answers `ping` ('hlx6',
 * 'legacy', or an HTTP status for a failure).
 */
function workerAndPing(test, { backend, ping }) {
  global.window = { location: { hostname: 'localhost', search: '' } };
  test.after(() => { delete global.window; });
  test.mock.method(global, 'fetch', async (href) => {
    if (href.startsWith('https://admin.hlx.page/ping/')) {
      if (typeof ping === 'number') return new Response(null, { status: ping });
      return new Response(null, { status: 200, headers: ping === 'hlx6' ? { 'x-api-upgrade-available': 'true' } : {} });
    }
    const path = new URL(href).searchParams.get('path');
    return Response.json({ requests: [{ path, status: 'pending' }], ...(backend !== undefined && { backend }) });
  });
}

// worker#42 names where it keeps the site on every v2 answer: the inbox
// publishes there, and the page's own ping is only a fallback.
describe('publish-requests-inbox-v2 publish backend', () => {
  it('publishes on the backend the worker named, over the page ping', async (test) => {
    const api = await load();
    workerAndPing(test, { backend: 'hlx6', ping: 'legacy' });
    const calls = stubDaFetch(() => Response.json({ live: { status: 200 } }));
    await api.checkPublishRequest('org', 'named-hlx6', '/drafts/x', 'token');
    assert.equal((await api.publishContent('org', 'named-hlx6', '/drafts/x')).success, true);
    assert.deepEqual(calls.map(({ url }) => url), ['https://api.aem.live/org/sites/named-hlx6/live/drafts/x']);
  });

  it('keeps a site the worker calls legacy on admin.hlx.page, whatever the ping says', async (test) => {
    const api = await load();
    workerAndPing(test, { backend: 'legacy', ping: 'hlx6' });
    const calls = stubDaFetch(() => Response.json({ links: { self: 'https://admin.hlx.page/job/x' } }, { status: 202 }));
    await api.checkPublishRequest('org', 'named-legacy', '/drafts/x', 'token');
    await api.publishContent('org', 'named-legacy', '/drafts/x');
    await api.bulkPublishContent('org', 'named-legacy', ['/drafts/x']);
    assert.deepEqual(calls.map(({ url }) => url), [
      `${PROXY}?url=https://admin.hlx.page/live/org/named-legacy/main/drafts/x`,
      `${PROXY}?url=https://admin.hlx.page/live/org/named-legacy/main/*`,
    ]);
  });

  it('publishes on admin.hlx.page, as before Helix 6, while the worker says unknown and the ping has no answer', async (test) => {
    const api = await load();
    workerAndPing(test, { backend: 'unknown', ping: 503 });
    const calls = stubDaFetch(() => Response.json({}));
    await api.checkPublishRequest('org', 'nobody-knows', '/drafts/x', 'token');
    const single = await api.publishContent('org', 'nobody-knows', '/drafts/x');
    const bulk = await api.bulkPublishContent('org', 'nobody-knows', ['/drafts/x']);
    assert.deepEqual([single.success, bulk.success], [true, true]);
    assert.deepEqual(calls.map(({ url }) => url), [
      `${PROXY}?url=https://admin.hlx.page/live/org/nobody-knows/main/drafts/x`,
      `${PROXY}?url=https://admin.hlx.page/live/org/nobody-knows/main/*`,
    ]);
  });

  it('versions on the backend the worker named', async (test) => {
    const api = await load();
    workerAndPing(test, { backend: 'hlx6', ping: 'legacy' });
    const calls = stubDaFetch(() => new Response(null, { status: 201 }));
    await api.checkPublishRequest('org', 'version-hlx6', '/drafts/x', 'token');
    assert.equal((await api.createVersion('org', 'version-hlx6', '/drafts/x')).success, true);
    assert.match(calls[0].url, /^https:\/\/api\.aem\.live\/org\/sites\/version-hlx6\/source\/drafts\/x\.html\/\.versions\?comment=/);
  });
});

// A bulk publish job is the inbox's only record of which pages went live: a single failed status
// read must not end the watch, Helix 6 jobs can also end cancelled or expired, and what the job
// already reported per path is kept. Polling only reads: the bulk POST is never sent again.
describe('publish-requests-inbox-v2 job polling', () => {
  // A read that never answers holds no timer: keep the test's own timeout alive.
  const keepAlive = (test) => {
    const timer = setInterval(() => {}, 100);
    test.after(() => clearInterval(timer));
  };

  const self = 'https://api.aem.live/org/sites/hlx6-site/jobs/live-publish/job-1';
  const resources = [{ path: '/a', status: 200 }];
  const onlyReads = (calls) => calls.every(({ url, opts }) => url === `${self}/details` && !opts.method);

  it('keeps polling through 429, 5xx and network errors until the job ends', async (test) => {
    const api = await load();
    fakeApiClock(test);
    const answers = [
      () => new Response('', { status: 503 }),
      () => Response.json({ state: 'running', data: { resources: [] } }),
      () => new Response('', { status: 429 }),
      () => { throw new TypeError('Failed to fetch'); },
      () => Response.json({ state: 'stopped', data: { resources } }),
    ];
    const calls = stubDaFetch(() => answers.shift()());
    const result = await api.pollJobStatus(self, { maxWaitMs: 5000, intervalMs: 1 });
    assert.equal(result.success, true);
    assert.deepEqual(result.job.data.resources, resources);
    assert.equal(calls.length, 5);
    assert.equal(onlyReads(calls), true);
  });

  it('waits out the rate limit, giving the watch that much more time, and says so', async (test) => {
    const api = await load();
    fakeApiClock(test);
    const answers = [
      () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }),
      () => new Response(null, { status: 500, statusText: 'Failed to fetch' }),
      () => Response.json({ state: 'stopped', data: { resources } }),
    ];
    const calls = stubDaFetch(() => answers.shift()());
    const waits = [];
    const onWait = (ms) => waits.push(ms);
    const result = await api.pollJobStatus(self, { maxWaitMs: 5000, intervalMs: 1, onWait });
    assert.equal(result.success, true);
    assert.equal(calls.length, 3);
    assert.deepEqual(waits, [60000, 0]);
  });

  it('says the site was busy when the rate limit outlasts the watch', async (test) => {
    const api = await load();
    fakeApiClock(test);
    let first = true;
    stubDaFetch(() => {
      if (!first) return new Response(null, { status: 429, headers: { 'retry-after': '60' } });
      first = false;
      return Response.json({ state: 'running', data: { resources } });
    });
    const result = await api.pollJobStatus(self, { maxWaitMs: 60000, intervalMs: 2000 });
    assert.equal(result.success, false);
    assert.deepEqual(result.job.data.resources, resources);
    assert.equal(result.error, 'The site is busy right now, so the publish job could not be checked.');
  });

  ['cancelled', 'expired'].forEach((state) => {
    it(`ends when the job is ${state}, keeping what it reported per path`, async () => {
      const api = await load();
      const calls = stubDaFetch(() => Response.json({ state, data: { resources } }));
      const result = await api.pollJobStatus(self, { maxWaitMs: 5000, intervalMs: 1 });
      assert.equal(result.success, false);
      assert.deepEqual(result.job.data.resources, resources);
      assert.match(result.error, new RegExp(state));
      assert.equal(calls.length, 1);
    });
  });

  // On the pacer's clock: a read can't start past the watch's time.
  it('keeps the last outcomes it read when the watch ends without another answer', async (test) => {
    const api = await load();
    fakeApiClock(test);
    let first = true;
    const calls = stubDaFetch(() => {
      if (!first) return new Response('', { status: 503 });
      first = false;
      return Response.json({ state: 'running', data: { resources } });
    });
    const result = await api.pollJobStatus(self, { maxWaitMs: 150, intervalMs: 1 });
    assert.equal(result.success, false);
    assert.deepEqual(result.job.data.resources, resources);
    // It read the job again after the 503 rather than stopping there.
    assert.equal(calls.length >= 2, true);
    assert.equal(onlyReads(calls), true);
  });

  // A read that never answers can't hold the watch past its time.
  it('ends at its time when a read never answers, aborting it', { timeout: 5000 }, async (test) => {
    const api = await load();
    fakeApiClock(test);
    keepAlive(test);
    let signal;
    stubDaFetch((url, opts = {}) => {
      ({ signal } = opts);
      return new Promise(() => {});
    });
    const result = await api.pollJobStatus(self, { maxWaitMs: 50, intervalMs: 1 });
    assert.equal(result.success, false);
    assert.equal(signal?.aborted, true);
  });

  it('ends at its time when a legacy job read never answers, aborting it', { timeout: 5000 }, async (test) => {
    const api = await load();
    keepAlive(test);
    let signal;
    stubDaFetch((url, opts = {}) => {
      ({ signal } = opts);
      return new Promise(() => {});
    });
    const legacyJob = 'https://admin.hlx.page/job/org/site/main/live/job-1';
    const result = await api.pollJobStatus(legacyJob, { maxWaitMs: 50, intervalMs: 1 });
    assert.equal(result.success, false);
    assert.equal(signal?.aborted, true);
  });

  it('stops at once when the job read is refused', async () => {
    const api = await load();
    const calls = stubDaFetch(() => new Response('', { status: 404 }));
    const result = await api.pollJobStatus(self, { maxWaitMs: 5000, intervalMs: 1 });
    assert.equal(result.success, false);
    assert.equal(calls.length, 1);
  });
});

// A .da folder holds site configuration and Request Publish data, and on
// Helix 6 a previewed /.da/*.json is public: the inbox never publishes one.
describe('publish-requests-inbox-v2 paths in a .da folder', () => {
  it('never publishes a page in a .da folder, alone or in a bulk publish', async (test) => {
    const api = await load();
    test.mock.method(global, 'fetch', async () => assert.fail('nothing may be asked'));
    const calls = stubDaFetch(() => assert.fail('nothing may be published'));
    const single = await api.publishContent('org', 'any-site', '/.da/publish-workflow-requests.json');
    const bulk = await api.bulkPublishContent('org', 'any-site', ['/a', '/foo/.da/b']);
    assert.deepEqual([single.success, single.error], [false, DA_FOLDER_REFUSAL]);
    assert.deepEqual([bulk.success, bulk.error], [false, DA_FOLDER_REFUSAL]);
    assert.deepEqual(calls, []);
  });
});

// The API host rate-limits a Helix 6 site for 60 s (429). The inbox publishes at
// most once (the user's next click checks the request again) and says the site
// is busy.
describe('publish-requests-inbox-v2 publishing while a Helix 6 site is busy', () => {
  const BUSY = 'The site is busy right now. Try again in about a minute.';
  const limited = () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
  const blocked = () => new Response(null, { status: 500, statusText: 'Failed to fetch' });

  it('publishes at most once and says the site is busy at once, for one page and in bulk', async (test) => {
    const api = await load();
    test.mock.method(global, 'fetch', pingFetch(['org/busy-publish']));
    const clock = fakeApiClock(test);
    const calls = stubDaFetch(limited);
    assert.deepEqual(await api.publishContent('org', 'busy-publish', '/drafts/x'), { success: false, error: BUSY });
    assert.deepEqual(calls.map(({ url }) => url), ['https://api.aem.live/org/sites/busy-publish/live/drafts/x']);
    assert.deepEqual(clock.sleeps, []);
    const later = stubDaFetch(blocked);
    assert.deepEqual(await api.bulkPublishContent('org', 'busy-publish', ['/a']), { success: false, error: BUSY });
    assert.equal(later.length, 0);
  });

  it('reports a network error as a failed publish, not a busy site, for one page and in bulk', async (test) => {
    const api = await load();
    test.mock.method(global, 'fetch', pingFetch(['org/net-error']));
    fakeApiClock(test);
    const calls = stubDaFetch(blocked);
    const single = await api.publishContent('org', 'net-error', '/drafts/x');
    assert.equal(single.success, false);
    assert.match(single.error, /^Publish failed: 500/);
    assert.deepEqual(calls.map(({ url }) => url), ['https://api.aem.live/org/sites/net-error/live/drafts/x']);
    const bulkCalls = stubDaFetch(blocked);
    const bulk = await api.bulkPublishContent('org', 'net-error', ['/a']);
    assert.equal(bulk.success, false);
    assert.match(bulk.error, /^Bulk publish failed: 500/);
    assert.deepEqual(bulkCalls.map(({ url }) => url), ['https://api.aem.live/org/sites/net-error/live/']);
  });

  it('says the site is busy when the API host still rate-limits the version', async (test) => {
    const api = await load();
    test.mock.method(global, 'fetch', pingFetch(['org/busy-version']));
    fakeApiClock(test);
    stubDaFetch(limited);
    assert.deepEqual(await api.createVersion('org', 'busy-version', '/drafts/x'), { success: false, busy: true, error: BUSY });
  });

  it('keeps legacy publishing as before: no wait, no retry', async (test) => {
    const api = await load();
    test.mock.method(global, 'fetch', pingFetch([]));
    fakeApiClock(test);
    const calls = stubDaFetch(blocked);
    const result = await api.publishContent('org', 'legacy-busy', '/drafts/x');
    assert.equal(result.success, false);
    assert.match(result.error, /^Publish failed: 500/);
    assert.equal(calls.length, 1);
  });
});
