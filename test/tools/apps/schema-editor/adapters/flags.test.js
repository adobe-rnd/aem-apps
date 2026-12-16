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
import { readFlags } from '../../../../../tools/apps/schema-editor/adapters/flags.js';

const ORG = 'https://config.example/acme/';
const SITE = 'https://config.example/acme/web/';

// A request that answers each URL from `routes` (404 otherwise) and records the URLs it got.
function stubRequest(routes) {
  const urls = [];
  const request = async (url) => {
    urls.push(url);
    const body = routes[url];
    if (typeof body === 'number') return new Response(null, { status: body });
    return body ? new Response(JSON.stringify(body)) : new Response(null, { status: 404 });
  };
  return { request, urls };
}

describe('readFlags', () => {
  it('uses the default fetch cache mode for configuration reads', async () => {
    const calls = [];
    const request = async (url, options = {}) => {
      calls.push({ url, cache: options.cache });
      return Response.json({ flags: [{ key: 'ew.enabled', value: true }] });
    };
    const url = 'https://api.aem.live/acme/sites/web/config/editor/da.json';
    assert.deepEqual(await readFlags(request, [url]), { 'ew.enabled': 'true' });
    assert.deepEqual(calls, [{ url, cache: undefined }]);
  });

  it('reads each site\'s configs once for all its readers, and again after a failed read', async () => {
    const routes = { [SITE]: 500 };
    const { request, urls } = stubRequest(routes);
    await assert.rejects(readFlags(request, [ORG, SITE]));
    routes[SITE] = { flags: [{ key: 'ew.enabled', value: true }] };
    const reads = await Promise.all([1, 2].map(() => readFlags(request, [ORG, SITE])));
    assert.deepEqual(reads, [{ 'ew.enabled': 'true' }, { 'ew.enabled': 'true' }]);
    assert.deepEqual(await readFlags(request, [ORG, SITE]), { 'ew.enabled': 'true' });
    assert.equal(urls.length, 4);
  });

  it('reads the configs again for another request', async () => {
    const first = stubRequest({});
    const second = stubRequest({});
    assert.deepEqual(await readFlags(first.request, [ORG]), {});
    assert.deepEqual(await readFlags(second.request, [ORG]), {});
    assert.deepEqual([first.urls, second.urls], [[ORG], [ORG]]);
  });
});
