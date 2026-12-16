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
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAVED, blockedStatus, errorStatus, publishStatus,
} from '../../../../../../tools/apps/sc-studio/core/session/record-status.js';

const at = (iso) => ({ lastModified: iso });

test('publishStatus: saved since the last preview reads as not previewed yet', () => {
  assert.equal(publishStatus({ edited: Date.parse('2026-01-02'), preview: at('2026-01-01T00:00:00Z') }), SAVED);
  assert.equal(publishStatus({ edited: 0, preview: undefined }), SAVED);
});

test('publishStatus: previewed, not published; then published', () => {
  const preview = at('2026-01-02T10:00:00Z');
  assert.match(publishStatus({ edited: 0, preview }), /^Previewed .*, not published$/);
  assert.match(publishStatus({ edited: 0, preview, live: at('2026-01-01T10:00:00Z') }), /^Previewed .*, not published$/);
  assert.match(publishStatus({ edited: 0, preview, live: at('2026-01-02T11:00:00Z') }), /^Published /);
});

test('errorStatus and blockedStatus count the fields, singular and plural', () => {
  assert.equal(errorStatus(1), 'Fix 1 field before you preview or publish.');
  assert.equal(errorStatus(3), 'Fix 3 fields before you preview or publish.');
  assert.equal(errorStatus(2, true), 'Fill in 2 fields.');
  assert.equal(blockedStatus(1, false), 'Fix 1 field before you preview.');
  assert.equal(blockedStatus(2, true), 'Fix 2 fields before you publish.');
});
