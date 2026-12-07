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
import { stubDaFetch } from '../../../fixtures/da-fetch-stub.js';

const load = () => import('../../../../tools/apps/publish-requests-inbox-v2/api.js');

describeInboxPublish('publish-requests-inbox-v2 publish', load, { onPingFailure: 'refuse' });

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

  it('publishes nothing while the worker says unknown and the ping has no answer', async (test) => {
    const api = await load();
    workerAndPing(test, { backend: 'unknown', ping: 503 });
    const calls = stubDaFetch(() => Response.json({}));
    await api.checkPublishRequest('org', 'nobody-knows', '/drafts/x', 'token');
    const single = await api.publishContent('org', 'nobody-knows', '/drafts/x');
    const bulk = await api.bulkPublishContent('org', 'nobody-knows', ['/drafts/x']);
    assert.deepEqual([single.success, bulk.success], [false, false]);
    assert.deepEqual(calls, []);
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
