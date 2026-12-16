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
  adminUrl, aemApiUrl, isAemApiUrl, isHlx6, pingHlx6,
} from '../../../tools/shared/hlx6.js';
import * as shared from '../../../tools/shared/hlx6.js';
import fakeApiClock from '../../fixtures/api-clock.js';

function pingFetch(headers = {}, status = 200) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    return new Response(null, { status, headers });
  };
  return { fetchFn, calls };
}

// Answers the pings in order, the last answer for every later one.
function pingSequence(...answers) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    const { status = 200, headers = {} } = answers[Math.min(calls.length, answers.length) - 1];
    return new Response(null, { status, headers });
  };
  return { fetchFn, calls };
}

const HLX6 = { 'x-api-upgrade-available': 'true' };

// isHlx6 remembers each site's answer, so every test uses its own site name.
describe('isHlx6', () => {
  it('is true when the admin ping announces the api upgrade', async () => {
    const { fetchFn, calls } = pingFetch(HLX6);
    assert.equal(await isHlx6('org', 'upgraded', fetchFn), true);
    assert.deepEqual(calls, ['https://admin.hlx.page/ping/org/upgraded']);
  });

  it('is false for legacy sites', async () => {
    const { fetchFn } = pingFetch();
    assert.equal(await isHlx6('org', 'legacy', fetchFn), false);
  });

  it('is false for a 404 without the header', async () => {
    const { fetchFn } = pingFetch({}, 404);
    assert.equal(await isHlx6('org', 'unknown-site', fetchFn), false);
  });

  it('pings each site once', async () => {
    const { fetchFn, calls } = pingFetch(HLX6);
    await Promise.all([isHlx6('org', 'once', fetchFn), isHlx6('org', 'once', fetchFn)]);
    assert.equal(await isHlx6('org', 'once', fetchFn), true);
    assert.deepEqual(calls, ['https://admin.hlx.page/ping/org/once']);
  });

  // Before Helix 6 support the apps always used admin.hlx.page and DA, so a
  // ping that fails falls back to that. The fallback isn't kept: the next
  // call pings again.
  it('falls back to legacy when the ping fails and pings again on the next call', async () => {
    assert.equal(await isHlx6('org', 'flaky', async () => { throw new TypeError('network'); }), false);
    const { fetchFn } = pingFetch(HLX6);
    assert.equal(await isHlx6('org', 'flaky', fetchFn), true);
  });

  it('falls back to legacy on a 401 without caching it', async () => {
    assert.equal(await isHlx6('org', 'http-401', pingFetch({}, 401).fetchFn), false);
    assert.equal(await isHlx6('org', 'http-401', pingFetch(HLX6).fetchFn), true);
  });

  it('falls back to legacy on a 403 without caching it', async () => {
    assert.equal(await isHlx6('org', 'http-403', pingFetch({}, 403).fetchFn), false);
    assert.equal(await isHlx6('org', 'http-403', pingFetch(HLX6).fetchFn), true);
  });

  it('falls back to legacy on a 500 without caching it', async () => {
    assert.equal(await isHlx6('org', 'http-500', pingFetch({}, 500).fetchFn), false);
    assert.equal(await isHlx6('org', 'http-500', pingFetch(HLX6).fetchFn), true);
  });

  it('falls back to legacy on a 503 without retrying or caching it', async () => {
    const { fetchFn, calls } = pingSequence({ status: 503, headers: { 'retry-after': '0' } }, { headers: HLX6 });
    assert.equal(await isHlx6('org', 'busy', fetchFn), false);
    assert.equal(calls.length, 1);
    assert.equal(await isHlx6('org', 'busy', fetchFn), true);
  });

  it('falls back to legacy on a 429 without retrying it', async () => {
    const { fetchFn, calls } = pingSequence({ status: 429, headers: { 'retry-after': '0' } });
    assert.equal(await isHlx6('org', 'limited', fetchFn), false);
    assert.equal(calls.length, 1);
  });

  it('falls back to legacy when the ping does not answer', async (test) => {
    test.mock.timers.enable({ apis: ['setTimeout'] });
    const stalled = (url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const answer = isHlx6('org', 'stalled', stalled);
    await new Promise((resolve) => { setImmediate(resolve); });
    test.mock.timers.tick(10000);
    assert.equal(await answer, false);
  });
});

describe('pingHlx6', () => {
  it('reads the header on any answer and throws on an HTTP error without it', async () => {
    assert.equal(await pingHlx6('org', 'site', pingFetch(HLX6, 503).fetchFn), true);
    assert.equal(await pingHlx6('org', 'site', pingFetch({}, 404).fetchFn), false);
    await assert.rejects(pingHlx6('org', 'site', pingFetch({}, 503).fetchFn), /503/);
  });
});

// pacedAemApiFetch shares one pace for the page, so these tests wait for real.
describe('pacedAemApiFetch', () => {
  function recorder(answer = () => new Response(null, { status: 201 })) {
    const starts = [];
    const fetchFn = async (url, opts) => {
      starts.push(Date.now());
      return answer(url, opts, starts.length);
    };
    return { fetchFn, starts };
  }

  // Sends each URL once the one before it has started, and answers by URL.
  // Requests that wait for the pace together may start in any order, so
  // these tests queue each one while the one before it runs.
  async function inTurn(urls, answers) {
    const started = {};
    const order = [];
    const waiting = {};
    const fetchFn = async (url) => {
      started[url] = Date.now();
      order.push(url);
      waiting[url]?.();
      return answers[url]();
    };
    // Settled as sent, so a rejection isn't left unhandled while the next one waits.
    const settle = (promise) => promise.then(
      (value) => ({ status: 'fulfilled', value }),
      (reason) => ({ status: 'rejected', reason }),
    );
    const sent = [];
    for (let i = 0; i < urls.length; i += 1) {
      const start = new Promise((resolve) => { waiting[urls[i]] = resolve; });
      sent.push(settle(shared.pacedAemApiFetch(fetchFn, urls[i], {})));
      // eslint-disable-next-line no-await-in-loop
      await start;
    }
    return { results: await Promise.all(sent), started, order };
  }

  it('starts at most one request every 200 ms, also after an idle period', async () => {
    const { fetchFn, starts } = recorder();
    await Promise.all(Array.from({ length: 6 }, () => shared.pacedAemApiFetch(fetchFn, 'u', {})));
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    await Promise.all(Array.from({ length: 6 }, () => shared.pacedAemApiFetch(fetchFn, 'u', {})));
    const gaps = starts.slice(1).map((start, index) => start - starts[index]);
    assert.equal(starts.length, 12);
    assert.ok(gaps.every((gap) => gap >= 195), `gaps ${gaps}`);
  });

  it('retries a 429 and pauses everything queued for Retry-After', async () => {
    const { fetchFn, starts } = recorder((url, opts, count) => (count === 1
      ? new Response(null, { status: 429, headers: { 'retry-after': '1' } })
      : new Response(null, { status: 201 })));
    const answers = await Promise.all([
      shared.pacedAemApiFetch(fetchFn, 'a', {}),
      shared.pacedAemApiFetch(fetchFn, 'b', {}),
    ]);
    assert.deepEqual(answers.map((resp) => resp.status), [201, 201]);
    assert.equal(starts.length, 3);
    // The 429 asked for 1 s; the queued request waited for it too.
    assert.ok(starts[1] - starts[0] >= 950, `waited ${starts[1] - starts[0]} ms`);
  });

  it('returns the last answer once the retries are used up', async () => {
    const { fetchFn, starts } = recorder(() => new Response(null, { status: 429, headers: { 'retry-after': '0' } }));
    assert.equal((await shared.pacedAemApiFetch(fetchFn, 'u', {})).status, 429);
    assert.equal(starts.length, 4);
  });

  it('does not retry a 503, which the server may have run', async () => {
    const { fetchFn, starts } = recorder(() => new Response(null, { status: 503, headers: { 'retry-after': '0' } }));
    assert.equal((await shared.pacedAemApiFetch(fetchFn, 'u', {})).status, 503);
    assert.equal(starts.length, 1);
  });

  it('does not retry a POST after a network error, which the server may have run, but pauses the site for 60 s', async (test) => {
    // A preflight the rate limit refused fails as a network error. daFetch
    // answers a failed fetch with new Response(null, { status: 500, statusText }),
    // type 'default'; plain fetch throws, and the pacer answers as daFetch does.
    const clock = fakeApiClock(test);
    const url = (name) => `https://api.aem.live/org/sites/net-post/preview/${name}`;
    const starts = [];
    const answers = {
      [url('a')]: () => { throw new TypeError('Failed to fetch'); },
      [url('b')]: () => new Response(null, { status: 500, statusText: 'Failed to fetch' }),
      [url('c')]: () => new Response(null, { status: 201 }),
    };
    const fetchFn = async (target) => {
      starts.push([target, clock.now()]);
      return answers[target]();
    };
    const begin = clock.now();
    const thrown = await shared.pacedAemApiFetch(fetchFn, url('a'), { method: 'POST' });
    const made = await shared.pacedAemApiFetch(fetchFn, url('b'), { method: 'POST' });
    const sent = await shared.pacedAemApiFetch(fetchFn, url('c'), { method: 'POST' });
    assert.deepEqual([thrown.status, made.status, sent.status], [500, 500, 201]);
    assert.equal(shared.isRateLimited(thrown), true);
    assert.equal(shared.isRateLimited(made), true);
    // Each started once, the next one 60 s after the network error before it.
    assert.deepEqual(starts.map(([target, at]) => [target, at - begin]), [
      [url('a'), 0], [url('b'), 60000], [url('c'), 120000],
    ]);
  });

  it('neither retries nor pauses for a 500 from the server', async () => {
    const { results: [failed, sent], started, order } = await inTurn(['a', 'b'], {
      a: () => ({ status: 500, ok: false, type: 'cors' }),
      b: () => new Response(null, { status: 201 }),
    });
    assert.deepEqual([failed.value.status, sent.value.status], [500, 201]);
    assert.deepEqual(order, ['a', 'b']);
    assert.ok(started.b - started.a < 500, `waited ${started.b - started.a} ms`);
  });
});

// The API host counts 10 requests/s per site and topic, a browser's preflight
// included, and answers every request of the site with 429 for 60 s once
// tripped. A refused preflight fails as a network error.
describe('pacedAemApiFetch and the rate limit', () => {
  const api = (site, resource) => `https://api.aem.live/org/sites/${site}/${resource}`;

  function recorder(clock, answer = () => new Response(null, { status: 200 })) {
    const starts = [];
    const begin = clock.now();
    const fetchFn = async (url, opts) => {
      starts.push(clock.now() - begin);
      return answer(url, opts, starts.length);
    };
    return { fetchFn, starts };
  }

  it('paces each site on its own, a first call to a URL counting twice for its preflight', async (test) => {
    const clock = fakeApiClock(test);
    const begin = clock.now();
    const starts = [];
    const fetchFn = async (url) => {
      starts.push([url, clock.now() - begin]);
      return new Response(null, { status: 200 });
    };
    await shared.pacedAemApiFetch(fetchFn, api('pace-a', 'source/x.html'), {});
    await shared.pacedAemApiFetch(fetchFn, api('pace-a', 'source/x.html'), {});
    await shared.pacedAemApiFetch(fetchFn, api('pace-b', 'source/x.html'), {});
    await shared.pacedAemApiFetch(fetchFn, api('pace-a', 'source/y.html'), {});
    assert.deepEqual(starts, [
      [api('pace-a', 'source/x.html'), 0], // a new URL: request and preflight
      [api('pace-a', 'source/x.html'), 400], // its preflight is cached now
      [api('pace-b', 'source/x.html'), 400], // another site doesn't wait
      [api('pace-a', 'source/y.html'), 600],
    ]);
  });

  it('waits at least 1 s after an answer that puts the site at 70% of its limit, without saying the site is busy', async (test) => {
    const clock = fakeApiClock(test);
    const near = { 'x-ratelimit-rate': '7', 'x-ratelimit-limit': '10' };
    const under = { 'x-ratelimit-rate': '6.9', 'x-ratelimit-limit': '10' };
    const { fetchFn, starts } = recorder(clock, (url, opts, count) => new Response(null, {
      status: 200, headers: count === 1 ? near : under,
    }));
    const waits = [];
    const onWait = (ms) => waits.push(ms);
    await shared.pacedAemApiFetch(fetchFn, api('near-limit', 'source/x.html'), {}, { onWait });
    await shared.pacedAemApiFetch(fetchFn, api('near-limit', 'source/x.html'), {}, { onWait });
    await shared.pacedAemApiFetch(fetchFn, api('near-limit', 'source/x.html'), {}, { onWait });
    // 1 s instead of the pace's 400 ms after the first call, then the pace again.
    assert.deepEqual(starts, [0, 1000, 1200]);
    assert.deepEqual(waits, []);
  });

  it('slows queued calls for the busy site without delaying another site', async (test) => {
    const clock = fakeApiClock(test);
    const begin = clock.now();
    const starts = [];
    const first = api('near-queued', 'source/first.json');
    const queued = api('near-queued', 'source/next.json');
    const other = api('near-other', 'source/first.json');
    const fetchFn = async (url) => {
      starts.push([url, clock.now() - begin]);
      return new Response(null, {
        status: 200,
        headers: url === first ? { 'x-ratelimit-rate': '7', 'x-ratelimit-limit': '10' } : {},
      });
    };
    await Promise.all([first, queued, other].map((url) => shared.pacedAemApiFetch(fetchFn, url)));
    assert.deepEqual(starts, [[first, 0], [other, 0], [queued, 1000]]);
  });

  it("waits for a 429's Retry-After, at most 60 s, and retries once within about 2 minutes", async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn, starts } = recorder(clock, () => new Response(null, { status: 429, headers: { 'retry-after': '120' } }));
    const resp = await shared.pacedAemApiFetch(fetchFn, api('limit-429', 'source/x.html'), {});
    assert.equal(resp.status, 429);
    assert.equal(shared.isRateLimited(resp), true);
    assert.deepEqual(starts, [0, 60000]);
  });

  it('retries a 429 once its Retry-After is over', async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn, starts } = recorder(clock, (url, opts, count) => (count === 1
      ? new Response(null, { status: 429, headers: { 'retry-after': '60' } })
      : new Response(null, { status: 201 })));
    const resp = await shared.pacedAemApiFetch(fetchFn, api('limit-once', 'preview/x'), { method: 'POST' });
    assert.equal(resp.status, 201);
    assert.deepEqual(starts, [0, 60000]);
  });

  it("treats daFetch's network error on a read as the rate limit: 60 s pause, one retry", async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn, starts } = recorder(clock, () => new Response(null, { status: 500, statusText: 'Failed to fetch' }));
    const resp = await shared.pacedAemApiFetch(fetchFn, api('net-read', 'config/editor/da.json'), {});
    assert.equal(resp.status, 500);
    assert.equal(shared.isRateLimited(resp), true);
    assert.deepEqual(starts, [0, 60000]);
  });

  it('answers a thrown network error as daFetch does, the rate limit', async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn, starts } = recorder(clock, () => { throw new TypeError('Failed to fetch'); });
    const resp = await shared.pacedAemApiFetch(fetchFn, api('net-throw', 'source/x.html'), {});
    assert.deepEqual([resp.status, shared.isRateLimited(resp)], [500, true]);
    assert.deepEqual(starts, [0, 60000]);
  });

  it('pauses 60 s for a 429 without a Retry-After', async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn, starts } = recorder(clock, (url, opts, count) => (count === 1
      ? new Response(null, { status: 429 })
      : new Response(null, { status: 200 })));
    assert.equal((await shared.pacedAemApiFetch(fetchFn, api('no-header', 'source/x.html'), {})).status, 200);
    assert.deepEqual(starts, [0, 60000]);
  });

  it('spreads a pause by up to 10%, at most 1 s, so paused pages come back apart', async (test) => {
    const clock = fakeApiClock(test);
    const { apiClock } = shared;
    apiClock.random = () => 1;
    const answer = (retryAfter) => (url, opts, count) => (count === 1
      ? new Response(null, { status: 429, headers: { 'retry-after': retryAfter } })
      : new Response(null, { status: 200 }));
    const long = recorder(clock, answer('60'));
    await shared.pacedAemApiFetch(long.fetchFn, api('spread-long', 'source/x.html'), {});
    const short = recorder(clock, answer('2'));
    await shared.pacedAemApiFetch(short.fetchFn, api('spread-short', 'source/x.html'), {});
    const gap = ({ starts }) => starts[1] - starts[0];
    assert.deepEqual([gap(long), gap(short)], [61000, 2200]);
  });

  it('retries a POST after a network error only when the caller says it can run twice', async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn, starts } = recorder(clock, (url, opts, count) => (count === 1
      ? new Response(null, { status: 500, statusText: 'Failed to fetch' })
      : new Response(null, { status: 200 })));
    const resp = await shared.pacedAemApiFetch(fetchFn, api('net-idem', 'preview/x'), { method: 'POST' }, { idempotent: true });
    assert.equal(resp.status, 200);
    assert.deepEqual(starts, [0, 60000]);
  });

  it('says how long it waits for the site before each wait, and 0 when it goes on', async (test) => {
    const clock = fakeApiClock(test);
    const waits = [];
    const { fetchFn } = recorder(clock, (url, opts, count) => (count === 1
      ? new Response(null, { status: 429, headers: { 'retry-after': '60' } })
      : new Response(null, { status: 200 })));
    await shared.pacedAemApiFetch(fetchFn, api('on-wait', 'source/x.html'), {}, { onWait: (ms) => waits.push(ms) });
    assert.deepEqual(waits, [60000, 0]);
    // A call queued behind the pause is told too.
    const limited = async () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    await shared.pacedAemApiFetch(limited, api('on-wait-q', 'a'), {}, { retry: false });
    const queued = [];
    await shared.pacedAemApiFetch(fetchFn, api('on-wait-q', 'b'), {}, { onWait: (ms) => queued.push(ms) });
    assert.deepEqual(queued, [60000, 0]);
  });

  it('sends once with retry: false, still pausing the site', async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn, starts } = recorder(clock, (url, opts, count) => (count === 1
      ? new Response(null, { status: 429, headers: { 'retry-after': '60' } })
      : new Response(null, { status: 200 })));
    const first = await shared.pacedAemApiFetch(fetchFn, api('no-retry', 'jobs/j/details'), {}, { retry: false });
    assert.equal(first.status, 429);
    await shared.pacedAemApiFetch(fetchFn, api('no-retry', 'jobs/j/details'), {});
    assert.deepEqual(starts, [0, 60000]);
  });

  it('does not send a call sent at most once while the site is paused', async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn, starts } = recorder(clock, () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }));
    await shared.pacedAemApiFetch(fetchFn, api('paused-once', 'live/a'), { method: 'POST' }, { retry: false });
    const resp = await shared.pacedAemApiFetch(fetchFn, api('paused-once', 'live/b'), { method: 'POST' }, { retry: false });
    assert.deepEqual([resp.status, resp.headers.get('retry-after'), shared.isRateLimited(resp)], [429, '60', true]);
    assert.deepEqual(starts, [0]);
  });

  it('after a pause, sends one call first and holds the others until it answers', async (test) => {
    fakeApiClock(test);
    const limited = async () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    await shared.pacedAemApiFetch(limited, api('one-first', 'trip'), {}, { retry: false });
    const sent = [];
    let answerFirst;
    const fetchFn = async (url) => {
      sent.push(url);
      if (sent.length === 1) return new Promise((resolve) => { answerFirst = resolve; });
      return new Response(null, { status: 200 });
    };
    const calls = [api('one-first', 'a'), api('one-first', 'b')]
      .map((url) => shared.pacedAemApiFetch(fetchFn, url, {}));
    const flush = async () => {
      for (let i = 0; i < 20; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setImmediate(resolve); });
      }
    };
    await flush();
    assert.equal(sent.length, 1);
    answerFirst(new Response(null, { status: 200 }));
    const answers = await Promise.all(calls);
    assert.deepEqual(answers.map((resp) => resp.status), [200, 200]);
    assert.equal(sent.length, 2);
  });

  it('answers a network error with any message, and lets the next call go', { timeout: 5000 }, async (test) => {
    fakeApiClock(test);
    const limited = async () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    await shared.pacedAemApiFetch(limited, api('newline', 'trip'), {}, { retry: false });
    const failed = async () => { throw new TypeError('Failed\nto fetch'); };
    const resp = await shared.pacedAemApiFetch(failed, api('newline', 'first'), { method: 'POST' });
    assert.equal(shared.isRateLimited(resp), true);
    const next = await shared.pacedAemApiFetch(async () => new Response(null, { status: 200 }), api('newline', 'next'), {});
    assert.equal(next.status, 200);
  });

  it('gives up at its deadline while the first call after a pause never answers', { timeout: 5000 }, async (test) => {
    const clock = fakeApiClock(test);
    const limited = async () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    await shared.pacedAemApiFetch(limited, api('hung', 'trip'), {}, { retry: false });
    const sent = [];
    const hung = async (url) => {
      sent.push(url);
      return new Promise(() => {});
    };
    shared.pacedAemApiFetch(hung, api('hung', 'first'), {});
    while (!sent.length) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    const begin = clock.now();
    const once = await shared.pacedAemApiFetch(hung, api('hung', 'live/x'), { method: 'POST' }, { retry: false });
    assert.equal(shared.isRateLimited(once), true);
    assert.equal(clock.now(), begin);
    const read = await shared.pacedAemApiFetch(hung, api('hung', 'source/x.html'), {});
    assert.equal(shared.isRateLimited(read), true);
    assert.ok(clock.now() - begin <= 120000, `took ${clock.now() - begin} ms`);
    assert.deepEqual(sent, [api('hung', 'first')]);
  });

  it('gives up without sending once the pause would outlast the call\'s 2 minutes', async (test) => {
    const clock = fakeApiClock(test);
    const begin = clock.now();
    const { fetchFn, starts } = recorder(clock, () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }));
    await shared.pacedAemApiFetch(fetchFn, api('six', 'preview/trip'), { method: 'POST' }, { retry: false });
    const previews = await Promise.all(Array.from({ length: 6 }, (_, i) => shared.pacedAemApiFetch(
      fetchFn,
      api('six', `preview/page-${i}`),
      { method: 'POST' },
      { idempotent: true },
    )));
    assert.ok(previews.every(shared.isRateLimited));
    // The trip, then the one call that went first after the pause; it got the
    // next pause, which the others would only see end at their limit.
    assert.equal(starts.length, 2);
    assert.ok(clock.now() - begin <= 60000, `took ${clock.now() - begin} ms`);
  });
});

// A bulk job on the API host is the only record of which pages went live, so
// its watch waits out the rate limit instead of ending, and only reads.
describe('watchAemApiJob', () => {
  // A read that never answers holds no timer: keep the test's own timeout alive.
  const keepAlive = (test) => {
    const timer = setInterval(() => {}, 100);
    test.after(() => clearInterval(timer));
  };

  const job = (site) => `https://api.aem.live/org/sites/${site}/jobs/live-publish/job-1/details`;
  const resources = [{ path: '/a', status: 200 }];
  const running = () => Response.json({ state: 'running', data: { resources } });
  const stopped = () => Response.json({ state: 'stopped', data: { resources } });

  function reads(clock, answers) {
    const calls = [];
    const begin = clock.now();
    const fetchFn = async (url, opts = {}) => {
      calls.push({ url, method: opts.method, at: clock.now() - begin });
      return (answers.length > 1 ? answers.shift() : answers[0])();
    };
    return { fetchFn, calls };
  }

  it('reads the job at the interval until it is done', async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn, calls } = reads(clock, [running, stopped]);
    const result = await shared.watchAemApiJob(fetchFn, job('watch-done'), { maxWaitMs: 60000, intervalMs: 2000 });
    assert.equal(result.state, 'done');
    assert.deepEqual(result.job.data.resources, resources);
    const sent = calls.map(({ at, method }) => [at, method]);
    assert.deepEqual(sent, [[0, undefined], [2000, undefined]]);
  });

  it("waits out a 429's Retry-After and gives the watch that much more time", async (test) => {
    const clock = fakeApiClock(test);
    const limited = () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    const { fetchFn, calls } = reads(clock, [limited, stopped]);
    const waits = [];
    const result = await shared.watchAemApiJob(fetchFn, job('watch-429'), {
      maxWaitMs: 5000, intervalMs: 1000, onWait: (ms) => waits.push(ms),
    });
    assert.equal(result.state, 'done');
    assert.deepEqual(calls.map(({ at }) => at), [0, 60000]);
    assert.deepEqual(waits, [60000, 0]);
  });

  it('backs off 60 s after a network error, not the interval', async (test) => {
    const clock = fakeApiClock(test);
    const blocked = () => new Response(null, { status: 500, statusText: 'Failed to fetch' });
    const thrown = () => { throw new TypeError('Failed to fetch'); };
    const { fetchFn, calls } = reads(clock, [blocked, thrown, stopped]);
    const result = await shared.watchAemApiJob(fetchFn, job('watch-net'), { maxWaitMs: 5000, intervalMs: 1000 });
    assert.equal(result.state, 'done');
    assert.deepEqual(calls.map(({ at }) => at), [0, 60000, 120000]);
  });

  it('gives up after about 3 minutes of rate limit, saying the site was busy, with the last job read', async (test) => {
    const clock = fakeApiClock(test);
    const limited = () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });
    const { fetchFn, calls } = reads(clock, [running, limited]);
    const result = await shared.watchAemApiJob(fetchFn, job('watch-cap'), { maxWaitMs: 60000, intervalMs: 2000 });
    assert.equal(result.state, 'timeout');
    assert.equal(result.busy, true);
    assert.equal(result.error, 'The site is busy right now, so the publish job could not be checked.');
    assert.deepEqual(result.job.data.resources, resources);
    assert.ok(calls.at(-1).at < 180000, `last read at ${calls.at(-1).at}`);
  });

  it('reads a 5xx again after the interval and ends on any other refusal or an ended job', async (test) => {
    const clock = fakeApiClock(test);
    const failing = reads(clock, [
      () => new Response(null, { status: 503 }),
      () => new Response(null, { status: 404 }),
    ]);
    const refused = await shared.watchAemApiJob(failing.fetchFn, job('watch-404'), { maxWaitMs: 60000, intervalMs: 2000 });
    assert.deepEqual(
      [refused.state, refused.status, refused.error],
      ['refused', 404, 'Job status check failed: 404'],
    );
    assert.equal(failing.calls.length, 2);
    const cancelled = reads(clock, [() => Response.json({ state: 'cancelled', data: { resources } })]);
    const ended = await shared.watchAemApiJob(cancelled.fetchFn, job('watch-end'), { maxWaitMs: 60000, intervalMs: 2000 });
    assert.equal(ended.state, 'ended');
    assert.equal(ended.job.state, 'cancelled');
    assert.equal(ended.error, 'The publish job was cancelled.');
  });

  // A read that never answers, or whose body never arrives, can't hold the
  // watch past its time: it is aborted at the deadline, and the site isn't
  // paused for it as for a network error.
  it('ends at its time when a read never answers, aborting it without pausing the site', { timeout: 5000 }, async (test) => {
    fakeApiClock(test);
    keepAlive(test);
    let signal;
    const fetchFn = (url, opts = {}) => {
      ({ signal } = opts);
      return new Promise(() => {});
    };
    const result = await shared.watchAemApiJob(fetchFn, job('watch-hung'), { maxWaitMs: 50, intervalMs: 10 });
    assert.deepEqual([result.state, result.busy], ['timeout', false]);
    assert.equal(signal?.aborted, true);
    assert.equal(shared.apiClock.sites.get('org/watch-hung').pausedUntil, 0);
  });

  it('ends at its time with the last job read when a body never arrives', { timeout: 5000 }, async (test) => {
    const clock = fakeApiClock(test);
    keepAlive(test);
    const silent = () => new Response(new ReadableStream({ start() {} }), { status: 200 });
    const { fetchFn, calls } = reads(clock, [running, silent]);
    const result = await shared.watchAemApiJob(fetchFn, job('watch-body'), { maxWaitMs: 50, intervalMs: 10 });
    assert.equal(result.state, 'timeout');
    assert.deepEqual(result.job.data.resources, resources);
    assert.equal(calls.length, 2);
  });

  it('times out while the job runs, not busy', async (test) => {
    const clock = fakeApiClock(test);
    const { fetchFn } = reads(clock, [running]);
    const result = await shared.watchAemApiJob(fetchFn, job('watch-time'), { maxWaitMs: 6000, intervalMs: 2000 });
    assert.deepEqual(
      [result.state, result.busy, result.error],
      ['timeout', false, 'Job polling timed out or encountered an error'],
    );
  });
});

// The worker answers 503 `rate-limited` when the API host limits it on a Helix 6 site.
describe('workerBusyMessage', () => {
  it("is the worker's message for a 503 rate-limited, else null", () => {
    const busy = { error: 'The site is busy right now. Try again in about a minute.', code: 'rate-limited', retryAfter: 60 };
    assert.equal(shared.workerBusyMessage(503, busy), busy.error);
    assert.equal(shared.workerBusyMessage(503, { code: 'rate-limited' }), shared.SITE_BUSY);
    assert.equal(shared.workerBusyMessage(503, { code: 'permission-check-unavailable', error: 'x' }), null);
    assert.equal(shared.workerBusyMessage(403, busy), null);
    assert.equal(shared.workerBusyMessage(503, null), null);
  });
});

describe('readWorkerBusy', () => {
  it("reads the worker's busy message from a 503 only, leaving the body to the caller", async () => {
    const busy = { error: 'The site is busy right now. Try again in about a minute.', code: 'rate-limited' };
    const limited = Response.json(busy, { status: 503 });
    assert.equal(await shared.readWorkerBusy(limited), busy.error);
    assert.deepEqual(await limited.json(), busy);
    assert.equal(await shared.readWorkerBusy(Response.json({ code: 'permission-check-unavailable' }, { status: 503 })), null);
    const refused = Response.json(busy, { status: 403 });
    assert.equal(await shared.readWorkerBusy(refused), null);
    assert.equal(refused.bodyUsed, false);
  });
});

describe('adminUrl', () => {
  const page = { org: 'org', site: 'site', path: '/drafts/x' };

  it('keeps admin.hlx.page with the ref for legacy sites', () => {
    assert.equal(adminUrl('preview', page, false), 'https://admin.hlx.page/preview/org/site/main/drafts/x');
    assert.equal(adminUrl('live', { ...page, ref: 'release-42' }, false), 'https://admin.hlx.page/live/org/site/release-42/drafts/x');
  });

  it('uses api.aem.live without a ref for Helix 6 sites', () => {
    assert.equal(adminUrl('preview', page, true), 'https://api.aem.live/org/sites/site/preview/drafts/x');
    assert.equal(adminUrl('live', { ...page, ref: 'release-42' }, true), 'https://api.aem.live/org/sites/site/live/drafts/x');
  });

  it('builds the bulk endpoints', () => {
    // admin.hlx.page takes bulk paths at /*; api.aem.live at the resource root.
    assert.equal(adminUrl('live', { ...page, path: '/*' }, false), 'https://admin.hlx.page/live/org/site/main/*');
    assert.equal(adminUrl('live', { ...page, path: '/' }, true), 'https://api.aem.live/org/sites/site/live/');
  });

  it('adds a leading slash', () => {
    assert.equal(adminUrl('preview', { ...page, path: 'drafts/x' }, true), 'https://api.aem.live/org/sites/site/preview/drafts/x');
    assert.equal(adminUrl('preview', { ...page, path: 'drafts/x' }, false), 'https://admin.hlx.page/preview/org/site/main/drafts/x');
  });
});

describe('isAemApiUrl', () => {
  it('recognizes api.aem.live links only', () => {
    assert.equal(isAemApiUrl('https://api.aem.live/org/sites/site/jobs/live-publish/job-1'), true);
    assert.equal(isAemApiUrl('https://admin.hlx.page/job/org/site/main/publish/job-1'), false);
    assert.equal(isAemApiUrl('https://api.aem.live.example.com/x'), false);
    assert.equal(isAemApiUrl('not a url'), false);
  });
});

describe('aemApiUrl', () => {
  it('builds the URL of a site resource on api.aem.live', () => {
    assert.equal(aemApiUrl('org', 'site', 'source/drafts/x.html'), 'https://api.aem.live/org/sites/site/source/drafts/x.html');
    assert.equal(aemApiUrl('org', 'site', 'config/editor/da.json'), 'https://api.aem.live/org/sites/site/config/editor/da.json');
  });
});

describe('pingBackend', () => {
  it('names the backend the ping answers, or null without an answer', async () => {
    const hlx6 = pingFetch({ 'x-api-upgrade-available': 'true' });
    assert.equal(await shared.pingBackend('org', 'pb-hlx6', hlx6.fetchFn), 'hlx6');
    assert.equal(await shared.pingBackend('org', 'pb-legacy', pingFetch().fetchFn), 'legacy');
    assert.equal(await shared.pingBackend('org', 'pb-down', pingFetch({}, 503).fetchFn), null);
  });

  it("shares isHlx6's answers: one ping per site and page load", async () => {
    const { fetchFn, calls } = pingFetch({ 'x-api-upgrade-available': 'true' });
    assert.equal(await isHlx6('org', 'pb-shared', fetchFn), true);
    assert.equal(await shared.pingBackend('org', 'pb-shared', fetchFn), 'hlx6');
    assert.equal(calls.length, 1);
  });
});

// Where a browser previews and publishes a site: the worker's answer first (it
// honours the site's pin and an operator's da override), the page's own ping
// when the worker can't tell, else legacy, as before Helix 6.
describe('writeBackend', () => {
  const noPing = async () => assert.fail('the worker answered: no ping');

  it("takes the worker's hlx6 or legacy without pinging", async () => {
    assert.equal(await shared.writeBackend('org', 'wb-1', 'hlx6', noPing), 'hlx6');
    assert.equal(await shared.writeBackend('org', 'wb-1', 'legacy', noPing), 'legacy');
  });

  it("asks the ping when the worker names no backend or doesn't know it", async () => {
    const hlx6 = pingFetch({ 'x-api-upgrade-available': 'true' });
    assert.equal(await shared.writeBackend('org', 'wb-2', undefined, hlx6.fetchFn), 'hlx6');
    assert.equal(await shared.writeBackend('org', 'wb-3', 'unknown', pingFetch().fetchFn), 'legacy');
  });

  it('falls back to legacy, as before Helix 6, when neither can tell', async () => {
    assert.equal(await shared.writeBackend('org', 'wb-4', 'unknown', pingFetch({}, 503).fetchFn), 'legacy');
    const offline = async () => { throw new TypeError('Failed to fetch'); };
    assert.equal(await shared.writeBackend('org', 'wb-5', undefined, offline), 'legacy');
  });
});

// The v1 plugin and inbox can't read `backend` from v1 worker answers, which
// don't change, so they ask GET /api/v2/backend (publish-requests-worker#42).
describe('askWorkerBackend', () => {
  const WORKER = 'https://worker.example';
  function workerFetch(answer) {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return answer(url);
    };
    return { fetchFn, calls };
  }

  it('asks the worker with the user\'s token and takes its hlx6 or legacy', async () => {
    const hlx6 = workerFetch(() => Response.json({ backend: 'hlx6' }));
    assert.equal(await shared.askWorkerBackend(WORKER, 'org', 'awb-1', 'tok', hlx6.fetchFn), 'hlx6');
    assert.equal(hlx6.calls[0].url, `${WORKER}/api/v2/backend?org=org&site=awb-1`);
    assert.equal(hlx6.calls[0].init.headers.Authorization, 'Bearer tok');
    assert.ok(hlx6.calls[0].init.signal, 'the ask has no time limit');
    const legacy = workerFetch(() => Response.json({ backend: 'legacy' }));
    assert.equal(await shared.askWorkerBackend(WORKER, 'org', 'awb-2', 'tok', legacy.fetchFn), 'legacy');
  });

  it('is null when the worker can\'t say', async () => {
    const answers = [
      () => Response.json({ backend: 'unknown' }),
      () => Response.json({ error: 'Not found' }, { status: 404 }),
      () => new Response('unavailable', { status: 503 }),
      () => new Response('not json', { status: 200 }),
      () => { throw new TypeError('Failed to fetch'); },
    ];
    const results = await Promise.all(answers.map((answer, index) => shared.askWorkerBackend(
      WORKER,
      'org',
      `awb-none-${index}`,
      'tok',
      workerFetch(answer).fetchFn,
    )));
    assert.deepEqual(results, [null, null, null, null, null]);
  });

  it('asks once per site and page load, and again after no answer', async () => {
    let backend = 'unknown';
    const { fetchFn, calls } = workerFetch(() => Response.json({ backend }));
    assert.equal(await shared.askWorkerBackend(WORKER, 'org', 'awb-3', 'tok', fetchFn), null);
    backend = 'hlx6';
    assert.equal(await shared.askWorkerBackend(WORKER, 'org', 'awb-3', 'tok', fetchFn), 'hlx6');
    backend = 'legacy';
    assert.equal(await shared.askWorkerBackend(WORKER, 'org', 'awb-3', 'tok', fetchFn), 'hlx6');
    assert.equal(calls.length, 2);
  });

  // A page can ask the CI worker (`env=ci`) and later the production one: an
  // answer belongs to the worker that gave it and is never handed to another.
  it("keeps each worker's answer apart", async () => {
    const ci = workerFetch(() => Response.json({ backend: 'hlx6' }));
    const prod = workerFetch(() => Response.json({ backend: 'legacy' }));
    assert.equal(await shared.askWorkerBackend('https://ci.example', 'org', 'awb-4', 'tok', ci.fetchFn), 'hlx6');
    assert.equal(await shared.askWorkerBackend('https://prod.example', 'org', 'awb-4', 'tok', prod.fetchFn), 'legacy');
    assert.equal(await shared.askWorkerBackend('https://ci.example', 'org', 'awb-4', 'tok', ci.fetchFn), 'hlx6');
    assert.deepEqual([ci.calls.length, prod.calls.length], [1, 1]);
    assert.equal(prod.calls[0].url, 'https://prod.example/api/v2/backend?org=org&site=awb-4');
  });
});

describe('v1Backend', () => {
  const hlx6Ping = () => pingFetch({ 'x-api-upgrade-available': 'true' });

  it('takes the worker\'s hlx6 for a pinned site, even when the ping fails', async () => {
    assert.equal(await shared.v1Backend('org', 'v1b-1', Promise.resolve('hlx6'), pingFetch({}, 503).fetchFn), 'hlx6');
  });

  it('takes the worker\'s legacy, an operator\'s da pin, over a Helix 6 ping', async () => {
    assert.equal(await shared.v1Backend('org', 'v1b-2', 'legacy', hlx6Ping().fetchFn), 'legacy');
  });

  it('asks the ping when the worker can\'t say', async () => {
    assert.equal(await shared.v1Backend('org', 'v1b-3', Promise.resolve(null), hlx6Ping().fetchFn), 'hlx6');
    assert.equal(await shared.v1Backend('org', 'v1b-4', null, pingFetch().fetchFn), 'legacy');
    assert.equal(await shared.v1Backend('org', 'v1b-5', Promise.reject(new Error('x')), hlx6Ping().fetchFn), 'hlx6');
  });

  it('falls back to legacy, as before Helix 6, when neither can say', async () => {
    assert.equal(await shared.v1Backend('org', 'v1b-6', Promise.resolve(null), pingFetch({}, 503).fetchFn), 'legacy');
    const offline = async () => { throw new TypeError('Failed to fetch'); };
    assert.equal(await shared.v1Backend('org', 'v1b-7', undefined, offline), 'legacy');
  });

  it('pings while the worker is asked, so a slow worker adds no wait to the ping', async () => {
    const ping = pingFetch();
    let answer;
    const worker = new Promise((resolve) => { answer = resolve; });
    const backend = shared.v1Backend('org', 'v1b-8', worker, ping.fetchFn);
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.equal(ping.calls.length, 1);
    answer('hlx6');
    assert.equal(await backend, 'hlx6');
  });
});
