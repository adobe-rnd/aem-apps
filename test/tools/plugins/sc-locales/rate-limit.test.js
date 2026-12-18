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
// Ported from SC Studio (AEMXSC/sc-studio test/core), by Courtney Remekie.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter } from '../../../../tools/plugins/sc-locales/core/rate-limit.js';

/** A clock that moves only when the limiter waits. */
function fakeClock() {
  let t = 0;
  return { now: () => t, wait: async (ms) => { t += ms; } };
}

test('createLimiter spaces tasks by their cost at its rate', async () => {
  const clock = fakeClock();
  const limit = createLimiter({ rate: 5, ...clock });
  const started = [];
  const task = async () => { started.push(clock.now()); };
  await Promise.all([1, 2, 3].map(() => limit(task, { cost: 2 })));
  // 2 counted requests at 5 a second: one every 400 ms
  assert.deepEqual(started, [0, 400, 800]);
});

test('createLimiter runs at most maxInFlight tasks at once, and frees a slot when one fails', async () => {
  const limit = createLimiter({ maxInFlight: 2, rate: Infinity, now: () => 0 });
  let running = 0;
  let most = 0;
  const task = (fail) => limit(async () => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((r) => { setTimeout(r, 5); });
    running -= 1;
    if (fail) throw new Error('refused');
    return 'ok';
  });
  const results = await Promise.allSettled([task(true), task(), task(), task()]);
  assert.equal(most, 2);
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
});
