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
import { createEngine } from '../../../../../../tools/deps/da-sc-sdk/dist/index.js';
import { RecordStore } from '../../../../../../tools/apps/sc-studio/core/session/store.js';
import { createChannel } from '../../../../../../tools/apps/sc-studio/core/session/bus.js';

const schema = {
  title: 'Adventure',
  type: 'object',
  properties: {
    headline: { type: 'string', title: 'Headline', maxLength: 20 },
    detail: { type: 'string', title: 'Detail' },
  },
  required: ['headline'],
};
const record = () => ({
  metadata: { schemaName: 'adventure', title: 'Patagonia' },
  data: { headline: 'Walk the W', detail: 'Four seasons in a day.' },
});

/** A repository in memory: what it saved, and AEM routes that answer `routes[route]`. */
function memoryRepository({ json = record(), routes = {}, saveOk = true } = {}) {
  const repo = {
    saves: [],
    runs: [],
    versions: [],
    edited: 100,
    loadRecord: async () => json,
    loadSchema: async () => structuredClone(schema),
    lastEdited: async () => repo.edited,
    async saveRecord(document) {
      repo.saves.push(structuredClone(document));
      if (saveOk) repo.edited += 1;
      return { ok: saveOk, status: saveOk ? 200 : 500 };
    },
    status: async () => ({
      ok: true, status: 200, preview: { lastModified: 200 }, live: { lastModified: 300 },
    }),
    async run(route) {
      repo.runs.push(route);
      return routes[route] ?? { ok: true, status: 200 };
    },
    async createVersion(label) {
      repo.versions.push(label);
      return true;
    },
  };
  return repo;
}

async function open(options = {}) {
  const repository = memoryRepository(options);
  let clock = 1e12; // as Date.now(): far from the store's "no typing yet" (0)
  const store = new RecordStore({
    repository, createEngine, now: () => clock, ...options.store,
  });
  await store.load();
  const statuses = [];
  store.bus.statusState.subscribe(({ text }) => statuses.push(text));
  return {
    store, repository, statuses, tick: (ms) => { clock += ms; },
  };
}

test('a channel replays its last value only when asked to', () => {
  const state = createChannel({ replay: true });
  const event = createChannel();
  state.emit(1);
  event.emit(1);
  const got = [];
  state.subscribe((v) => got.push(`state ${v}`));
  const off = event.subscribe((v) => got.push(`event ${v}`));
  event.emit(2);
  off();
  event.emit(3);
  assert.deepEqual(got, ['state 1', 'event 2']);
});

test('load reads the record and its model, and fails with a message for the author', async () => {
  const { store } = await open();
  assert.equal(store.schemaName, 'adventure');
  assert.equal(store.title, 'Patagonia');
  assert.equal(store.draft.detail, 'Four seasons in a day.');
  assert.equal(store.errors, 0);

  const bad = new RecordStore({
    repository: memoryRepository({ json: { metadata: {}, data: {} } }), createEngine,
  });
  await assert.rejects(bad.load(), /names no schema/);
});

test('a record that doesn\'t exist yet asks for its model, then starts as picked and saves on its first edit', async () => {
  const repository = memoryRepository({ json: null });
  const asked = new RecordStore({ repository, createEngine });
  await assert.rejects(asked.load(), (error) => error.newRecord === true);

  const store = new RecordStore({ repository, createEngine });
  await store.load({ start: { metadata: { title: 'spring', schemaName: 'adventure' }, data: {} } });
  assert.equal(store.schemaName, 'adventure');
  assert.equal(store.title, 'spring');
  assert.equal(repository.saves.length, 0, 'not saved until the author edits it');
  store.engine.setField('/data/headline', 'New trek');
  await store.saved();
  assert.equal(repository.saves.at(-1).data.headline, 'New trek');
});

test('an edit saves the whole record, keeps the other fields, and sends the draft', async () => {
  const { store, repository, statuses } = await open();
  const drafts = [];
  store.bus.draftEvent.subscribe((data) => drafts.push(data));
  store.setField('/data/headline', 'Walk the W TEST');
  assert.equal(await store.saved(), true);
  assert.equal(repository.saves.length, 1);
  assert.deepEqual(repository.saves[0].data, { headline: 'Walk the W TEST', detail: 'Four seasons in a day.' });
  assert.deepEqual(drafts.map((d) => d.headline), ['Walk the W TEST']);
  assert.deepEqual(statuses.slice(-2), ['Saving…', 'Saved, not previewed yet']);
});

test('edits during a save are saved after it, never by a request racing it', async () => {
  const { store, repository } = await open();
  store.setField('/data/headline', 'One');
  store.setField('/data/headline', 'Two');
  store.setField('/data/headline', 'Three');
  await store.saved();
  assert.deepEqual(repository.saves.map((s) => s.data.headline), ['One', 'Three']);
});

test('undo puts back the field it changed and nothing else; a burst of typing is one step', async () => {
  const { store, repository, tick } = await open();
  store.setField('/data/headline', 'Walk the W T');
  tick(100);
  store.setField('/data/headline', 'Walk the W TEST');
  assert.equal(store.canUndo, true);
  assert.equal(store.undo(), true);
  assert.deepEqual(store.draft, record().data);
  assert.equal(store.canUndo, false);
  assert.equal(store.redo(), true);
  assert.equal(store.draft.headline, 'Walk the W TEST');
  await store.saved();
  assert.equal(repository.saves.at(-1).data.detail, 'Four seasons in a day.');
});

test('a failed save keeps the edit and says so', async () => {
  const { store, statuses } = await open({ saveOk: false });
  store.setField('/data/headline', 'Kept');
  assert.equal(await store.saved(), false);
  assert.equal(store.draft.headline, 'Kept');
  assert.match(statuses.at(-1), /Couldn't save/);
});

test('errors block Preview and say which fields', async () => {
  const { store, repository, statuses } = await open();
  store.setField('/data/headline', 'Far too long for a headline');
  assert.equal(store.errors, 1);
  assert.deepEqual(store.errorPointers, ['/data/headline']);
  const result = await store.publish([['preview', 'Previewing']]);
  assert.deepEqual(result, { ok: false, error: 'Fix 1 field before you preview.' });
  assert.deepEqual(repository.runs, []);
  assert.equal(statuses.at(-1), 'Fix 1 field before you preview or publish.');
});

test('Publish saves a version first, runs Preview then Live, and announces both tiers', async () => {
  const { store, repository } = await open();
  const published = [];
  store.bus.publishedEvent.subscribe((tiers) => published.push(tiers));
  const result = await store.publish([['preview', 'Previewing'], ['live', 'Publishing']]);
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(repository.versions, ['Published']);
  assert.deepEqual(repository.runs, ['preview', 'live']);
  assert.deepEqual(published, [['preview', 'live']]);
  assert.equal(store.busy, false);
});

test('a failed step stops Publish and names it', async () => {
  const { store, repository } = await open({ routes: { preview: { ok: false, status: 403 } } });
  const result = await store.publish([['preview', 'Previewing'], ['live', 'Publishing']]);
  assert.deepEqual(result, { ok: false, error: 'Previewing failed (403).' });
  assert.deepEqual(repository.runs, ['preview']);
});

test('a governance record is never previewed', async () => {
  const { store } = await open({ store: { sourceOnly: true } });
  const statuses = [];
  store.bus.statusState.subscribe(({ text }) => statuses.push(text));
  await store.showPublishState();
  assert.match(statuses.at(-1), /never published/);
});

test('a change saved elsewhere is noticed; Studio\'s own saves are not', async () => {
  const { store, repository } = await open();
  store.setField('/data/headline', 'Mine');
  await store.saved();
  assert.equal(await store.changedElsewhere(), false);
  repository.edited += 1; // someone else saved
  assert.equal(await store.changedElsewhere(), true);
});

test('a check that can\'t be made says so, instead of reading as "nobody changed it"', async () => {
  const { store, repository } = await open();
  const statuses = [];
  store.bus.statusState.subscribe(({ text }) => statuses.push(text));
  repository.lastEdited = async () => null; // the folder's list couldn't be read
  assert.equal(await store.changedElsewhere(), false);
  assert.match(statuses.at(-1), /Couldn't check whether this record was changed elsewhere/);
  repository.lastEdited = async () => { throw new Error('offline'); };
  assert.equal(await store.changedElsewhere(), false);
  assert.match(statuses.at(-1), /Couldn't check/);
  assert.equal(store.busy, false, 'the form is released again');
});

test('a save whose list can\'t be read keeps the earlier saved time, so the next check errs toward "changed"', async () => {
  const { store, repository } = await open();
  store.setField('/data/headline', 'Mine');
  await store.saved(); // took the saved time, 101
  const saved = repository.edited;
  repository.lastEdited = async () => null;
  store.setField('/data/headline', 'Mine again');
  await store.saved();
  repository.lastEdited = async () => saved + 1; // its own second save, which the failed list hid
  // a reload that costs nothing (everything is saved), never a silent overwrite of someone else
  assert.equal(await store.changedElsewhere(), true);
});

test('only the model\'s metadata fields are set, never its schema name', async () => {
  const { store } = await open();
  assert.equal(store.setMetadata('schemaName', 'other'), false);
  assert.equal(store.setMetadata('bad key', 'x'), false);
  assert.equal(store.metadata.schemaName, 'adventure');
});
