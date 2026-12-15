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
// Swaps the API host pacer's clock (apiClock in tools/shared/hlx6.js) for one
// whose sleeps return at once and move its time on, so tests of 60 s waits
// don't wait, with pace state (sites, answered requests) of its own. The real clock
// and its state are back when the test ends. Pauses get no random spread.
import { apiClock } from '../../tools/shared/hlx6.js';

/**
 * @param {import('node:test').TestContext} test
 * @returns {{ now: () => number, sleeps: number[] }}
 */
export default function fakeApiClock(test) {
  const saved = { ...apiClock };
  let now = Date.now();
  const sleeps = [];
  apiClock.sites = new Map();
  apiClock.answered = new Set();
  apiClock.now = () => now;
  apiClock.random = () => 0;
  // Sleeps that overlap end together: each moves the time to its own end. Each
  // lasts one turn of the event loop, so an answer that is already due comes first.
  apiClock.sleep = async (ms) => {
    const until = now + ms;
    sleeps.push(ms);
    await new Promise((resolve) => { setImmediate(resolve); });
    now = Math.max(now, until);
  };
  test.after(() => Object.assign(apiClock, saved));
  return { now: () => now, sleeps };
}
