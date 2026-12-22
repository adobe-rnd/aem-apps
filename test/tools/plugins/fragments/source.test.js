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
  isHlx6, createLister, createPacedFetch, crawlHtml, discoverFragmentRoots, incompleteListMessage,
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

// Virtual timers: run() fires the earliest sleep once nothing else is pending.
function fakeClock() {
  let time = 0;
  const timers = [];
  return {
    now: () => time,
    sleep: (ms) => new Promise((resolve) => { timers.push({ at: time + ms, resolve }); }),
    async run(promise) {
      let done = false;
      promise.then(() => { done = true; }, () => { done = true; });
      while (!done) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setImmediate(resolve); });
        if (!done) {
          if (!timers.length) throw new Error('stuck: nothing pending');
          timers.sort((a, b) => a.at - b.at);
          const timer = timers.shift();
          time = Math.max(time, timer.at);
          timer.resolve();
        }
      }
      return promise;
    },
  };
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

  it('is false for an HTTP error without the header', async () => {
    const fetchFn = fakeFetch({ 'https://admin.hlx.page/ping/acme/web': { status: 503 } });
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
  it('keeps at most `concurrency` requests in flight', async () => {
    const clock = fakeClock();
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchFn = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await clock.sleep(5000);
      inFlight -= 1;
      return fakeResponse({ body: [] });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, concurrency: 3, ...clock,
    });

    await clock.run(Promise.all(Array.from({ length: 12 }, (_, i) => list(`/f${i}`))));

    assert.equal(maxInFlight, 3);
  });

  it('keeps at most 4 requests in flight by default', async () => {
    const clock = fakeClock();
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchFn = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await clock.sleep(5000);
      inFlight -= 1;
      return fakeResponse({ body: [] });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    await clock.run(Promise.all(Array.from({ length: 12 }, (_, i) => list(`/f${i}`))));

    assert.equal(maxInFlight, 4);
  });

  it('hands a freed slot to a waiting listing, not to one that arrives later', async () => {
    const clock = fakeClock();
    let inFlight = 0;
    let maxInFlight = 0;
    let late = [];
    let list;
    const fetchFn = async (url) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await clock.sleep(5000);
      inFlight -= 1;
      if (url.endsWith('/a/')) {
        // New listings arrive 0 to 9 microtasks after /a answers, around the
        // moment its slot is handed to /c.
        late = Array.from({ length: 10 }, async (_, hops) => {
          // eslint-disable-next-line no-await-in-loop
          for (let i = 0; i < hops; i += 1) await null;
          return list(`/late${hops}`);
        });
      }
      return fakeResponse({ body: [] });
    };
    list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, concurrency: 2, ...clock,
    });

    await clock.run(Promise.all(['/a', '/b', '/c'].map((path) => list(path))));
    await clock.run(Promise.all(late));

    assert.equal(late.length, 10);
    assert.equal(maxInFlight, 2);
  });

  it('spaces listings at least 334 ms apart', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ body: [] });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    await clock.run(Promise.all(Array.from({ length: 5 }, (_, i) => list(`/f${i}`))));

    const gaps = starts.slice(1).map((t, i) => t - starts[i]);
    assert.ok(gaps.every((gap) => gap >= 1000 / 3), `gaps ${gaps}`);
  });

  it('waits 2 s before the next listing once the site is at 7 of its 10 requests per second', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ headers: { 'x-ratelimit-limit': '10', 'x-ratelimit-rate': '7.000' } });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    await clock.run(Promise.all(['/a', '/b', '/c'].map((path) => list(path))));

    assert.deepEqual(starts, [0, 2000, 4000]);
  });

  it('keeps its pace while the site stays below 70% of the limit it reports', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ headers: { 'x-ratelimit-limit': '20', 'x-ratelimit-rate': '7.000' } });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    await clock.run(Promise.all(['/a', '/b', '/c'].map((path) => list(path))));

    assert.deepEqual(starts, [0, 334, 668]);
  });

  it('keeps its pace when the reported limit is 0', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ headers: { 'x-ratelimit-limit': '0', 'x-ratelimit-rate': '0.100' } });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    await clock.run(Promise.all(['/a', '/b', '/c'].map((path) => list(path))));

    assert.deepEqual(starts, [0, 334, 668]);
  });

  it('pauses all listings for retry-after when the 429 is readable', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      const penalty = clock.now() < 42000;
      starts.push(clock.now());
      await clock.sleep(100);
      return penalty
        ? fakeResponse({ status: 429, headers: { 'retry-after': '42' } })
        : fakeResponse({ body: [] });
    };
    let pauses = 0;
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock, onPause: () => { pauses += 1; },
    });

    const results = await clock.run(Promise.all(['/a', '/b', '/c'].map((path) => list(path))));

    assert.ok(results.every(({ ok }) => ok));
    assert.deepEqual(starts.filter((at) => at > 0 && at < 42100), [], `starts ${starts}`);
    assert.equal(pauses, 1);
  });

  it('pauses once when several listings in flight get the 429, then resumes after retry-after', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      const start = clock.now();
      starts.push(start);
      await clock.sleep(1000);
      return start < 40000
        ? fakeResponse({ status: 429, headers: { 'retry-after': '42' } })
        : fakeResponse({ body: [] });
    };
    let pauses = 0;
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock, onPause: () => { pauses += 1; },
    });

    const results = await clock.run(Promise.all(['/a', '/b', '/c'].map((path) => list(path))));

    assert.ok(results.every(({ ok }) => ok));
    assert.equal(pauses, 1);
    // The last 429 answers at 1668, so listings start again at 1668 + 42000.
    assert.deepEqual(starts, [0, 334, 668, 43668, 44002, 44336]);
  });

  it('caps retry-after at 60 s and pauses 60 s without one', async () => {
    const clock = fakeClock();
    const starts = [];
    const penalties = [{ 'retry-after': '3600' }, {}];
    const fetchFn = async () => {
      starts.push(clock.now());
      const headers = penalties[starts.length - 1];
      return headers ? fakeResponse({ status: 429, headers }) : fakeResponse({ body: [] });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    assert.deepEqual(await clock.run(list('/fragments')), { ok: true, items: [] });
    assert.deepEqual(starts, [0, 60000, 120000]);
  });

  it('retries a network error after 1, 2 and 4 s without pausing other listings', async () => {
    const clock = fakeClock();
    const starts = { '/a': [], '/b': [], '/c': [] };
    const fetchFn = async (url) => {
      const path = url.slice(API.length, -1);
      starts[path].push(clock.now());
      if (path === '/a') throw new TypeError('Failed to fetch');
      return fakeResponse({ body: [] });
    };
    let pauses = 0;
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock, onPause: () => { pauses += 1; },
    });

    const results = await clock.run(Promise.all(['/a', '/b', '/c'].map((path) => list(path))));

    assert.deepEqual(results, [
      {
        ok: false, items: [], failed: true, status: 0,
      },
      { ok: true, items: [] },
      { ok: true, items: [] },
    ]);
    // The first retry waits for the next 334 ms slot after /c (668 + 334).
    assert.deepEqual(starts, { '/a': [0, 1002, 3002, 7002], '/b': [334], '/c': [668] });
    assert.equal(pauses, 0);
  });

  it('gives up after two pauses, fails the listings and sends nothing more', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ status: 429, headers: { 'retry-after': '60' } });
    };
    let pauses = 0;
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock, onPause: () => { pauses += 1; },
    });

    assert.deepEqual(await clock.run(list('/fragments')), {
      ok: false, items: [], failed: true, status: 0,
    });
    assert.deepEqual(starts, [0, 60000, 120000]);
    assert.equal(pauses, 2);

    assert.deepEqual(await clock.run(list('')), {
      ok: false, items: [], failed: true, status: 0,
    });
    assert.equal(starts.length, 3);
  });

  it('fails queued listings right away once it gives up', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ status: 429, headers: { 'retry-after': '60' } });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });
    const done = [];

    const paths = ['/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h'];

    await clock.run(Promise.all(paths.map(async (path) => {
      await list(path);
      done.push(clock.now());
    })));

    assert.deepEqual(starts, [0, 60000, 120000]);
    assert.deepEqual(done, paths.map(() => 120000));
  });

  it('settles a listing asleep in a 503 retry as soon as it gives up', async () => {
    const clock = fakeClock();
    let lastPenalty;
    const fetchFn = async (url) => {
      if (url.endsWith('/a/')) {
        await clock.sleep(1000);
        lastPenalty = clock.now();
        return fakeResponse({ status: 429, headers: { 'retry-after': '60' } });
      }
      await clock.sleep(100);
      return fakeResponse({ status: 503 });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });
    const done = {};

    await clock.run(Promise.all(['/a', '/b'].map(async (path) => {
      await list(path);
      done[path] = clock.now();
    })));

    assert.deepEqual(done, { '/a': lastPenalty, '/b': lastPenalty });
  });

  it('retries a 503 after 1, 2 and 4 s, then fails the listing', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ status: 503 });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    assert.deepEqual(await clock.run(list('/fragments')), {
      ok: false, items: [], failed: true, status: 503,
    });
    assert.deepEqual(starts.slice(1).map((t, i) => t - starts[i]), [1000, 2000, 4000]);
  });

  it('still retries a 503 three times after a pause', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      if (starts.length === 1) return fakeResponse({ status: 429, headers: { 'retry-after': '60' } });
      return fakeResponse(starts.length < 5 ? { status: 503 } : { body: [] });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    assert.deepEqual(await clock.run(list('/fragments')), { ok: true, items: [] });
    assert.deepEqual(starts, [0, 60000, 61000, 63000, 67000]);
  });

  it('marks listings that fail with their status, not folders that do not exist', async () => {
    const clock = fakeClock();
    const fetchFn = fakeFetch({
      [`${API}/forbidden/`]: { status: 403 },
      [`${API}/broken/`]: { status: 500 },
    });
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });

    const results = await clock.run(Promise.all(['/nope', '/forbidden', '/broken'].map((path) => list(path))));

    assert.equal(fetchFn.calls.length, 3);
    assert.deepEqual(results, [
      { ok: false, items: [] },
      {
        ok: false, items: [], failed: true, status: 403,
      },
      {
        ok: false, items: [], failed: true, status: 500,
      },
    ]);
  });

  it('marks a listing that is not JSON as failed instead of throwing', async () => {
    const fetchFn = async () => ({
      ...fakeResponse(),
      json: async () => { throw new SyntaxError('Unexpected token <'); },
    });
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn,
    });

    assert.deepEqual(await list('/fragments'), {
      ok: false, items: [], failed: true, status: 200,
    });
  });
});

describe('createPacedFetch', () => {
  it('spaces requests at least 334 ms apart and passes the request options on', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async (url, opts) => {
      starts.push(clock.now());
      assert.equal(opts.headers.Accept, 'text/html');
      return fakeResponse();
    };
    const pacedFetch = createPacedFetch({ fetchFn, ...clock });

    await clock.run(Promise.all(Array.from({ length: 4 }, (_, i) => pacedFetch(`${API}/p${i}.html`, { headers: { Accept: 'text/html' } }))));

    const gaps = starts.slice(1).map((t, i) => t - starts[i]);
    assert.ok(gaps.every((gap) => gap >= 1000 / 3), `gaps ${gaps}`);
  });

  it('pauses for retry-after on a 429 and returns the later response', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      return fakeResponse({ status: starts.length < 2 ? 429 : 200, headers: { 'retry-after': '5' } });
    };
    let pauses = 0;
    const pacedFetch = createPacedFetch({ fetchFn, ...clock, onPause: () => { pauses += 1; } });

    const resp = await clock.run(pacedFetch(`${API}/page.html`));

    assert.equal(resp.status, 200);
    assert.deepEqual(starts, [0, 5000]);
    assert.equal(pauses, 1);
  });

  it('returns null after a network error on every try', async () => {
    const clock = fakeClock();
    const starts = [];
    const fetchFn = async () => {
      starts.push(clock.now());
      throw new TypeError('Failed to fetch');
    };
    const pacedFetch = createPacedFetch({ fetchFn, ...clock });

    assert.equal(await clock.run(pacedFetch(`${API}/page.html`)), null);
    assert.deepEqual(starts, [0, 1000, 3000, 7000]);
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

  it('makes one request per listing, without retry or failure mark', async () => {
    const fetchFn = fakeFetch({ [`${DA}/fragments`]: { status: 429 } });
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: false, fetchFn,
    });

    assert.deepEqual(await list('/fragments'), { ok: false, items: [] });
    assert.equal(fetchFn.calls.length, 1);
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

  it('reports the folders it could not list, with their status', async () => {
    const list = async (path) => (path === '/fragments'
      ? { ok: true, items: [{ path: '/acme/web/fragments/offers', name: 'offers' }] }
      : {
        ok: false, items: [], failed: true, status: 503,
      });
    const failed = [];

    await crawlHtml(list, 'acme', 'web', '/fragments', (path, status) => failed.push([path, status]));

    assert.deepEqual(failed, [['/fragments/offers', 503]]);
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

describe('discoverFragmentRoots (failed probes)', () => {
  it('reports the status of each failed probe, not missing folders', async () => {
    const folder = (path) => ({ path: `/acme/web${path}`, name: path.split('/').pop() });
    const fail = (status) => ({
      ok: false, items: [], failed: true, status,
    });
    const answers = {
      '/fragments': { ok: true, items: [] },
      '': { ok: true, items: [folder('/en'), folder('/de')] },
      '/en/fragments': fail(503),
      '/de': fail(0),
    };
    const list = async (path) => answers[path] ?? { ok: false, items: [] };
    const statuses = [];

    const roots = await discoverFragmentRoots('acme', 'web', list, (status) => statuses.push(status));

    assert.deepEqual(roots.map((root) => root.path), ['/fragments']);
    assert.deepEqual(statuses.sort(), [0, 503]);
  });
});

describe('incompleteListMessage', () => {
  it('is empty when nothing failed', () => {
    assert.equal(incompleteListMessage(new Map(), []), '');
  });

  it('names the first 5 failed folders and counts the rest', () => {
    const failed = new Map(['/f/a', '/f/b', '/f/c', '/f/d', '/f/e', '/f/f', '/f/g'].map((path) => [path, 503]));

    assert.equal(
      incompleteListMessage(failed, []),
      'The list is incomplete. These folders couldn\'t be loaded: /f/a, /f/b, /f/c, /f/d, /f/e and 2 more. Reopen the picker in a minute to try again.',
    );
  });

  it('sums up failed probes in one line', () => {
    assert.equal(
      incompleteListMessage(new Map(), [0, 429, 503]),
      'The list may be incomplete: some locations couldn\'t be checked for fragments. Reopen the picker in a minute to try again.',
    );
  });

  it('asks to sign in again instead of waiting when a listing got a 401 or 403', () => {
    assert.equal(
      incompleteListMessage(new Map([['/fragments', 401]]), [403]),
      'The list is incomplete. These folders couldn\'t be loaded: /fragments. Some locations couldn\'t be checked for fragments. Reload the page to sign in again, or check your access to this site.',
    );
  });

  it('asks to sign in again when only a probe got a 403', () => {
    assert.equal(
      incompleteListMessage(new Map(), [503, 403]),
      'The list may be incomplete: some locations couldn\'t be checked for fragments. Reload the page to sign in again, or check your access to this site.',
    );
  });

  it('names the fragments folder, not the probes, when the lister gives up during discovery', async () => {
    let time = 0;
    const clock = { now: () => time, sleep: async (ms) => { time += ms; } };
    const sent = [];
    const folders = ['about', 'blog', 'de', 'en', 'fr', 'products', 'support'];
    const fetchFn = async (url) => {
      const path = url.slice(API.length);
      sent.push(path);
      if (path === '/fragments/') return fakeResponse({ body: [{ name: 'a.html', 'content-type': 'text/html' }] });
      if (path === '/') return fakeResponse({ body: folders.map((name) => ({ name: `${name}/`, 'content-type': 'application/folder' })) });
      if (path === '/en/fragments/' || sent.length > 3) return fakeResponse({ status: 429, headers: { 'retry-after': '60' } });
      return fakeResponse({ status: 404 });
    };
    const list = createLister({
      org: 'acme', repo: 'web', token: 't', hlx6: true, fetchFn, ...clock,
    });
    const failed = new Map();
    const probes = [];

    const found = await discoverFragmentRoots('acme', 'web', list, (status) => probes.push(status));
    const roots = found.length ? found : [{ path: '/fragments' }];
    await Promise.all(roots.map((root) => crawlHtml(list, 'acme', 'web', root.path, (path, status) => failed.set(path, status))));

    assert.equal(
      incompleteListMessage(failed, probes),
      'The list is incomplete. These folders couldn\'t be loaded: /fragments. Some locations couldn\'t be checked for fragments. Reopen the picker in a minute to try again.',
    );
  });
});
