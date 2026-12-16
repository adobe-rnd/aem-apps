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
  checkLanguages, languageStatus, readyLangs, statusSummary, statusProblems,
  fetchSummary, writeSummary, shortKey,
} from '../../../../tools/apps/translation-tester/run-summary.js';

const item = (id, lang, status, extra = {}) => ({
  id, lang, status, ...extra,
});

function harness({ statuses = [], overrides = {} } = {}) {
  const clock = { t: 0 };
  const calls = [];
  const states = [];
  let poll = 0;
  const steps = {
    isLoaded: () => true,
    setup: async () => ({ summary: 'ok' }),
    load: async () => ({ summary: 'loaded' }),
    config: async () => ({ summary: 'not needed' }),
    languages: async () => ({ summary: '2 pairs' }),
    submit: async () => ({ summary: '1 file' }),
    status: async () => {
      const items = statuses[Math.min(poll, statuses.length - 1)];
      poll += 1;
      return { items, targets: ['de', 'fr'], progress: 0.4 };
    },
    fetch: async ({ lang }) => ({ items: [{ id: 'a', lang }] }),
    write: async ({ id, lang }) => ({ written: true, path: `/x/${lang}/${id}.html` }),
    ...overrides,
  };
  const label = {
    fetch: ({ lang }) => `fetch ${lang}`,
    write: ({ lang, id }) => `write ${lang} ${id}`,
  };
  ['setup', 'load', 'config', 'languages', 'submit', 'status', 'fetch', 'write'].forEach((name) => {
    const fn = steps[name];
    steps[name] = (arg) => {
      calls.push(label[name] ? label[name](arg) : name);
      return fn(arg);
    };
  });
  const runner = createRunner({
    steps,
    wait: async (ms) => { clock.t += ms; },
    onChange: (s) => states.push(s),
  });
  return {
    runner, calls, states, clock,
  };
}

const ready = [item('a', 'de', 'ready'), item('a', 'fr', 'ready')];
const stageStatus = (runner, id) => runner.state.stages.find((s) => s.id === id).status;

test('happy path runs every stage in order and lists the written pages', async () => {
  const { runner, calls } = harness({ statuses: [ready] });
  await runner.run();
  assert.deepEqual(calls, [
    'setup', 'load', 'config', 'languages', 'submit', 'status', 'fetch de', 'fetch fr', 'write de a', 'write fr a',
  ]);
  assert.equal(runner.state.phase, 'done');
  assert.deepEqual(runner.state.stages.map((s) => s.status), Array(8).fill('ok'));
  assert.equal(runner.state.stages.find((s) => s.id === 'write').summary, '2 pages written, 0 unchanged');
});

test('status polls until ready and fetches each language as soon as it is ready', async () => {
  const { runner, calls, clock } = harness({
    statuses: [
      [item('a', 'de', 'ready'), item('a', 'fr', 'in-progress')],
      ready,
    ],
  });
  await runner.run();
  assert.deepEqual(calls.slice(5), ['status', 'fetch de', 'status', 'fetch fr', 'write de a', 'write fr a']);
  assert.equal(clock.t, 30000);
  assert.equal(runner.state.phase, 'done');
});

test('stops at the first failing stage and keeps later stages pending', async () => {
  const { runner, calls } = harness({
    statuses: [ready],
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
    statuses: [ready],
    overrides: { setup: async () => { throw new Error('boom'); } },
  });
  await runner.run();
  assert.equal(runner.state.failedAt, 'setup');
  assert.equal(runner.state.error.code, 'app-error');
});

test('item-level failures are collected while the other items finish', async () => {
  const { runner, calls } = harness({
    statuses: [[item('a', 'de', 'ready'), item('a', 'fr', 'failed')]],
    overrides: {
      write: async ({ lang }) => ({ error: { code: 'da-error', message: `cannot write ${lang}` } }),
    },
  });
  await runner.run();
  assert.deepEqual(calls.slice(-2), ['fetch de', 'write de a']);
  const { state } = runner;
  assert.equal(state.phase, 'failed');
  assert.equal(state.failedAt, 'status');
  assert.deepEqual(state.problems.map((p) => `${p.step}:${p.lang}`), ['status:fr', 'write:de']);
  assert.equal(stageStatus(runner, 'fetch'), 'ok');
  assert.equal(stageStatus(runner, 'write'), 'failed');
});

test('fetch items with an error are reported and not written', async () => {
  const { runner, calls } = harness({
    statuses: [ready],
    overrides: {
      fetch: async ({ lang }) => ({
        items: lang === 'de' ? [{ id: 'a', lang, error: { code: 'unsupported-message', message: 'download' } }] : [{ id: 'a', lang }],
      }),
    },
  });
  await runner.run();
  assert.equal(calls.includes('write de a'), false);
  assert.equal(calls.includes('write fr a'), true);
  assert.equal(runner.state.failedAt, 'fetch');
  assert.equal(runner.state.problems[0].lang, 'de');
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
        return { items: [item('a', 'de', 'in-progress')], targets: ['de'] };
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

test('a late-ready language is fetched in a later poll and the run finishes', async () => {
  const { runner, calls, clock } = harness({
    statuses: [
      ...Array(20).fill([item('a', 'de', 'ready'), item('a', 'fr', 'in-progress')]),
      ready,
    ],
  });
  await runner.run();
  assert.equal(runner.state.phase, 'done');
  assert.equal(clock.t, 20 * 30000);
  assert.equal(calls.filter((c) => c === 'fetch de').length, 1);
  assert.equal(calls.filter((c) => c === 'fetch fr').length, 1);
});

test('Continue on a fresh runner resumes at Status and skips setup, languages and submit', async () => {
  const { runner, calls } = harness({ statuses: [ready], overrides: { isLoaded: () => false } });
  await runner.continueJob();
  assert.deepEqual(calls.slice(0, 2), ['load', 'status']);
  assert.equal(['setup', 'config', 'submit', 'languages'].some((c) => calls.includes(c)), false);
  assert.deepEqual(runner.state.stages.map((s) => s.status), [
    'skipped', 'ok', 'skipped', 'skipped', 'skipped', 'ok', 'ok', 'ok',
  ]);
  assert.equal(runner.state.phase, 'done');
});

test('Continue stops at Load when the connector cannot load', async () => {
  const { runner, calls } = harness({
    statuses: [ready],
    overrides: {
      isLoaded: () => false,
      load: async () => ({ error: { code: 'no-folder', message: 'Choose your connector folder' } }),
    },
  });
  await runner.continueJob();
  assert.equal(runner.state.failedAt, 'load');
  assert.deepEqual(calls, ['load']);
});

test('Retry from here restarts at the failed stage and keeps earlier results', async () => {
  let attempt = 0;
  const { runner, calls } = harness({
    statuses: [ready],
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
    statuses: [ready],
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

test('Retry reloads the connector first when the folder changed since', async () => {
  let loaded = true;
  let attempt = 0;
  const { runner, calls } = harness({
    statuses: [ready],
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
    statuses: [ready],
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
  const states = [];
  let wakeWait;
  const runner = createRunner({
    steps: {
      isLoaded: () => true,
      setup: async () => ({}),
      load: async () => ({}),
      config: async () => ({}),
      languages: async () => ({}),
      submit: async () => ({}),
      status: async () => ({ items: [item('a', 'de', 'queued')], targets: ['de'] }),
    },
    wait: () => new Promise((resolve) => { wakeWait = resolve; }),
    onChange: (s) => states.push(s.phase),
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
    statuses: [ready],
    overrides: { submit: async () => ({ stale: true }) },
  });
  await runner.run();
  assert.equal(runner.state.phase, 'stopped');
  assert.equal(calls.includes('status'), false);
});

test('a new run after Stop starts fresh', async () => {
  const { runner } = harness({ statuses: [ready] });
  runner.stop();
  await runner.run();
  assert.equal(runner.state.phase, 'done');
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

test('language status, ready languages and the status line', () => {
  const items = [item('a', 'de', 'ready'), item('b', 'de', 'ready'), item('a', 'fr', 'in-progress')];
  assert.equal(languageStatus(items, 'de'), 'ready');
  assert.equal(languageStatus(items, 'fr'), 'in progress');
  assert.equal(languageStatus([...items, item('c', 'de', 'failed')], 'de'), 'failed');
  assert.equal(languageStatus(items, 'es'), 'in progress');
  assert.deepEqual(readyLangs(items, ['de', 'fr']), ['de']);
  assert.equal(statusSummary({ items, targets: ['de', 'fr'], progress: 0.4 }), 'de ready, fr in progress (40%)');
  assert.equal(statusSummary({ items, targets: ['fr'] }), 'fr in progress');
});

test('statusProblems lists failed, cancelled and errored items', () => {
  const problems = statusProblems([
    item('a', 'de', 'ready'),
    item('b', 'de', 'failed'),
    item('c', 'de', 'cancelled'),
    item('d', 'de', 'in-progress', { error: { code: 'vendor-error', message: 'x' } }),
  ]);
  assert.deepEqual(problems.map((p) => p.id), ['b', 'c', 'd']);
  assert.equal(problems[0].error.code, 'item-failed');
  assert.equal(problems[2].error.code, 'vendor-error');
});

test('fetch, write and key summaries', () => {
  assert.equal(fetchSummary({ counts: { de: 2 }, targets: ['de', 'fr'] }), 'de 2 items, fr waiting');
  assert.equal(writeSummary({ written: 1, unchanged: 3 }), '1 page written, 3 unchanged');
  assert.equal(shortKey('1a2b3c4d-5e6f'), '1a2b3c4d…');
});

test('checkLanguages accepts any pair and ignores case', () => {
  assert.equal(checkLanguages({ pairs: 'any', sourceLang: 'en', targets: ['de'] }).error, undefined);
  const pairs = [{ source: 'EN', targets: ['DE'] }];
  assert.equal(checkLanguages({ pairs, sourceLang: 'en', targets: ['de'] }).error, undefined);
});

const saved = { id: 'a', lang: 'de' };

test('a language fetched and written earlier is not fetched or written again', async () => {
  const { runner, calls } = harness({
    statuses: [ready],
    overrides: {
      savedLang: (lang) => (lang === 'de' ? { count: 1, pages: [{ ...saved, path: '/x/de/a.html' }] } : null),
    },
  });
  await runner.run();
  assert.deepEqual(calls, ['setup', 'load', 'config', 'languages', 'submit', 'status', 'fetch fr', 'write fr a']);
  assert.equal(runner.state.phase, 'done');
  assert.match(runner.state.stages.find((s) => s.id === 'fetch').summary, /de 1 item/);
});

test('items already written are skipped and counted', async () => {
  const { runner, calls } = harness({
    statuses: [ready],
    overrides: {
      savedWrite: ({ lang }) => (lang === 'de' ? { path: '/x/de/a.html' } : null),
    },
  });
  await runner.run();
  assert.deepEqual(calls.filter((c) => c.startsWith('write')), ['write fr a']);
  assert.match(runner.state.stages.find((s) => s.id === 'write').summary, /1 already written/);
});

test('when every language was written earlier the write stage is skipped with its pages', async () => {
  const { runner, calls } = harness({
    statuses: [ready],
    overrides: { savedLang: (lang) => ({ count: 1, pages: [{ id: 'a', lang, path: `/x/${lang}/a.html` }] }) },
  });
  await runner.run();
  assert.equal(calls.some((c) => c.startsWith('fetch') || c.startsWith('write')), false);
  assert.equal(stageStatus(runner, 'write'), 'skipped');
  assert.equal(runner.state.phase, 'done');
});

test('a step result with links shows them on the stage', async () => {
  const links = [{ text: 'page.html', url: 'https://da.live/edit#/o/s/x' }];
  const { runner } = harness({
    statuses: [ready],
    overrides: { submit: async () => ({ summary: '1 file', links }) },
  });
  await runner.run();
  assert.deepEqual(runner.state.stages.find((s) => s.id === 'submit').links, links);
  assert.deepEqual(runner.state.stages.find((s) => s.id === 'status').links, []);
});
