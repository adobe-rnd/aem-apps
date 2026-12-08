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
// On a Helix 6 site the worker answers a requests sheet or workflow config read
// it couldn't do right now (an api.aem.live 5xx, a network error, no answer in
// time) with a retryable 503 `requests-unavailable` or `config-unavailable`, on
// the v1 routes too. The v1 inbox shows that message, as it shows the busy one,
// instead of an empty inbox, "no request" or "not authorized". Every other
// failure keeps its handling (see busy.test.js), and legacy sites never get
// these codes.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
// Registers the stub for the inbox's da.live imports.
import '../../../fixtures/da-fetch-stub.js';

const load = () => import('../../../../tools/apps/publish-requests-inbox/api.js');
const REQUESTS = "This site's publish requests can't be read right now. Please try again.";
const CONFIG = "The publish workflow config can't be read right now. Please try again.";

function worker(test, answer) {
  global.window = { location: { hostname: 'da.live', search: '' } };
  test.after(() => { delete global.window; });
  test.mock.method(global, 'fetch', async () => answer());
}
const answer = (status, error, code) => () => Response.json(
  { error, ...(code && { code }) },
  { status },
);

describe("v1 inbox and the worker's unavailable answers on a Helix 6 site", () => {
  it("shows the worker's message instead of an empty list or no request", async (test) => {
    const api = await load();
    worker(test, answer(503, REQUESTS, 'requests-unavailable'));
    await assert.rejects(api.getAllPendingRequestsForUser('org', 'site', null, 'tok'), { message: REQUESTS });
    await assert.rejects(api.getAllPendingRequestsByRequester('org', 'site', null, 'tok'), { message: REQUESTS });
    await assert.rejects(api.checkPublishRequest('org', 'site', '/x', 'tok'), { message: REQUESTS });
  });

  it("shows the worker's message instead of no approvers", async (test) => {
    const api = await load();
    worker(test, answer(503, CONFIG, 'config-unavailable'));
    await assert.rejects(api.getApproversForPath('org', 'site', '/x', 'tok'), { message: CONFIG });
  });

  it('keeps a refusal, and a 503 without those codes, as before', async (test) => {
    const api = await load();
    worker(test, answer(403, "You don't have access to this site's publish requests.", 'requests-access-denied'));
    assert.deepEqual(await api.getAllPendingRequestsForUser('org', 'site', null, 'tok'), []);
    assert.equal(await api.checkPublishRequest('org', 'site', '/x', 'tok'), null);
    worker(test, answer(403, "You don't have access to this site's workflow config.", 'config-read-required'));
    assert.deepEqual(await api.getApproversForPath('org', 'site', '/x', 'tok'), []);
    worker(test, answer(503, 'Unable to read the site registration. Please try again.'));
    assert.deepEqual(await api.getAllPendingRequestsByRequester('org', 'site', null, 'tok'), []);
    assert.deepEqual(await api.getApproversForPath('org', 'site', '/x', 'tok'), []);
  });
});
