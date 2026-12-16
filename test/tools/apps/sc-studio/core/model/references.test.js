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
  MAX_RECORDS, isRecordPath, referenceFields, referencesIn, resolveReferences,
} from '../../../../../../tools/apps/sc-studio/core/model/references.js';

const ref = (schemas) => ({ type: 'string', 'x-reference': { schemas } });
const ADVENTURE = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    alert: ref(['trail-alert']),
    related: { type: 'array', items: ref(['adventure']) },
  },
};
const ALERT = { type: 'object', properties: { title: { type: 'string' }, source: ref(['agency']) } };

const records = {
  '/alerts/torres': { metadata: { schemaName: 'trail-alert' }, data: { title: 'Torres open', source: '/agencies/conaf' } },
  '/adventures/alps': { metadata: { schemaName: 'adventure' }, data: { headline: 'Alps', alert: '/alerts/torres' } },
  '/agencies/conaf': { metadata: { schemaName: 'agency' }, data: { name: 'CONAF' } },
};
const recordOf = async (p) => records[p] ?? null;
const schemaOf = async (name) => ({ 'trail-alert': ALERT, adventure: ADVENTURE })[name] ?? null;
const doc = {
  metadata: { schemaName: 'adventure' },
  data: { headline: 'W trek', alert: '/alerts/torres', related: ['/adventures/alps', '/adventures/gone'] },
};

test('isRecordPath: a site path only', () => {
  assert.ok(isRecordPath('/alerts/torres'));
  ['https://x/y', '//evil/x', '/a/../b', 'alerts/torres', '', 7, null].forEach((v) => assert.ok(!isRecordPath(v), String(v)));
});

test('referencesIn: every reference in the data, lists included, in order', () => {
  assert.deepEqual(referencesIn(doc.data, referenceFields(ADVENTURE)), [
    { pointer: '/data/alert', path: '/alerts/torres' },
    { pointer: '/data/related/0', path: '/adventures/alps' },
    { pointer: '/data/related/1', path: '/adventures/gone' },
  ]);
  assert.deepEqual(referencesIn({ headline: '/not/a/reference' }, referenceFields(ADVENTURE)), []);
  assert.deepEqual(referencesIn(doc.data, []), []);
});

test('resolveReferences: the record unchanged, plus its linked records; a missing one is unresolved', async () => {
  const out = await resolveReferences(doc, { schema: ADVENTURE, recordOf, path: '/adventures/w-trek' });
  assert.deepEqual(out.data, doc.data);
  assert.deepEqual(Object.keys(out.references), ['/alerts/torres', '/adventures/alps']);
  assert.equal(out.references['/alerts/torres'].data.title, 'Torres open');
  assert.deepEqual(out.unresolved, [{ from: '/adventures/w-trek', pointer: '/data/related/1', path: '/adventures/gone' }]);
});

test('resolveReferences: depth 2 follows the linked records\' own references, once each, cycle-safe', async () => {
  const seen = [];
  const counted = async (p) => { seen.push(p); return recordOf(p); };
  const out = await resolveReferences(doc, {
    schema: ADVENTURE, recordOf: counted, schemaOf, path: '/adventures/w-trek', depth: 2,
  });
  assert.ok(out.references['/agencies/conaf'], 'two links away');
  assert.equal(seen.filter((p) => p === '/alerts/torres').length, 1, 'read once though linked twice');
  assert.ok(!seen.includes('/adventures/w-trek'), 'a link back to the record is not read');
});

test('resolveReferences: nothing to resolve gives empty references and no unresolved list', async () => {
  const out = await resolveReferences({ metadata: {}, data: { headline: 'x' } }, { schema: ADVENTURE, recordOf });
  assert.deepEqual(out.references, {});
  assert.equal(out.unresolved, undefined);
});

test('resolveReferences: a failing read is unresolved, not an error; reads are capped', async () => {
  const down = async () => { throw new Error('down'); };
  const failing = await resolveReferences(doc, { schema: ADVENTURE, recordOf: down });
  assert.equal(failing.unresolved.length, 3);
  const many = { data: { related: Array.from({ length: MAX_RECORDS + 10 }, (_, i) => `/adventures/a${i}`) } };
  let reads = 0;
  const counting = async () => { reads += 1; return null; };
  await resolveReferences(many, { schema: ADVENTURE, recordOf: counting });
  assert.equal(reads, MAX_RECORDS);
});
