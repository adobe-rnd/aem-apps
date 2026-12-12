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
/* eslint-disable import/no-relative-packages -- Repository tests import the local app package. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { editMentions, insertMention, mentionQuery } from '../../../../tools/apps/workfront/mentions.js';

const user = { id: 'jamie', name: 'Jamie Rivera', type: 'user' };

test('mention queries support names and caret positions but not email addresses or selected mentions', () => {
  assert.deepEqual(mentionQuery('Hi @Jamie R and more', 11), {
    start: 3, end: 11, query: 'Jamie R',
  });
  assert.deepEqual(mentionQuery('@', 1), { start: 0, end: 1, query: '' });
  assert.equal(mentionQuery('jamie@example.com', 17), null);
  assert.equal(mentionQuery('@Jamie\nhello', 12), null);
  const selected = insertMention({ text: '@', mentions: [] }, mentionQuery('@', 1), user);
  assert.equal(mentionQuery(selected.text, selected.caret, selected.mentions), null);
});

test('selection inserts a tracked mention at the caret without replacing following text', () => {
  const draft = { text: 'Hi @Ja please review', mentions: [] };
  const selected = insertMention(draft, mentionQuery(draft.text, 6), user);
  assert.equal(selected.text, 'Hi @Jamie Rivera  please review');
  assert.equal(selected.caret, 17);
  assert.deepEqual(selected.mentions, [{
    ...user, start: 3, end: 16,
  }]);
});

test('mention ranges follow surrounding edits and disappear when their names or boundaries change', () => {
  const original = insertMention({ text: '@', mentions: [] }, mentionQuery('@', 1), user);
  const before = `Hi ${original.text}`;
  const shifted = editMentions(original.text, before, original.mentions);
  assert.equal(shifted[0].start, 3);
  assert.equal(shifted[0].end, 16);
  assert.deepEqual(editMentions(before, `${before}please review`, shifted), shifted);
  assert.deepEqual(editMentions(before, before.replace('Rivera', 'Smith'), shifted), []);
  assert.deepEqual(editMentions(before, 'Hi ', shifted), []);
  assert.deepEqual(editMentions(before, before.replace('Rivera', 'Riverax'), shifted), []);
  assert.deepEqual(editMentions(before, before.replace('Hi @', 'Hi x@'), shifted), []);
});
