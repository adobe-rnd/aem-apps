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
import { expect } from '../../expect.js';
import { createHistory } from '../../../../../../tools/apps/schema-editor/core/model/history.js';

describe('schema model history', () => {
  it('undoes, redoes and coalesces', () => {
    let time = 0;
    const history = createHistory({ limit: 3, now: () => time });
    const m = [0, 1, 2, 3, 4, 5].map((i) => ({ i }));
    history.push(m[0], m[1], { label: 'one' });
    history.push(m[1], m[2], { label: 'type', coalesceKey: 'n:title' });
    time = 500;
    history.push(m[2], m[3], { label: 'type', coalesceKey: 'n:title' });
    expect(history.undo().model).to.equal(m[1]);
    expect(history.redo().model).to.equal(m[3]);
    time = 5000;
    history.push(m[3], m[4], { label: 'a' });
    history.push(m[4], m[5], { label: 'b' });
    expect(history.undoLabel).to.equal('b');
    expect(history.undo().model).to.equal(m[4]);
    expect(history.undo().model).to.equal(m[3]);
    expect(history.undo().model).to.equal(m[1]);
    expect(history.undo()).to.equal(null);
    expect(history.canRedo).to.equal(true);
    history.push(m[1], m[2]);
    expect(history.canRedo).to.equal(false);
  });

  it('starts a new step after seal, even while typing', () => {
    const history = createHistory({ now: () => 0 });
    const m = [0, 1, 2].map((i) => ({ i }));
    history.push(m[0], m[1], { coalesceKey: 'n:title' });
    history.seal();
    history.push(m[1], m[2], { coalesceKey: 'n:title' });
    expect(history.undo().model).to.equal(m[1]);
  });
});
