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
/* eslint-disable no-underscore-dangle */
// The API host rate-limits a Helix 6 site for 60 s (429). The v1 inbox publishes
// at most once and says the site is busy. The worker answers 503 `rate-limited`
// when it is the one the API host limited.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { pingFetch, stubDaFetch } from '../../../fixtures/da-fetch-stub.js';
import fakeApiClock from '../../../fixtures/api-clock.js';
import * as shared from '../../../../tools/shared/hlx6.js';

const load = () => import('../../../../tools/apps/publish-requests-inbox/api.js');
const BUSY = 'The site is busy right now. Try again in about a minute.';
const WAITING = 'The site is busy right now. Waiting about a minute before trying again…';
const limited = () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
const blocked = () => new Response(null, { status: 500, statusText: 'Failed to fetch' });

describe('v1 inbox publishing while a Helix 6 site is busy', () => {
  // The user's next click checks the request again; a publish sent later might
  // publish a request that changed meanwhile.
  it('publishes at most once and says the site is busy at once, for one page and in bulk', async (test) => {
    const api = await load();
    test.mock.method(global, 'fetch', pingFetch(['org/busy-publish']));
    const clock = fakeApiClock(test);
    const calls = stubDaFetch(limited);
    assert.deepEqual(await api.publishContent('org', 'busy-publish', '/drafts/x'), { success: false, error: BUSY });
    assert.deepEqual(calls.map(({ url, opts }) => [url, opts.method]), [
      ['https://api.aem.live/org/sites/busy-publish/live/drafts/x', 'POST'],
    ]);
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

describe("v1 inbox and the worker's busy answer", () => {
  function worker(test, answer) {
    global.window = { location: { hostname: 'da.live', search: '' } };
    test.after(() => { delete global.window; });
    test.mock.method(global, 'fetch', async () => answer());
  }
  const busy = () => Response.json({ error: BUSY, code: 'rate-limited', retryAfter: 60 }, { status: 503, headers: { 'retry-after': '60' } });

  it("shows the worker's message instead of an empty list or no request", async (test) => {
    const api = await load();
    worker(test, busy);
    await assert.rejects(api.getAllPendingRequestsForUser('org', 'site', null, 'tok'), { message: BUSY });
    await assert.rejects(api.getAllPendingRequestsByRequester('org', 'site', null, 'tok'), { message: BUSY });
    await assert.rejects(api.checkPublishRequest('org', 'site', '/x', 'tok'), { message: BUSY });
  });

  it("throws the worker's busy message for the approvers, and keeps any other refusal as no approvers", async (test) => {
    const api = await load();
    worker(test, busy);
    await assert.rejects(api.getApproversForPath('org', 'site', '/x', 'tok'), { message: BUSY });
    worker(test, () => Response.json({ error: 'Admin status check failed' }, { status: 403 }));
    assert.deepEqual(await api.getApproversForPath('org', 'site', '/x', 'tok'), []);
    worker(test, () => Response.json({ error: 'Worker failure' }, { status: 500 }));
    assert.deepEqual(await api.getApproversForPath('org', 'site', '/x', 'tok'), []);
  });

  it('keeps an older worker\'s refusal as an empty list, as before', async (test) => {
    const api = await load();
    worker(test, () => Response.json({ error: 'Admin status check failed' }, { status: 403 }));
    assert.deepEqual(await api.getAllPendingRequestsForUser('org', 'site', null, 'tok'), []);
    assert.equal(await api.checkPublishRequest('org', 'site', '/x', 'tok'), null);
  });
});

// The app runs in a VM: it imports from da.live at load time.
const appSource = (() => {
  const source = readFileSync(new URL('../../../../tools/apps/publish-requests-inbox/publish-requests-inbox.js', import.meta.url), 'utf8');
  return source.slice(source.indexOf('class PublishRequestsApp'), source.indexOf("customElements.define('publish-requests-app'"));
})();

function app(overrides = {}) {
  const App = vm.runInNewContext(`${appSource}; PublishRequestsApp`, {
    LitElement: class { requestUpdate() { return this; } },
    URL,
    URLSearchParams,
    window: { location: { search: '', pathname: '/inbox' } },
    console: { error: () => {}, warn: () => {} },
    html: () => '',
    nothing: '',
    INFO_ICON: '',
    Promise,
    SITE_BUSY_WAITING: shared.SITE_BUSY_WAITING,
    isAemApiUrl: shared.isAemApiUrl,
    isDaFolderPath: () => false,
    approveRequests: async () => ({ success: true }),
    createVersion: async () => ({ success: true }),
    ...overrides,
  });
  return Object.assign(new App(), {
    _org: 'example', _site: 'website', _path: '/page', token: 'token', _userEmail: 'a@example.com',
  });
}

describe('v1 inbox UI while the site is busy', () => {
  it("shows the worker's busy message in review mode", async () => {
    const inbox = app({
      checkPublishRequest: async () => { throw new Error(BUSY); },
    });
    await inbox.initReview();
    assert.equal(inbox._state, 'error');
    assert.deepEqual({ ...inbox._message }, { type: 'error', text: BUSY });
  });

  it("shows the worker's busy message for the approvers, not that the user may not approve", async () => {
    const inbox = app({
      checkPublishRequest: async () => ({ path: '/page', status: 'pending' }),
      getApproversForPath: async () => { throw new Error(BUSY); },
    });
    await inbox.initReview();
    assert.equal(inbox._state, 'error');
    assert.deepEqual({ ...inbox._message }, { type: 'error', text: BUSY });
  });

  it('says it waits for the site while watching the job', async () => {
    const seen = [];
    const inbox = app({
      bulkPublishContent: async () => ({ success: true, links: { self: 'https://api.aem.live/example/sites/website/jobs/live-publish/j' } }),
      pollJobStatus: async (self, { onWait }) => {
        onWait(60000);
        // eslint-disable-next-line no-use-before-define
        seen.push(['job', { ...inbox._message }]);
        return { success: true, job: { data: { resources: [{ path: '/page', status: 200 }] } } };
      },
    });
    inbox._pendingRequests = [{ path: '/page' }];
    await inbox.handleApproveAll();
    assert.deepEqual(seen, [['job', { type: 'info', text: WAITING }]]);
  });
});
