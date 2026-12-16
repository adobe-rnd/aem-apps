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
import createRunner from '../../../../tools/apps/translation-tester/runner.js';
import {
  checkLanguages, languageStatus, statusSummary, itemProblems, fetchCounts, writeCounts,
  fetchSummary, writeSummary, planLines, shortKey,
} from '../../../../tools/apps/translation-tester/run-summary.js';

const item = (file, lang, state, extra = {}) => ({
  source: `/x/en/${file}.html`, target: `/x/${lang}/${file}.html`, lang, state, ...extra,
});
const job = (state, items, progress) => ({
  state, items, ...(progress === undefined ? {} : { progress }),
});

function harness({ statuses = [], overrides = {} } = {}) {
  const clock = { t: 0 };
  const calls = [];
  let poll = 0;
  const steps = {
    isLoaded: () => true,
    setup: async () => ({ summary: 'ok' }),
    load: async () => ({ summary: 'loaded' }),
    config: async () => ({ summary: 'not needed' }),
    languages: async () => ({ summary: '2 pairs' }),
    submit: async () => ({ summary: '1 file' }),
    status: async () => {
      const status = statuses[Math.min(poll, statuses.length - 1)];
      poll += 1;
      return { status, targets: ['de', 'fr'] };
    },
    ...overrides,
  };
  ['setup', 'load', 'config', 'languages', 'submit', 'status'].forEach((name) => {
    const fn = steps[name];
    steps[name] = (arg) => {
      calls.push(name);
      return fn(arg);
    };
  });
  const runner = createRunner({
    steps,
    wait: async (ms) => { clock.t += ms; },
  });
  return { runner, calls, clock };
}

const done = job('done', [item('a', 'de', 'applied'), item('a', 'fr', 'applied')]);
const stage = (runner, id) => runner.state.stages.find((s) => s.id === id);
const stageStatus = (runner, id) => stage(runner, id).status;

test('happy path runs every stage in order and counts the written pages', async () => {
  const { runner, calls } = harness({ statuses: [done] });
  await runner.run();
  assert.deepEqual(calls, ['setup', 'load', 'config', 'languages', 'submit', 'status']);
  assert.equal(runner.state.phase, 'done');
  assert.deepEqual(runner.state.stages.map((s) => s.status), Array(8).fill('ok'));
  assert.equal(stage(runner, 'status').summary, 'de written, fr written');
  assert.equal(stage(runner, 'fetch').summary, 'de 1 item, fr 1 item');
  assert.equal(stage(runner, 'write').summary, '2 pages written, 0 unchanged');
});

test('status updates the job every 30 s until it is done', async () => {
  const { runner, calls, clock } = harness({
    statuses: [
      job('running', [item('a', 'de', 'applied'), item('a', 'fr', 'translating')], 0.5),
      job('done', [item('a', 'de', 'applied'), item('a', 'fr', 'unchanged')]),
    ],
  });
  await runner.run();
  assert.deepEqual(calls.slice(5), ['status', 'status']);
  assert.equal(clock.t, 30000);
  assert.equal(runner.state.phase, 'done');
  assert.equal(stage(runner, 'write').summary, '1 page written, 1 unchanged');
});

test('while running the rows show progress and fetch and write run once something is written', async () => {
  const snaps = [];
  let poll = 0;
  const runner = createRunner({
    steps: {
      isLoaded: () => true,
      setup: async () => ({}),
      load: async () => ({}),
      config: async () => ({}),
      languages: async () => ({}),
      submit: async () => ({}),
      status: async () => {
        poll += 1;
        if (poll === 1) return { status: job('running', [item('a', 'de', 'translating')], 0.4), targets: ['de'] };
        if (poll === 2) return { status: job('running', [item('a', 'de', 'applied'), item('b', 'de', 'ready')]), targets: ['de'] };
        return { status: job('done', [item('a', 'de', 'applied'), item('b', 'de', 'applied')]), targets: ['de'] };
      },
    },
    wait: async () => {},
    onChange: (s) => snaps.push(s),
  });
  await runner.run();
  const first = snaps.find((s) => s.stages[5].summary === 'de in progress (40%)');
  assert.equal(first.stages[6].status, 'pending');
  const second = snaps.find((s) => s.stages[7].summary === '1 page written, 0 unchanged');
  assert.equal(second.stages[7].status, 'running');
  assert.equal(runner.state.phase, 'done');
});

test('stops at the first failing stage and keeps later stages pending', async () => {
  const { runner, calls } = harness({
    statuses: [done],
    overrides: { languages: async () => ({ error: { code: 'unsupported-language', message: 'no en→de' } }) },
  });
  await runner.run();
  assert.equal(runner.state.phase, 'failed');
  assert.equal(runner.state.failedAt, 'languages');
  assert.equal(runner.state.error.code, 'unsupported-language');
  assert.deepEqual(calls, ['setup', 'load', 'config', 'languages']);
  assert.equal(stageStatus(runner, 'submit'), 'pending');
});

test('a thrown step becomes an app-error failure', async () => {
  const { runner } = harness({
    statuses: [done],
    overrides: { setup: async () => { throw new Error('boom'); } },
  });
  await runner.run();
  assert.equal(runner.state.failedAt, 'setup');
  assert.equal(runner.state.error.code, 'app-error');
});

test('item problems are listed on their stage while the other items finish', async () => {
  const { runner } = harness({
    statuses: [job('done-with-issues', [
      item('a', 'de', 'applied'),
      item('a', 'fr', 'failed', { error: { code: 'vendor-error', message: 'x' } }),
      item('b', 'de', 'plan-changed'),
      item('b', 'fr', 'failed', { error: { code: 'unsupported-message', message: 'download' } }),
    ])],
  });
  await runner.run();
  const { state } = runner;
  assert.equal(state.phase, 'failed');
  assert.equal(state.failedAt, 'status');
  assert.deepEqual(state.problems.map((p) => `${p.step}:${p.id}:${p.lang}:${p.error.code}`), [
    'status:a.html:fr:vendor-error', 'fetch:b.html:fr:unsupported-message', 'write:b.html:de:plan-changed',
  ]);
  assert.equal(stageStatus(runner, 'fetch'), 'failed');
  assert.equal(stageStatus(runner, 'write'), 'failed');
  assert.equal(stage(runner, 'write').summary, '1 page written, 0 unchanged');
});

test('a failing update fails Status but still shows what the job did', async () => {
  const { runner } = harness({
    overrides: {
      status: async () => ({
        status: job('running', [item('a', 'de', 'applied'), item('a', 'fr', 'ready')]),
        targets: ['de', 'fr'],
        error: { code: 'connector-changed', message: 'new version' },
      }),
    },
  });
  await runner.run();
  assert.equal(runner.state.failedAt, 'status');
  assert.equal(runner.state.error.code, 'connector-changed');
  assert.equal(stageStatus(runner, 'write'), 'ok');
  assert.equal(stage(runner, 'write').summary, '1 page written, 0 unchanged');
});

test('a job where nothing came back skips Fetch and Write', async () => {
  const { runner } = harness({ statuses: [job('cancelled', [item('a', 'de', 'cancelled')])] });
  await runner.run();
  assert.equal(stageStatus(runner, 'fetch'), 'skipped');
  assert.equal(stage(runner, 'write').summary, 'nothing to write');
  assert.equal(runner.state.failedAt, 'status');
  assert.equal(runner.state.problems[0].error.code, 'item-failed');
});

test('polling has no time limit: it keeps going every 30 s until Stop', async () => {
  const waits = [];
  let polls = 0;
  const runner = createRunner({
    steps: {
      isLoaded: () => true,
      setup: async () => ({}),
      load: async () => ({}),
      config: async () => ({}),
      languages: async () => ({}),
      submit: async () => ({}),
      status: async () => {
        polls += 1;
        return { status: job('running', [item('a', 'de', 'translating')]), targets: ['de'] };
      },
    },
    wait: async (ms) => {
      waits.push(ms);
      if (waits.length === 500) runner.stop();
    },
  });
  await runner.run();
  assert.equal(polls, 500);
  assert.deepEqual([...new Set(waits)], [30000]);
  assert.equal(runner.state.phase, 'stopped');
  assert.equal(stageStatus(runner, 'status'), 'stopped');
});

test('Continue on a fresh runner resumes at Status and skips setup, languages and submit', async () => {
  const { runner, calls } = harness({ statuses: [done], overrides: { isLoaded: () => false } });
  await runner.continueJob();
  assert.deepEqual(calls, ['load', 'status']);
  assert.deepEqual(runner.state.stages.map((s) => s.status), [
    'skipped', 'ok', 'skipped', 'skipped', 'skipped', 'ok', 'ok', 'ok',
  ]);
  assert.equal(runner.state.phase, 'done');
});

test('Continue stops at Load when the connector cannot load', async () => {
  const { runner, calls } = harness({
    statuses: [done],
    overrides: {
      isLoaded: () => false,
      load: async () => ({ error: { code: 'no-gateway', message: 'Choose a gateway' } }),
    },
  });
  await runner.continueJob();
  assert.equal(runner.state.failedAt, 'load');
  assert.deepEqual(calls, ['load']);
});

test('Retry from here restarts at the failed stage and keeps earlier results', async () => {
  let attempt = 0;
  const { runner, calls } = harness({
    statuses: [done],
    overrides: {
      submit: async () => {
        attempt += 1;
        return attempt === 1 ? { error: { code: 'vendor-error', message: 'down' } } : { summary: 'ok' };
      },
    },
  });
  await runner.run();
  assert.equal(runner.state.failedAt, 'submit');
  await runner.retry();
  assert.equal(calls.filter((c) => c === 'setup').length, 1);
  assert.equal(runner.state.phase, 'done');
  assert.equal(stageStatus(runner, 'setup'), 'ok');
});

test('Retry after Languages or Submit runs Config again, so changed targets get their rows', async () => {
  let attempt = 0;
  const { runner, calls } = harness({
    statuses: [done],
    overrides: {
      languages: async () => {
        attempt += 1;
        return attempt === 1 ? { error: { code: 'unsupported-language', message: 'x' } } : { summary: 'ok' };
      },
    },
  });
  await runner.run();
  await runner.retry();
  assert.deepEqual(calls.slice(0, 6), ['setup', 'load', 'config', 'languages', 'config', 'languages']);
  assert.equal(runner.state.phase, 'done');
});

test('Retry after a Write problem updates the job again from Status', async () => {
  let poll = 0;
  const { runner, calls } = harness({
    overrides: {
      status: async () => {
        poll += 1;
        const state = poll === 1 ? 'plan-changed' : 'applied';
        return { status: job(poll === 1 ? 'done-with-issues' : 'done', [item('a', 'de', state)]), targets: ['de'] };
      },
    },
  });
  await runner.run();
  assert.equal(runner.state.failedAt, 'write');
  await runner.retry();
  assert.deepEqual(calls.slice(-2), ['status', 'status']);
  assert.equal(runner.state.phase, 'done');
});

test('Retry reloads the connector first when it is not loaded', async () => {
  let loaded = true;
  let attempt = 0;
  const { runner, calls } = harness({
    statuses: [done],
    overrides: {
      isLoaded: () => loaded,
      languages: async () => {
        attempt += 1;
        return attempt === 1 ? { error: { code: 'unsupported-language', message: 'x' } } : { summary: 'ok' };
      },
    },
  });
  await runner.run();
  loaded = false;
  await runner.retry();
  assert.deepEqual(calls.slice(0, 7), ['setup', 'load', 'config', 'languages', 'load', 'config', 'languages']);
});

test('Stop between calls ends the run and ignores the in-flight result', async () => {
  let release;
  const { runner, calls } = harness({
    statuses: [done],
    overrides: {
      submit: () => new Promise((resolve) => { release = () => resolve({ summary: 'late' }); }),
    },
  });
  const running = runner.run();
  await new Promise((resolve) => { setImmediate(resolve); });
  runner.stop();
  release();
  await running;
  assert.equal(runner.state.phase, 'stopped');
  assert.equal(stageStatus(runner, 'submit'), 'stopped');
  assert.equal(calls.includes('status'), false);
});

test('Stop while waiting between polls wakes the run', async () => {
  let wakeWait;
  const runner = createRunner({
    steps: {
      isLoaded: () => true,
      setup: async () => ({}),
      load: async () => ({}),
      config: async () => ({}),
      languages: async () => ({}),
      submit: async () => ({}),
      status: async () => ({ status: job('running', [item('a', 'de', 'submitted')]), targets: ['de'] }),
    },
    wait: () => new Promise((resolve) => { wakeWait = resolve; }),
  });
  const running = runner.run();
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(typeof wakeWait, 'function');
  runner.stop();
  await running;
  assert.equal(runner.state.phase, 'stopped');
});

test('a stale step result ends the run as stopped', async () => {
  const { runner, calls } = harness({
    statuses: [done],
    overrides: { submit: async () => ({ stale: true }) },
  });
  await runner.run();
  assert.equal(runner.state.phase, 'stopped');
  assert.equal(calls.includes('status'), false);
});

test('a new run after Stop starts fresh', async () => {
  const { runner } = harness({ statuses: [done] });
  runner.stop();
  await runner.run();
  assert.equal(runner.state.phase, 'done');
});

test('a step result with links shows them on the stage', async () => {
  const links = [{ text: 'page.html', url: 'https://da.live/edit#/o/s/x' }];
  const { runner } = harness({
    statuses: [done],
    overrides: { submit: async () => ({ summary: '1 file', links }) },
  });
  await runner.run();
  assert.deepEqual(stage(runner, 'submit').links, links);
  assert.deepEqual(stage(runner, 'status').links, []);
});

test('checkLanguages accepts supported pairs and names the unsupported ones', () => {
  const pairs = [{ source: 'en', targets: ['de', 'fr'] }, { source: 'de', targets: ['en'] }];
  assert.equal(checkLanguages({ pairs, sourceLang: 'en', targets: ['de'] }).summary, '3 pairs, en→de supported');
  const bad = checkLanguages({ pairs, sourceLang: 'en', targets: ['de', 'ja'] });
  assert.equal(bad.error.code, 'unsupported-language');
  assert.match(bad.error.message, /en→ja/);
  assert.doesNotMatch(bad.error.message, /en→de/);
  assert.equal(checkLanguages({ pairs, sourceLang: 'fr', targets: ['de'] }).error.code, 'unsupported-language');
  assert.equal(checkLanguages({ pairs: undefined, sourceLang: 'en', targets: ['de'] }).error.code, 'unsupported-language');
  assert.equal(checkLanguages({ pairs, sourceLang: 'en', targets: [] }).error.code, 'unsupported-language');
});

test('checkLanguages accepts any pair and ignores case', () => {
  assert.equal(checkLanguages({ pairs: 'any', sourceLang: 'en', targets: ['de'] }).error, undefined);
  const pairs = [{ source: 'EN', targets: ['DE'] }];
  assert.equal(checkLanguages({ pairs, sourceLang: 'en', targets: ['de'] }).error, undefined);
});

test('language status and the status line follow the core item states', () => {
  const items = [item('a', 'de', 'applied'), item('b', 'de', 'unchanged'), item('a', 'fr', 'translating')];
  assert.equal(languageStatus(items, 'de'), 'written');
  assert.equal(languageStatus(items, 'fr'), 'in progress');
  assert.equal(languageStatus([item('a', 'de', 'ready'), item('b', 'de', 'applied')], 'de'), 'ready');
  assert.equal(languageStatus([...items, item('c', 'de', 'plan-changed')], 'de'), 'failed');
  assert.equal(languageStatus([item('a', 'de', 'cancelled')], 'de'), 'cancelled');
  assert.equal(languageStatus(items, 'es'), 'in progress');
  assert.equal(statusSummary({ items, targets: ['de', 'fr'], progress: 0.4 }), 'de written, fr in progress (40%)');
});

test('item problems, counts and summaries', () => {
  const items = [
    item('a', 'de', 'applied'),
    item('b', 'de', 'failed', { error: { code: 'merge-error', message: 'm' } }),
    item('c', 'fr', 'cancelled'),
    item('d', 'fr', 'ready'),
  ];
  const problems = itemProblems(items);
  assert.deepEqual(problems.write.map((p) => p.id), ['b.html']);
  assert.deepEqual(problems.status.map((p) => p.error.code), ['item-failed']);
  assert.deepEqual(fetchCounts(items), { de: 2 });
  assert.deepEqual(writeCounts(items), { written: 1, unchanged: 0 });
  assert.equal(fetchSummary({ counts: { de: 2 }, targets: ['de', 'fr'] }), 'de 2 items, fr waiting');
  assert.equal(writeSummary({ written: 1, unchanged: 3 }), '1 page written, 3 unchanged');
  assert.equal(shortKey('1a2b3c4d-5e6f'), '1a2b3c4d…');
  assert.deepEqual(planLines({ items: [{ op: 'create', lang: 'de', target: { path: '/de/a.html' } }] }), ['create /de/a.html (de)']);
});
