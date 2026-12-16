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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import createTransport from '../../../tools/localization-core/source/transport.js';

function harness() {
  let t = 0;
  const sleeps = [];
  const timers = [];
  const clock = { now: () => t };
  const sleep = (ms) => new Promise((resolve) => {
    sleeps.push(ms);
    timers.push({ at: t + ms, resolve });
  });
  async function advance() {
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setImmediate(resolve); });
      if (!timers.length) return;
      timers.sort((a, b) => a.at - b.at);
      const next = timers.shift();
      t = Math.max(t, next.at);
      next.resolve();
    }
  }
  return {
    clock, sleep, sleeps, advance,
  };
}

test('starts at most one request per 125 ms for a site', async () => {
  const h = harness();
  const starts = [];
  const fetch = async () => {
    starts.push(h.clock.now());
    return new Response('ok');
  };
  const transport = createTransport({ clock: h.clock, sleep: h.sleep });
  const all = Promise.all([1, 2, 3, 4].map(() => transport.request('o', 's', fetch, 'u')));
  await h.advance();
  await all;
  assert.deepEqual(starts, [0, 125, 250, 375]);
});

test('different sites do not block each other', async () => {
  const h = harness();
  const starts = [];
  const fetch = async (url) => {
    starts.push([url, h.clock.now()]);
    return new Response('ok');
  };
  const transport = createTransport({ clock: h.clock, sleep: h.sleep });
  const all = Promise.all([
    transport.request('o', 'a', fetch, 'a1'),
    transport.request('o', 'b', fetch, 'b1'),
    transport.request('o', 'a', fetch, 'a2'),
    transport.request('o', 'b', fetch, 'b2'),
  ]);
  await h.advance();
  await all;
  assert.deepEqual(starts.filter(([, at]) => at === 0).map(([u]) => u).sort(), ['a1', 'b1']);
  assert.deepEqual(starts.filter(([, at]) => at === 125).map(([u]) => u).sort(), ['a2', 'b2']);
});

test('keeps at most 4 requests in flight per site', async () => {
  const h = harness();
  let inflight = 0;
  let peak = 0;
  const fetch = async () => {
    inflight += 1;
    peak = Math.max(peak, inflight);
    await h.sleep(1000);
    inflight -= 1;
    return new Response('ok');
  };
  const transport = createTransport({ clock: h.clock, sleep: h.sleep });
  const all = Promise.all(Array.from({ length: 10 }, () => transport.request('o', 's', fetch, 'u')));
  await h.advance();
  await all;
  assert.equal(peak, 4);
});

test('a 429 with Retry-After pauses the whole site queue', async () => {
  const h = harness();
  const starts = [];
  let first = true;
  const fetch = async (url) => {
    starts.push([url, h.clock.now()]);
    if (url === 'x' && first) {
      first = false;
      return new Response('', { status: 429, headers: { 'retry-after': '5' } });
    }
    return new Response('ok');
  };
  const transport = createTransport({ clock: h.clock, sleep: h.sleep });
  const all = Promise.all([
    transport.request('o', 's', fetch, 'x'),
    transport.request('o', 's', fetch, 'y'),
    transport.request('o', 's', fetch, 'z'),
  ]);
  await h.advance();
  const [rx] = await all;
  assert.equal(rx.status, 200);
  const later = starts.filter(([, at]) => at > 0);
  assert.ok(later.length >= 2);
  assert.ok(later.every(([, at]) => at >= 5000));
  assert.ok(starts.filter(([, at]) => at >= 5000).some(([u]) => u === 'x'));
});

test('retries network errors with backoff then throws the last error', async () => {
  const h = harness();
  let n = 0;
  const fetch = async () => {
    n += 1;
    throw new Error(`boom ${n}`);
  };
  const transport = createTransport({ clock: h.clock, sleep: h.sleep });
  const result = transport.request('o', 's', fetch, 'u').catch((e) => e);
  await h.advance();
  assert.equal((await result).message, 'boom 4');
  assert.equal(n, 4);
  assert.deepEqual(h.sleeps.filter((ms) => ms >= 1000), [1000, 2000, 4000]);
});

test('returns the last 429 response after the retries', async () => {
  const h = harness();
  let n = 0;
  const fetch = async () => {
    n += 1;
    return new Response('', { status: 429 });
  };
  const transport = createTransport({ clock: h.clock, sleep: h.sleep });
  const result = transport.request('o', 's', fetch, 'u');
  await h.advance();
  assert.equal((await result).status, 429);
  assert.equal(n, 4);
});

test('spaces starts from the actual start when a timer fires late', async () => {
  let t = 0;
  const starts = [];
  const clock = { now: () => t };
  const sleep = async (ms) => { t += ms + 500; };
  const fetch = async () => {
    starts.push(t);
    return new Response('ok');
  };
  const transport = createTransport({ clock, sleep });
  await Promise.all([1, 2, 3, 4].map(() => transport.request('o', 's', fetch, 'u')));
  starts.slice(1).forEach((at, i) => assert.ok(at - starts[i] >= 125, `starts ${starts}`));
});

test('a 429 pauses the site before its slot goes to a waiting request', async () => {
  const h = harness();
  const starts = [];
  let first = true;
  const fetch = async (url) => {
    starts.push([url, h.clock.now()]);
    if (url === 'a' && first) {
      first = false;
      return new Response('', { status: 429, headers: { 'retry-after': '5' } });
    }
    return new Response('ok');
  };
  const transport = createTransport({ clock: h.clock, sleep: h.sleep });
  const all = Promise.all(['a', 'b', 'c', 'd', 'e'].map((u) => transport.request('o', 's', fetch, u)));
  await h.advance();
  await all;
  const e = starts.find(([u]) => u === 'e')[1];
  assert.ok(e >= 5000, `e started at ${e}`);
});

test('a 429 pauses the site even when the retries are spent', async () => {
  const h = harness();
  const starts = [];
  const fetch = async (url) => {
    starts.push([url, h.clock.now()]);
    if (url === 'limited') return new Response('', { status: 429, headers: { 'retry-after': '60' } });
    return new Response('ok');
  };
  const transport = createTransport({ clock: h.clock, sleep: h.sleep });
  const limited = transport.request('o', 's', fetch, 'limited');
  await h.advance();
  const resp = await limited;
  assert.equal(resp.status, 429);
  const lastLimited = starts.filter(([u]) => u === 'limited').pop()[1];
  const next = transport.request('o', 's', fetch, 'next');
  await h.advance();
  await next;
  const at = starts.find(([u]) => u === 'next')[1];
  assert.ok(at >= lastLimited + 60000, `next started at ${at}, last 429 at ${lastLimited}`);
});
