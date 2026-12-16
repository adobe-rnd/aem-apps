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
import { expect } from '../expect.js';
import { createLoadQueue } from '../../../../../tools/apps/schema-editor/core/load-queue.js';

/** A load that records its start order and finishes when `finish(key)` is called. */
function manualLoad() {
  const started = [];
  const pending = new Map();
  const load = (key) => new Promise((resolve, reject) => {
    started.push(key);
    pending.set(key, { resolve, reject });
  });
  const finish = async (key, failed = false) => {
    const { resolve, reject } = pending.get(key);
    pending.delete(key);
    if (failed) reject(new Error('failed')); else resolve();
    await new Promise((resolve2) => { setTimeout(resolve2, 0); });
  };
  const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  return {
    started, load, finish, tick,
  };
}

describe('createLoadQueue', () => {
  it('loads every key once, at most `concurrency` at a time, in order', async () => {
    const {
      started, load, finish, tick,
    } = manualLoad();
    const queue = createLoadQueue(load, { concurrency: 2 });
    queue.want(['a', 'b', 'c', 'a']);
    await tick();
    expect(started).to.deep.equal(['a', 'b']);
    await finish('a');
    expect(started).to.deep.equal(['a', 'b', 'c']);
    queue.want(['b', 'c']);
    await finish('b');
    await finish('c');
    expect(started).to.deep.equal(['a', 'b', 'c']);
  });

  it('moves prioritized keys ahead of the waiting ones, without loading any twice', async () => {
    const {
      started, load, finish, tick,
    } = manualLoad();
    const queue = createLoadQueue(load, { concurrency: 1 });
    queue.want(['a', 'b', 'c', 'd']);
    await tick();
    queue.prioritize(['d', 'a', 'e']);
    await finish('a');
    await finish('d');
    await finish('e');
    await finish('b');
    await finish('c');
    expect(started).to.deep.equal(['a', 'd', 'e', 'b', 'c']);
  });

  it('keeps going after a failed load and stops on `stop`', async () => {
    const {
      started, load, finish, tick,
    } = manualLoad();
    const queue = createLoadQueue(load, { concurrency: 1 });
    queue.want(['a', 'b', 'c']);
    await tick();
    await finish('a', true);
    expect(started).to.deep.equal(['a', 'b']);
    queue.stop();
    await finish('b');
    queue.want(['d']);
    queue.prioritize(['c']);
    await tick();
    expect(started).to.deep.equal(['a', 'b']);
  });
});
