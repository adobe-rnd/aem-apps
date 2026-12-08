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
import {
  isHlx6, createLister, crawlHtml, discoverFragmentRoots,
} from '../../../../tools/plugins/fragments/source.js';

function fakeResponse({ status = 200, headers = {}, body = [] } = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
  };
}

// Builds a fetch stub from a map of url -> response options; unknown urls 404.
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    return fakeResponse(routes[url] ?? { status: 404 });
  };
  fn.calls = calls;
  return fn;
}

const API = 'https://api.aem.live/acme/sites/web/source';
const DA = 'https://admin.da.live/list/acme/web';

describe('isHlx6', () => {
  it('is true when the ping announces the api upgrade', async () => {
    const fetchFn = fakeFetch({
      'https://admin.hlx.page/ping/acme/web': { headers: { 'x-api-upgrade-available': 'true' } },
    });
    assert.equal(await isHlx6('acme', 'web', fetchFn), true);
  });

  it('is false without the upgrade header', async () => {
    const fetchFn = fakeFetch({ 'https://admin.hlx.page/ping/acme/web': {} });
    assert.equal(await isHlx6('acme', 'web', fetchFn), false);
  });

  it('is false when the ping fails', async () => {
    const fetchFn = async () => { throw new Error('offline'); };
    assert.equal(await isHlx6('acme', 'web', fetchFn), false);
  });
});

describe('createLister (hlx6)', () => {
  it('lists a folder from the source bus as DA-shaped items', async () => {
    const fetchFn = fakeFetch({
      [`${API}/fragments/`]: {
        body: [
          { name: 'contact-us.html', 'content-type': 'text/html', size: 220 },
          { name: 'offers/', 'content-type': 'application/folder' },
          { name: 'logo.svg', 'content-type': 'image/svg+xml' },
          { name: '.hidden.html', 'content-type': 'text/html' },
        ],
      },
    });
    const list = createLister({
      org: 'acme', repo: 'web', token: 't0k', hlx6: true, fetchFn,
    });

    const { ok, items } = await list('/fragments');

    assert.equal(ok, true);
    assert.deepEqual(items, [
      { path: '/acme/web/fragments/contact-us.html', name: 'contact-us', ext: 'html' },
      { path: '/acme/web/fragments/offers', name: 'offers' },
      { path: '/acme/web/fragments/logo.svg', name: 'logo', ext: 'svg' },
    ]);
    assert.equal(fetchFn.calls[0].opts.headers.Authorization, 'Bearer t0k');
    assert.notEqual(fetchFn.calls[0].opts.cache, 'no-store');
  });

  it('lists the site root with a single trailing slash', async () => {
    const fetchFn = fakeFetch({
      [`${API}/`]: { body: [{ name: 'en/', 'content-type': 'application/folder' }] },
    });
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn,
    });

    const { items } = await list('');

    assert.deepEqual(items, [{ path: '/acme/web/en', name: 'en' }]);
  });

  it('reports a missing folder as not ok', async () => {
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn: fakeFetch({}),
    });

    assert.deepEqual(await list('/nope/fragments'), { ok: false, items: [] });
  });
});

describe('createLister (hlx6 rate limit)', () => {
  const noSleep = async () => {};

  // sleep() moves the clock forward instead of waiting.
  function fakeClock() {
    let time = 0;
    return {
      now: () => time,
      sleep: async (ms) => {
        const until = time + ms;
        await null;
        time = Math.max(time, until);
      },
    };
  }

  it('keeps at most `concurrency` requests in flight', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchFn = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      inFlight -= 1;
      return fakeResponse({ body: [] });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, concurrency: 3, minIntervalMs: 0, sleep: noSleep,
    });

    await Promise.all(Array.from({ length: 12 }, (_, i) => list(`/f${i}`)));

    assert.equal(maxInFlight, 3);
  });

  it('spaces listings so preflight and GET stay at 6 counted requests per second', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ body: [] });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    await Promise.all(Array.from({ length: 5 }, (_, i) => list(`/f${i}`)));

    const gaps = starts.slice(1).map((t, i) => t - starts[i]);
    assert.ok(gaps.every((gap) => gap >= 1000 / 3), `gaps ${gaps}`);
  });

  it('pauses all listings for retry-after when the 429 is readable', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return clock.now() < 42000
        ? fakeResponse({ status: 429, headers: { 'retry-after': '42' } })
        : fakeResponse({ body: [] });
    };
    const pauses = [];
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock, onPause: (ms) => pauses.push(ms),
    });

    const results = await Promise.all(['/a', '/b', '/c'].map((path) => list(path)));

    assert.ok(results.every(({ ok }) => ok));
    assert.equal(starts.filter((at) => at < 42000).length, 1, `starts ${starts}`);
    assert.deepEqual(pauses, [42000]);
  });

  it('pauses all listings 60 s after a network error (a 429 on the preflight)', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      if (clock.now() < 60000) throw new TypeError('Failed to fetch');
      return fakeResponse({ body: [] });
    };
    const pauses = [];
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock, onPause: (ms) => pauses.push(ms),
    });

    const results = await Promise.all(['/a', '/b', '/c'].map((path) => list(path)));

    assert.ok(results.every(({ ok }) => ok));
    assert.equal(starts.filter((at) => at < 60000).length, 1, `starts ${starts}`);
    assert.deepEqual(pauses, [60000]);
  });

  it('gives up after two pauses, reports the folders and sends nothing more', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      throw new TypeError('Failed to fetch');
    };
    const failed = [];
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock, onFail: (path) => failed.push(path),
    });

    assert.deepEqual(await list('/fragments'), { ok: false, items: [] });
    assert.deepEqual(starts, [0, 60000, 120000]);

    assert.deepEqual(await list(''), { ok: false, items: [] });
    assert.equal(starts.length, 3);
    assert.deepEqual(failed, ['/fragments', '/']);
  });

  it('retries a 503 after 1, 2 and 4 s, then reports the folder', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ status: 503 });
    };
    const failed = [];
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock, onFail: (path) => failed.push(path),
    });

    assert.deepEqual(await list('/fragments'), { ok: false, items: [] });
    assert.deepEqual(starts.slice(1).map((t, i) => t - starts[i]), [1000, 2000, 4000]);
    assert.deepEqual(failed, ['/fragments']);
  });

  it('reports folders that fail to list, not folders that do not exist', async () => {
    const fetchFn = fakeFetch({
      [`${API}/forbidden/`]: { status: 403 },
      [`${API}/broken/`]: { status: 500 },
    });
    const failed = [];
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...fakeClock(), onFail: (path) => failed.push(path),
    });

    await Promise.all(['/nope', '/forbidden', '/broken'].map((path) => list(path)));

    assert.deepEqual(failed.sort(), ['/broken', '/forbidden']);
  });
});

describe('createLister (legacy DA)', () => {
  it('passes admin.da.live list items through unchanged', async () => {
    const daItems = [{ path: '/acme/web/fragments/a.html', name: 'a', ext: 'html' }];
    const fetchFn = fakeFetch({ [`${DA}/fragments`]: { body: daItems } });
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: false, fetchFn,
    });

    assert.deepEqual(await list('/fragments'), { ok: true, items: daItems });
  });

  it('makes one request per listing, without retry or failure report', async () => {
    const fetchFn = fakeFetch({ [`${DA}/fragments`]: { status: 429 } });
    const failed = [];
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: false, fetchFn, onFail: (path) => failed.push(path),
    });

    assert.deepEqual(await list('/fragments'), { ok: false, items: [] });
    assert.equal(fetchFn.calls.length, 1);
    assert.deepEqual(failed, []);
  });
});

describe('crawlHtml', () => {
  it('collects html files from all nested folders', async () => {
    const tree = {
      '/fragments': [
        { path: '/acme/web/fragments/a.html', name: 'a', ext: 'html' },
        { path: '/acme/web/fragments/offers', name: 'offers' },
        { path: '/acme/web/fragments/x.svg', name: 'x', ext: 'svg' },
      ],
      '/fragments/offers': [
        { path: '/acme/web/fragments/offers/b.html', name: 'b', ext: 'html' },
      ],
    };
    const list = async (path) => ({ ok: !!tree[path], items: tree[path] ?? [] });

    const files = await crawlHtml(list, 'acme', 'web', '/fragments');

    assert.deepEqual(files.map((f) => f.path).sort(), [
      '/acme/web/fragments/a.html',
      '/acme/web/fragments/offers/b.html',
    ]);
  });
});

describe('discoverFragmentRoots', () => {
  it('finds fragments folders at the root, per locale and per region', async () => {
    const folder = (path) => ({ path: `/acme/web${path}`, name: path.split('/').pop() });
    const tree = {
      '/fragments': [],
      '': [folder('/en'), folder('/drafts'), folder('/blog')],
      '/en': [folder('/en/ca'), folder('/en/fragments')],
      '/en/fragments': [],
      '/en/ca': [folder('/en/ca/fragments')],
      '/en/ca/fragments': [],
      '/blog': [],
      '/drafts': [folder('/drafts/fragments')],
      '/drafts/fragments': [],
    };
    const list = async (path) => ({ ok: path in tree, items: tree[path] ?? [] });

    const roots = await discoverFragmentRoots('acme', 'web', list);

    assert.deepEqual(roots, [
      {
        path: '/fragments', locale: null, depth: 1, label: '/fragments',
      },
      {
        path: '/en/ca/fragments', locale: 'ca', depth: 3, label: '/en/ca/fragments',
      },
      {
        path: '/en/fragments', locale: 'en', depth: 2, label: '/en/fragments',
      },
    ]);
  });
});
