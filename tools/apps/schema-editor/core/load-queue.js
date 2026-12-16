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

/**
 * Runs `load(key)` once per key, at most `concurrency` at a time, in queue order.
 * `want(keys)` queues keys at the back; `prioritize(keys)` moves the given keys that haven't
 * started to the front (queuing new ones there too). `stop()` drops what hasn't started.
 * A failed load is ignored: `load` reports its own errors.
 */
// eslint-disable-next-line import/prefer-default-export
export function createLoadQueue(load, { concurrency = 3 } = {}) {
  const queue = [];
  const seen = new Set();
  let running = 0;
  let stopped = false;

  let pump;
  const run = (key) => {
    running += 1;
    Promise.resolve()
      .then(() => load(key))
      .catch(() => {})
      .finally(() => {
        running -= 1;
        pump();
      });
  };
  pump = () => {
    while (!stopped && running < concurrency && queue.length) run(queue.shift());
  };

  return {
    want(keys) {
      if (stopped) return;
      keys.forEach((key) => {
        if (seen.has(key)) return;
        seen.add(key);
        queue.push(key);
      });
      pump();
    },
    prioritize(keys) {
      if (stopped) return;
      const front = [...new Set(keys)].filter((key) => !seen.has(key) || queue.includes(key));
      if (!front.length) return;
      const moved = new Set(front);
      const rest = queue.filter((key) => !moved.has(key));
      front.forEach((key) => seen.add(key));
      queue.splice(0, queue.length, ...front, ...rest);
      pump();
    },
    stop() {
      stopped = true;
      queue.length = 0;
    },
  };
}
