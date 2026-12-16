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
  JOBS_KEY, LEGACY_JOB_KEYS, isLangDone, savedLang, savedWrite,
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

const jobOf = (key, id = 'sample') => ({
  submissionKey: key,
  connector: { id },
  targets: ['de', 'fr'],
  items: [{ id: 'a', path: '/p/en/a.html' }, { id: 'b', path: '/p/en/b.json' }],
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

test('saves and loads one job per connector id', () => {
  const { store, storage } = make();
  store.start('sample', jobOf('k1'), meta);
  store.start('other', jobOf('k2', 'other'), { ...meta, stub: true });
  assert.deepEqual(store.list().map((e) => e.connectorId), ['sample', 'other']);
  assert.equal(store.get('sample').job.submissionKey, 'k1');
  assert.equal(store.get('other').stub, true);
  assert.equal(store.get('sample').org, 'o');
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem(JOBS_KEY))), ['sample', 'other']);
  store.start('sample', jobOf('k3'), meta);
  assert.equal(store.get('sample').job.submissionKey, 'k3');
  assert.deepEqual(store.get('sample').progress, { langs: {}, writes: {} });
  assert.equal(store.list().length, 2);
});

test('a second store on the same storage sees the saved jobs', () => {
  const { store, storage } = make();
  store.start('sample', jobOf('k1'), meta);
  assert.equal(createJobStore({ storage }).get('sample').job.submissionKey, 'k1');
});

test('update replaces the job only for the same job key', () => {
  const { store } = make();
  store.start('sample', jobOf('k1'), meta);
  store.setStatuses('sample', 'k1', { de: 'ready' });
  const next = { ...jobOf('k1'), extra: true };
  store.update('sample', next);
  assert.equal(store.get('sample').job.extra, true);
  assert.equal(store.get('sample').progress.langs.de.status, 'ready');
  assert.equal(store.update('sample', jobOf('other-key')), null);
  assert.equal(store.update('missing', jobOf('k1', 'missing')), null);
  assert.equal(store.get('missing'), null);
});

test('progress records statuses, fetches and the last write result per item', () => {
  const { store } = make();
  store.start('sample', jobOf('k1'), meta);
  store.setStatuses('sample', 'k1', { de: 'ready', fr: 'in progress' });
  store.markFetched('sample', 'k1', 'de');
  let entry = store.get('sample');
  assert.equal(isLangDone(entry, 'de'), false);
  store.recordWrite('sample', 'k1', {
    lang: 'de', itemId: 'a', path: '/p/de/a.html', result: { written: true },
  });
  entry = store.get('sample');
  assert.equal(isLangDone(entry, 'de'), false);
  assert.deepEqual(savedWrite(entry, 'de', 'a'), { written: true, path: '/p/de/a.html' });
  store.recordWrite('sample', 'k1', {
    lang: 'de', itemId: 'b', path: '/p/de/b.json', result: { error: { code: 'da-error', message: 'x', extra: 1 } },
  });
  entry = store.get('sample');
  assert.equal(savedWrite(entry, 'de', 'b'), null);
  assert.deepEqual(entry.progress.writes['de:b'].error, { code: 'da-error', message: 'x' });
  assert.equal(isLangDone(entry, 'de'), false);
  store.recordWrite('sample', 'k1', {
    lang: 'de', itemId: 'b', path: '/p/de/b.json', result: { written: false },
  });
  entry = store.get('sample');
  assert.equal(isLangDone(entry, 'de'), true);
  assert.equal(isLangDone(entry, 'fr'), false);
  assert.equal(entry.progress.langs.fr.status, 'in progress');
});

test('progress updates for another job key or a discarded job are ignored', () => {
  const { store } = make();
  store.start('sample', jobOf('k1'), meta);
  assert.equal(store.markFetched('sample', 'old', 'de'), null);
  store.remove('sample');
  assert.equal(store.markFetched('sample', 'k1', 'de'), null);
  assert.equal(store.get('sample'), null);
});

test('a resume skips languages already fetched and written and their items', () => {
  const { store } = make();
  store.start('sample', jobOf('k1'), meta);
  store.markFetched('sample', 'k1', 'de');
  ['a', 'b'].forEach((itemId) => store.recordWrite('sample', 'k1', {
    lang: 'de', itemId, path: `/p/de/${itemId}`, result: { written: true },
  }));
  store.markFetched('sample', 'k1', 'fr');
  store.recordWrite('sample', 'k1', {
    lang: 'fr', itemId: 'a', path: '/p/fr/a', result: { written: true },
  });
  const entry = store.get('sample');
  assert.deepEqual(savedLang(entry, 'de'), {
    count: 2,
    pages: [{ id: 'a', lang: 'de', path: '/p/de/a' }, { id: 'b', lang: 'de', path: '/p/de/b' }],
  });
  assert.equal(savedLang(entry, 'fr'), null);
  assert.deepEqual(savedWrite(entry, 'fr', 'a'), { written: true, path: '/p/fr/a' });
  assert.equal(savedWrite(entry, 'fr', 'b'), null);
  assert.equal(savedLang(null, 'de'), null);
});

test('discard removes only that connector job', () => {
  const { store } = make();
  store.start('sample', jobOf('k1'), meta);
  store.start('other', jobOf('k2', 'other'), meta);
  store.remove('sample');
  assert.deepEqual(store.list().map((e) => e.connectorId), ['other']);
});

LEGACY_JOB_KEYS.forEach((key) => {
  test(`the old key ${key} is ignored and removed`, () => {
    const { store, storage } = make({ [key]: JSON.stringify({ sample: { job: jobOf('old') } }) });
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
  progress: { langs: { de: { status: 'ready', fetched: true, written: true }, fr: { status: 'in progress' } }, writes: {} },
  ...extra,
});
const fmt = (ts) => `T${ts}`;

test('progressText lists the furthest known state per language', () => {
  assert.equal(progressText(entryOf('a')), 'de written · fr in progress');
  assert.equal(progressText(entryOf('a', { progress: { langs: { de: { fetched: true } }, writes: {} } })), 'de fetched · fr unknown');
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
