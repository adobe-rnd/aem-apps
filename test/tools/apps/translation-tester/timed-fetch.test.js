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
import timedFetch from '../../../../tools/apps/translation-tester/timed-fetch.js';

function manualTimer() {
  const timers = [];
  return {
    timers,
    setTimer: (fn) => { timers.push({ fn, cleared: false }); return timers.length - 1; },
    clearTimer: (id) => { timers[id].cleared = true; },
    fire: () => timers.filter((t) => !t.cleared).forEach((t) => t.fn()),
  };
}

const hang = (signal) => new Promise((resolve, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason));
});

test('a request that never answers is aborted after the timeout', async () => {
  const clock = manualTimer();
  const fetch = timedFetch((url, init) => hang(init.signal), { ms: 1000, ...clock });
  const pending = fetch('https://admin.da.live/source/o/s/a.html');
  clock.fire();
  await assert.rejects(pending, /took longer than 1 s/);
});

test('a body that never finishes is aborted after the timeout', async () => {
  const clock = manualTimer();
  const stalled = async (url, init) => ({ ok: true, text: () => hang(init.signal) });
  const fetch = timedFetch(stalled, { ms: 1000, ...clock });
  const resp = await fetch('https://admin.da.live/source/o/s/a.html');
  const reading = resp.text();
  clock.fire();
  await assert.rejects(reading, /took longer than 1 s/);
});

test('reading the body ends the timer, and the caller signal still aborts', async () => {
  const clock = manualTimer();
  const fetch = timedFetch(async () => new Response('ok'), clock);
  const resp = await fetch('https://admin.da.live/x');
  assert.equal(await resp.text(), 'ok');
  assert.equal(clock.timers[0].cleared, true);
  const caller = new AbortController();
  const hanging = timedFetch((url, init) => hang(init.signal), manualTimer())('https://x.test', { signal: caller.signal });
  caller.abort(new Error('stopped'));
  await assert.rejects(hanging, /stopped/);
});

test('a failed request ends the timer', async () => {
  const clock = manualTimer();
  const fetch = timedFetch(async () => { throw new TypeError('Failed to fetch'); }, clock);
  await assert.rejects(fetch('https://x.test'), /Failed to fetch/);
  assert.equal(clock.timers[0].cleared, true);
});
