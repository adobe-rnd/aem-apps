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
import createJobStore, {
  JOBS_KEY, LEGACY_JOB_KEYS, jobConnector,
} from '../../../../tools/apps/translation-tester/jobs-store.js';
import {
  connectorSavedNote, runSavedNote, progressText, resumeStatusError,
  showSavedJob,
} from '../../../../tools/apps/translation-tester/saved-jobs.js';

const memoryStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
};

const recordOf = (id, connector = 'sample') => ({
  version: 1, id, intent: { config: { connector } }, state: 'running',
});
const statusOf = (...states) => ({
  state: 'running',
  items: states.map(([lang, state]) => ({
    source: '/p/en/a.html', target: `/p/${lang}/a.html`, lang, state,
  })),
});
const meta = {
  org: 'o', site: 's', sourceLang: 'en', targets: ['de', 'fr'], stub: false,
};
const make = (initial) => {
  const storage = memoryStorage(initial);
  let t = 1000;
  const store = createJobStore({ storage, now: () => { t += 1; return t; } });
  return { storage, store };
};

test('saves the job record and its status, one job per connector id', () => {
  const { store, storage } = make();
  store.start('sample', recordOf('j1'), statusOf(['de', 'submitted']), meta);
  store.start('other', recordOf('j2', 'other'), statusOf(), { ...meta, stub: true });
  assert.deepEqual(store.list().map((e) => e.connectorId), ['sample', 'other']);
  assert.equal(store.get('sample').job.id, 'j1');
  assert.equal(store.get('sample').status.items[0].state, 'submitted');
  assert.equal(store.get('other').stub, true);
  assert.equal(store.get('sample').org, 'o');
  assert.equal('progress' in store.get('sample'), false);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem(JOBS_KEY))), ['sample', 'other']);
  store.start('sample', recordOf('j3'), statusOf(), meta);
  assert.equal(store.get('sample').job.id, 'j3');
  assert.equal(store.list().length, 2);
  assert.equal(jobConnector(store.get('other').job), 'other');
  assert.equal(JOBS_KEY, 'translation-tester:jobs:v3');
});

test('a second store on the same storage sees the saved jobs', () => {
  const { store, storage } = make();
  store.start('sample', recordOf('j1'), statusOf(), meta);
  assert.equal(createJobStore({ storage }).get('sample').job.id, 'j1');
});

test('update replaces the record and status only for the same job id', () => {
  const { store } = make();
  store.start('sample', recordOf('j1'), statusOf(['de', 'submitted']), meta);
  store.update('sample', { ...recordOf('j1'), state: 'done' }, statusOf(['de', 'applied']));
  assert.equal(store.get('sample').job.state, 'done');
  assert.equal(store.get('sample').status.items[0].state, 'applied');
  assert.equal(store.get('sample').startedAt, 1001);
  assert.equal(store.update('sample', recordOf('other'), statusOf()), null);
  assert.equal(store.update('missing', recordOf('j1', 'missing'), statusOf()), null);
  assert.equal(store.get('missing'), null);
  store.remove('sample');
  assert.equal(store.update('sample', recordOf('j1'), statusOf()), null);
});

test('discard removes only that connector job', () => {
  const { store } = make();
  store.start('sample', recordOf('j1'), statusOf(), meta);
  store.start('other', recordOf('j2', 'other'), statusOf(), meta);
  store.remove('sample');
  assert.deepEqual(store.list().map((e) => e.connectorId), ['other']);
});

LEGACY_JOB_KEYS.forEach((key) => {
  test(`the old key ${key} is ignored and removed`, () => {
    const { store, storage } = make({ [key]: JSON.stringify({ sample: { job: recordOf('old') } }) });
    assert.deepEqual(store.list(), []);
    assert.equal(storage.getItem(key), null);
  });
});

test('corrupt stored data reads as no jobs', () => {
  assert.deepEqual(make({ [JOBS_KEY]: 'not json' }).store.list(), []);
  assert.deepEqual(make({ [JOBS_KEY]: '[1]' }).store.list(), []);
});

const entryOf = (connectorId, extra = {}) => ({
  connectorId,
  startedAt: 5,
  targets: ['de', 'fr'],
  stub: false,
  status: statusOf(['de', 'applied'], ['fr', 'translating']),
  ...extra,
});
const fmt = (ts) => `T${ts}`;

test('progressText lists the state per language from the saved status', () => {
  assert.equal(progressText(entryOf('a')), 'de written · fr in progress');
  assert.equal(progressText(entryOf('a', { status: statusOf(['de', 'ready'], ['fr', 'plan-changed']) })), 'de ready · fr failed');
  assert.equal(progressText({ targets: ['de'] }), 'de unknown');
});

test('the Connector note lists every saved job and asks to load its connector', () => {
  const jobs = [entryOf('sample', { startedAt: 1 }), entryOf('lilt', { startedAt: 2 })];
  assert.equal(
    connectorSavedNote({ jobs, formatTime: fmt }),
    'Saved jobs: sample (T1) · lilt (T2). Load that connector from the gateway to continue.',
  );
  assert.equal(connectorSavedNote({ jobs: [] }), '');
});

test('the Run note names the connector, start and per-language status', () => {
  assert.equal(
    runSavedNote({ id: 'sample', entry: entryOf('sample'), formatTime: fmt }),
    'Saved job for sample from T5 · de written · fr in progress',
  );
  assert.equal(runSavedNote({ id: 'sample', entry: null }), '');
});

test('a status error on a stub job after a reload gets a clear hint', () => {
  const error = { code: 'vendor-error', message: 'unknown job' };
  const hinted = resumeStatusError({ error, entry: { stub: true }, sameSession: false });
  assert.equal(hinted.code, 'stub-job-lost');
  assert.match(hinted.message, /unknown job\. The stub vendor keeps jobs in memory/);
  assert.equal(resumeStatusError({ error, entry: { stub: true }, sameSession: true }), error);
  assert.equal(resumeStatusError({ error, entry: { stub: false }, sameSession: false }), error);
});

test('the saved-job note is hidden while a run is in progress', () => {
  const entry = { startedAt: 0, targets: ['de'] };
  assert.equal(showSavedJob({ entry, phase: 'running' }), false);
  ['idle', 'done', 'failed', 'stopped'].forEach((phase) => assert.equal(showSavedJob({ entry, phase }), true, phase));
  assert.equal(showSavedJob({ entry: null, phase: 'idle' }), false);
});
