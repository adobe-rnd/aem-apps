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
  dateParts, editSpan, fileDetails, publishState, shortNames, textChange, timelineItems,
  timelineKey, versionSpan, when,
} from '../../../../../../tools/apps/sc-studio/core/model/versions.js';
import { versionRows } from '../../../../../../tools/apps/sc-studio/core/model/record-helpers.js';

const rows = versionRows([
  { timestamp: 600, users: [{ email: 'me@x' }] },
  { timestamp: 500, users: [{ email: 'you@x' }] },
  {
    timestamp: 400, users: [{ email: 'you@x' }], url: '/v/2', label: 'Published',
  },
  { timestamp: 300, users: [{ email: 'me@x' }] },
  { timestamp: 200, users: [{ email: 'bot@x', isAgentic: true }] },
  { timestamp: 100, users: [{ email: 'me@x' }], url: '/v/1' },
]);

test('timeline: saved versions on their own, the edits between them as one group', () => {
  const items = timelineItems(rows);
  assert.deepEqual(items.map((i) => (i.version ? i.version.url : i.audits.map((a) => a.at))), [
    [600, 500], '/v/2', [300, 200], '/v/1',
  ]);
  assert.deepEqual(items.map(timelineKey), ['audit-500', '/v/2', 'audit-200', '/v/1']);
});

test('timeline: "Only me" keeps that person\'s versions and edits', () => {
  assert.deepEqual(timelineItems(rows, 'me@x').map((i) => (i.version ? i.version.url : i.audits.map((a) => a.at))), [
    [600, 300], '/v/1',
  ]);
  assert.deepEqual(timelineItems([], 'me@x'), []);
});

test('a group of edits spans the saved versions on either side of it; none newer is now', () => {
  const url = (v) => v?.url ?? null;
  const span = (audits) => {
    const { before, after } = editSpan(rows, audits);
    return [url(before), url(after)];
  };
  const [top, , middle] = timelineItems(rows);
  assert.deepEqual(span(top.audits), ['/v/2', null]);
  assert.deepEqual(span(middle.audits), ['/v/1', '/v/2']);
  // "Only me" merges groups across a hidden version: the span is still the versions around it
  assert.deepEqual(span(timelineItems(rows, 'me@x')[0].audits), ['/v/1', null]);
  // edits older than every saved version have nothing before them to compare with
  const unsaved = versionRows([{ timestamp: 2, users: [] }, { timestamp: 1, users: [] }]);
  assert.deepEqual(editSpan(unsaved, unsaved).before, null);
});

test('a changed value splits into what it shares with the other and what differs', () => {
  assert.deepEqual(textChange('in a day', 'in a day.'), {
    then: ['in a day', '', ''], now: ['in a day', '.', ''],
  });
  assert.deepEqual(textChange('Los Cuernos section.', 'Los Cuernos'), {
    then: ['Los Cuernos', ' section.', ''], now: ['Los Cuernos', '', ''],
  });
  assert.deepEqual(textChange('open now', 'closed now'), {
    then: ['', 'open', ' now'], now: ['', 'closed', ' now'],
  });
  // shared start and end never overlap when the change repeats them
  assert.deepEqual(textChange('aa', 'aaa'), { then: ['aa', '', ''], now: ['aa', 'a', ''] });
});

test('an agent\'s edits are marked, as Experience Workspace marks them', () => {
  assert.equal(rows.find((r) => r.at === 200).by, 'bot@x (agent)');
  assert.deepEqual(rows.find((r) => r.at === 200).emails, ['bot@x']);
});

test('date and time as the Versions panel shows them', () => {
  const at = new Date(2026, 11, 10, 15, 59).getTime();
  assert.deepEqual(dateParts(at), { date: 'Dec 10, 2026', time: '3:59 PM' });
});

test('version count and last modifier as Experience Workspace\'s file details show them', () => {
  const list = [
    { timestamp: 100, url: '/versionsource/a/1.html', users: [{ email: 'Ann@x.com' }] },
    { timestamp: 300, users: [{ email: 'Bo.Lee@x.com' }, { email: 'cy@x.com' }] },
    { timestamp: 200, url: '/versionsource/a/2.html', users: [{ email: 'ann@x.com' }] },
    { timestamp: 250, url: '/versionsource/a/2.html', users: [] },
  ];
  assert.deepEqual(fileDetails(list), { version: 2, modifiedBy: 'bo.lee, cy' }, 'saved copies only, once each');
  assert.deepEqual(fileDetails([{ timestamp: 1, url: 'https://bus/.versions/01J', users: [{ email: 'a@x' }] }]), { version: 1, modifiedBy: 'a' }, 'Source Bus copies count');
  assert.deepEqual(fileDetails([]), { version: 0, modifiedBy: 'anonymous' });
  assert.deepEqual(fileDetails([{ timestamp: 1, users: [] }]), { version: 0, modifiedBy: 'anonymous' });
  assert.equal(fileDetails(null), null, 'history unreadable');
});

test('people by the name part of their email, lowercased, as Experience Workspace shows them', () => {
  assert.equal(shortNames(['John.Doe@example.com', 'bo.lee@x.com']), 'john.doe, bo.lee');
  assert.equal(shortNames(['', undefined]), '');
});

test('status: Published, Previewed or Draft, against the last save', () => {
  const at = (iso) => ({ lastModified: new Date(iso).toUTCString() });
  const saved = Date.parse('2026-11-30T12:00:00Z');
  assert.equal(publishState({ preview: at('2026-11-30T12:05:00Z'), live: at('2026-11-30T12:06:00Z') }, saved).label, 'Published');
  assert.equal(publishState({ preview: at('2026-11-30T12:05:00Z'), live: at('2026-11-01T00:00:00Z') }, saved).label, 'Previewed');
  assert.equal(publishState({ preview: at('2026-11-29T00:00:00Z'), live: at('2026-11-29T00:00:00Z') }, saved).label, 'Draft', 'saved since');
  assert.equal(publishState(null, 0).label, 'Draft');
});

test('the first and last versions, whichever order DA lists them in', () => {
  const span = versionSpan([
    { timestamp: 300, users: [{ email: 'C.Day@x' }] },
    { timestamp: 100, users: [{ email: 'a@x' }] },
    { timestamp: 200, users: [] },
  ]);
  assert.deepEqual(span, { first: { at: 100, by: 'a' }, last: { at: 300, by: 'c.day' } }, 'names as EW shows them');
  assert.equal(versionSpan([]), null);
  assert.equal(when(0), '');
  assert.match(when(Date.parse('2026-11-30T17:24:00Z')), /Nov 30, 2026/);
});
