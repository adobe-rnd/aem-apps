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
import {
  deployCard, hasUnpublished, itemState, itemsSummary, relativeTime, sendOutcome,
} from '../../../../../../tools/apps/sc-studio/core/session/deploy.js';

const env = (iso, status = 200) => ({ status, lastModified: iso && new Date(iso).toUTCString(), url: 'https://x' });

test('unpublished changes: previewed, and never published or published before', () => {
  assert.equal(hasUnpublished({ preview: env('2026-12-10T10:00Z'), live: env('2026-12-10T09:00Z') }), true);
  assert.equal(hasUnpublished({ preview: env('2026-12-10T10:00Z'), live: env(null, 404) }), true);
  assert.equal(hasUnpublished({ preview: env('2026-12-10T10:00Z'), live: env('2026-12-10T10:00Z') }), false);
  assert.equal(hasUnpublished({ preview: env(null, 404), live: env(null, 404) }), false, 'never previewed');
  assert.equal(hasUnpublished(undefined), false);
});

test('a destination card: its time and URL once AEM has it', () => {
  const status = { preview: env('2026-12-10T10:00Z'), live: env(null, 404) };
  assert.deepEqual(deployCard(status, 'preview'), { ok: true, url: 'https://x', time: status.preview.lastModified });
  assert.deepEqual(deployCard(status, 'live'), { ok: false, url: 'https://x', time: null });
  assert.deepEqual(deployCard(undefined, 'live'), { ok: false, url: null, time: null });
});

test('times as Experience Workspace\'s Send says them: today, yesterday, or the day', () => {
  const now = new Date(2026, 11, 10, 15, 0);
  assert.match(relativeTime(new Date(2026, 11, 10, 9, 5), now), /^Today at 09:05$/);
  assert.match(relativeTime(new Date(2026, 11, 9, 23, 30), now), /^Yesterday at 23:30$/);
  assert.match(relativeTime(new Date(2026, 10, 3, 8, 0), now), /, 08:00$/);
  assert.equal(relativeTime(null, now), null);
  assert.equal(relativeTime('nope', now), null);
});

test('a record on the page, against a destination: never sent, changed since, or sent', () => {
  const item = { edited: Date.parse('2026-12-10T10:00Z'), preview: 'Thu, 10 Dec 2026 11:00:00 GMT', live: 'Thu, 10 Dec 2026 09:00:00 GMT' };
  assert.equal(itemState(item, 'preview'), 'done');
  assert.equal(itemState(item, 'live'), 'changed');
  assert.equal(itemState({ edited: 1 }, 'live'), 'never');
});

test('page mode\'s cards say how many records still need sending', () => {
  const at = (iso) => new Date(iso).toUTCString();
  const items = [
    { edited: Date.parse('2026-12-10T10:00Z'), preview: at('2026-12-10T11:00Z'), live: at('2026-12-10T11:00Z') },
    { edited: Date.parse('2026-12-10T10:00Z'), preview: at('2026-12-10T11:00Z') },
    { edited: Date.parse('2026-12-10T12:00Z'), preview: at('2026-12-10T11:00Z') },
  ];
  assert.equal(itemsSummary(items, 'preview'), '1 of 3 records changed since preview');
  assert.equal(itemsSummary(items, 'live'), '2 of 3 records not published');
  assert.equal(itemsSummary(items.slice(0, 1), 'live'), 'All 1 record published');
  assert.equal(itemsSummary([], 'live'), 'No records on this page');
});

test('Send\'s outcome: errors to fix first, then failures, then a toast with the count', () => {
  const run = {
    target: 'preview', requested: 3, ready: 3, blocked: 0, failed: 0,
  };
  assert.deepEqual(sendOutcome(run), { ok: true, toast: '3 records previewed' });
  assert.deepEqual(sendOutcome({
    ...run, target: 'live', requested: 1, ready: 1,
  }), { ok: true, toast: '1 record published' });
  assert.deepEqual(sendOutcome({ ...run, ready: 1, blocked: 2 }), {
    ok: false, error: 'Fix the highlighted fields first: 2 records of 3 weren\'t previewed.',
  });
  assert.deepEqual(sendOutcome({ ...run, target: 'live', failed: 1 }), {
    ok: false, error: '1 of 3 records couldn\'t be published. Try again.',
  });
  assert.equal(sendOutcome({ ...run, blocked: 1, failed: 1 }).error.startsWith('Fix the highlighted'), true, 'errors to fix come first');
});
