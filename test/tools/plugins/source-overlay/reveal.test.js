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
import revealBlock from '../../../../tools/plugins/source-overlay/reveal.js';

describe('revealBlock', () => {
  it('does not scroll to an entry that is fully visible', () => {
    assert.equal(revealBlock(10, 90, 100), null);
    assert.equal(revealBlock(0, 100, 100), null);
  });

  it('moves a partly visible entry the least', () => {
    assert.equal(revealBlock(-20, 30, 100), 'nearest');
    assert.equal(revealBlock(80, 130, 100), 'nearest');
  });

  it('centres an entry that is not in the window', () => {
    assert.equal(revealBlock(-80, -10, 100), 'center');
    assert.equal(revealBlock(150, 200, 100), 'center');
    assert.equal(revealBlock(100, 150, 100), 'center');
  });

  it('puts the start of an entry that is taller than the window at the top', () => {
    assert.equal(revealBlock(-50, 200, 100), 'start');
    assert.equal(revealBlock(300, 500, 100), 'start');
  });
});
