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
import fakeApiClock from '../../../fixtures/api-clock.js';

const load = () => import('../../../../tools/apps/publish-requests-inbox/api.js');
const PROXY = 'https://da-etc.adobeaem.workers.dev/cors';
const resources = [{ path: '/a', status: 200 }];

// On Helix 6 (a job on api.aem.live) the v1 inbox watches a bulk publish job
// as the v2 inbox does: a failed status read doesn't end the watch, a
// cancelled or expired job does, and what the job reported per path is kept.
// Polling only reads: the bulk POST is never sent again.
describe('v1 inbox job polling on Helix 6', () => {
  const self = 'https://api.aem.live/org/sites/hlx6-site/jobs/live-publish/job-1';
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

  it('ends at its time when a read never answers, aborting it', { timeout: 5000 }, async (test) => {
    const api = await load();
    fakeApiClock(test);
    // A read that never answers holds no timer: keep the test's own timeout alive.
    const timer = setInterval(() => {}, 100);
    test.after(() => clearInterval(timer));
    let signal;
    stubDaFetch((url, opts = {}) => {
      ({ signal } = opts);
      return new Promise(() => {});
    });
    const result = await api.pollJobStatus(self, { maxWaitMs: 50, intervalMs: 1 });
    assert.deepEqual([result.success, result.partial], [false, true]);
    assert.equal(signal?.aborted, true);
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
    assert.deepEqual(waits, [60000, 0, 60000, 0]);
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
    assert.equal(result.partial, true);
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
    assert.equal(calls.length >= 2, true);
    assert.equal(onlyReads(calls), true);
  });

  it('stops at once when the job read is refused', async () => {
    const api = await load();
    const calls = stubDaFetch(() => new Response('', { status: 404 }));
    const result = await api.pollJobStatus(self, { maxWaitMs: 5000, intervalMs: 1 });
    assert.equal(result.success, false);
    assert.equal(calls.length, 1);
  });

  // Approve All records what a failed Helix 6 watch still reports, as in the v2
  // inbox: every failed Helix 6 result says so, with the last job it read.
  it('marks every failed watch as partial, with the last job it read', async (test) => {
    const api = await load();
    fakeApiClock(test);
    const watch = async (answers, maxWaitMs = 5000) => {
      stubDaFetch(() => (answers.length > 1 ? answers.shift() : answers[0])());
      return api.pollJobStatus(self, { maxWaitMs, intervalMs: 1 });
    };
    const running = () => Response.json({ state: 'running', data: { resources } });
    const results = await [
      [() => Response.json({ state: 'cancelled', data: { resources } })],
      [() => Response.json({ state: 'expired', data: { resources } })],
      [running, () => new Response('', { status: 404 })],
      [() => new Response('', { status: 403 })],
      [() => Response.json({ state: 'stopped', data: { resources } })],
    ].reduce(async (previous, answers) => [...await previous, await watch(answers)], []);
    const timedOut = await watch([running], 30);
    const summary = [...results, timedOut].map((result) => [
      result.success, result.partial === true, result.job?.data?.resources?.length ?? 0,
    ]);
    assert.deepEqual(summary, [
      [false, true, 1], // cancelled
      [false, true, 1], // expired
      [false, true, 1], // refused after a read that listed a page
      [false, true, 0], // refused at once: no job read
      [true, false, 1], // done
      [false, true, 1], // time up while running
    ]);
  });
});

// Legacy jobs (admin.hlx.page, through the proxy) are watched exactly as before.
describe('v1 inbox job polling on legacy sites', () => {
  const self = 'https://admin.hlx.page/job/org/legacy-site/main/publish/job-1';
  const TIMED_OUT = { success: false, error: 'Job polling timed out or encountered an error' };

  it('ends the watch at the first failed status read, as before', async () => {
    const api = await load();
    const answers = [() => new Response('', { status: 503 }), () => Response.json({ state: 'stopped' })];
    const calls = stubDaFetch(() => answers.shift()());
    assert.deepEqual(await api.pollJobStatus(self, { maxWaitMs: 5000, intervalMs: 1 }), TIMED_OUT);
    assert.deepEqual(calls.map(({ url }) => url), [`${PROXY}?url=${encodeURIComponent(self)}/details`]);
  });

  it('ends the watch at a network error, as before', async () => {
    const api = await load();
    const calls = stubDaFetch(() => { throw new TypeError('Failed to fetch'); });
    assert.deepEqual(await api.pollJobStatus(self, { maxWaitMs: 5000, intervalMs: 1 }), TIMED_OUT);
    assert.equal(calls.length, 1);
  });

  it('keeps watching any other state until it stops or the time is up, as before', async () => {
    const api = await load();
    const calls = stubDaFetch(() => Response.json({ state: 'cancelled', data: { resources } }));
    assert.deepEqual(await api.pollJobStatus(self, { maxWaitMs: 150, intervalMs: 1 }), TIMED_OUT);
    assert.equal(calls.length >= 2, true);
  });
});
