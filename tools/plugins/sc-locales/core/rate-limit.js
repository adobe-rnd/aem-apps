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
/*
 * Paces requests to AEM's admin API, which allows a site 10 requests a second (over 10 s) and
 * then refuses them for a minute. As Experience Workspace's localization pages its status
 * requests (da-nx nx2/utils/rate-limit.js `createLimiter`): half that rate, a few at a time.
 *
 * Ported unchanged from SC Studio (AEMXSC/sc-studio core/rate-limit.js).
 */

const RATE = 5; // counted requests a second
const MAX_IN_FLIGHT = 4;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * A limiter: `limit(task, { cost })` runs `task` when a slot is free and the rate allows it.
 * `cost` is the requests it counts for: a browser call that needs a preflight costs 2.
 * @param {{ rate?: number, maxInFlight?: number, wait?: Function, now?: Function }} [options]
 */
// eslint-disable-next-line import/prefer-default-export
export function createLimiter({
  rate = RATE, maxInFlight = MAX_IN_FLIGHT, wait = sleep, now = Date.now,
} = {}) {
  let active = 0;
  let nextStart = 0;
  const waiting = [];

  const acquire = () => new Promise((resolve) => {
    if (active < maxInFlight) {
      active += 1;
      resolve();
    } else {
      waiting.push(resolve);
    }
  });
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  };

  return async (task, { cost = 1 } = {}) => {
    await acquire();
    try {
      while (nextStart > now()) {
        // eslint-disable-next-line no-await-in-loop
        await wait(nextStart - now());
      }
      nextStart = now() + (cost * 1000) / rate;
      return await task();
    } finally {
      release();
    }
  };
}
