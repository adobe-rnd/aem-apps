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
import { registerHooks } from 'node:module';
import { pingFetch } from '../../../fixtures/da-fetch-stub.js';

// The plugin loads these from da.live, which node can't import.
const STUBS = {
  'https://da.live/nx/utils/sdk.js': 'data:text/javascript,export default Promise.resolve(globalThis.sdkStub);',
  'https://da.live/nx/public/utils/constants.js': 'data:text/javascript,export const DA_ORIGIN = "https://admin.da.live";',
};

registerHooks({
  resolve(specifier, context, next) {
    // A new SDK for each load of the plugin, which carries the site as its query.
    if (STUBS[specifier]) return { url: `${STUBS[specifier]}//${context.parentURL}`, shortCircuit: true };
    return next(specifier, context);
  },
});

/** Opens the plugin on /drafts/page, which has no headings, and waits for its scan. */
async function scan(test, site, answer = () => new Response('')) {
  const elements = {};
  const getElementById = (id) => {
    elements[id] ??= { addEventListener: () => {} };
    return elements[id];
  };
  const reads = [];
  Object.assign(global, {
    document: { getElementById },
    DOMParser: function DOMParser() {
      this.parseFromString = () => ({ querySelectorAll: () => [] });
    },
    sdkStub: {
      context: { org: 'org', repo: site, path: '/drafts/page' },
      actions: { daFetch: async (url) => { reads.push(url); return answer(); } },
    },
  });
  test.after(() => ['document', 'DOMParser', 'sdkStub'].forEach((name) => delete global[name]));
  test.mock.method(console, 'error', () => {});
  await import(`../../../../tools/plugins/anchor-links/anchor-links.js?${site}`);
  const status = elements['status-message'];
  for (let turn = 0; turn < 1000 && status.className !== 'status-message error'; turn += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setImmediate(resolve); });
  }
  assert.equal(status.className, 'status-message error');
  return { reads, message: status.textContent };
}

describe('anchor-links page source', () => {
  it('reads a legacy page from admin.da.live', async (test) => {
    test.mock.method(global, 'fetch', pingFetch(['org/hlx6-site']));
    const { reads, message } = await scan(test, 'legacy-site');
    assert.deepEqual(reads, ['https://admin.da.live/source/org/legacy-site/drafts/page.html']);
    assert.match(message, /No headings found/);
  });

  it('reads a Helix 6 page from api.aem.live', async (test) => {
    test.mock.method(global, 'fetch', pingFetch(['org/hlx6-site']));
    const { reads, message } = await scan(test, 'hlx6-site');
    assert.deepEqual(reads, ['https://api.aem.live/org/sites/hlx6-site/source/drafts/page.html']);
    assert.match(message, /No headings found/);
  });

  it('shows the load error and reads nothing when the admin ping has no answer', async (test) => {
    test.mock.method(global, 'fetch', async () => new Response(null, { status: 503 }));
    const { reads, message } = await scan(test, 'ping-down');
    assert.deepEqual(reads, []);
    assert.match(message, /Could not load page content/);
  });

  it('shows the load error when the page source is refused', async (test) => {
    test.mock.method(global, 'fetch', pingFetch(['org/hlx6-denied']));
    const { reads, message } = await scan(test, 'hlx6-denied', () => new Response(null, { status: 403 }));
    assert.equal(reads.length, 1);
    assert.match(message, /Could not load page content/);
  });
});
