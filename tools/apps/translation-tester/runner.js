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
import { STEPS } from './flow.js';
import { isSettled } from './util.js';
import {
  readyLangs, statusSummary, statusProblems, fetchSummary, writeSummary,
} from './run-summary.js';

export const PAUSED_NOTE = 'Paused: the vendor is still translating';
const ORDER = STEPS.map((s) => s.id);
const index = (id) => ORDER.indexOf(id);
const RETRY_AT = { fetch: 'status' };

const newStage = ({ id, title }) => ({
  id, label: title, status: 'pending', summary: '', details: [], problems: [], error: null,
});
const newMemory = () => ({
  counts: {}, items: [], problems: [], langs: new Set(), donePages: [],
});

export default function createRunner({
  steps, wait, now, onChange = () => {}, pollMs = 10000, getLimitMs = () => 600000,
}) {
  let runId = 0;
  let wake = null;
  let memory = newMemory();
  let snap = {
    phase: 'idle', failedAt: null, error: null, problems: [], pages: [], note: '', stages: STEPS.map(newStage),
  };

  const emit = () => onChange(JSON.parse(JSON.stringify(snap)));
  const stageOf = (id) => snap.stages.find((s) => s.id === id);
  const patch = (id, fields) => {
    Object.assign(stageOf(id), fields);
    emit();
  };
  const sleep = (ms) => new Promise((resolve) => {
    wake = resolve;
    wait(ms).then(resolve);
  });
  const call = async (fn, arg) => {
    try {
      return await fn(arg);
    } catch (e) {
      return { error: { code: 'app-error', message: e.message } };
    }
  };
  const fail = (id, error, extra = {}) => patch(id, {
    status: 'failed', error, summary: error.message, ...extra,
  });
  const conclude = () => {
    const failed = snap.stages.find((s) => s.status === 'failed');
    snap.problems = snap.stages.flatMap((s) => s.problems);
    if (failed) {
      snap.phase = 'failed';
      snap.failedAt = failed.id;
      snap.error = failed.error ?? failed.problems[0]?.error ?? null;
    } else {
      snap.phase = 'done';
    }
    emit();
  };

  function stop() {
    runId += 1;
    if (snap.phase !== 'running') return;
    snap.stages.filter((s) => s.status === 'running').forEach((s) => { s.status = 'stopped'; });
    snap.phase = 'stopped';
    emit();
    if (wake) wake();
  }

  async function simple(id, ctx, alive) {
    patch(id, { status: 'running' });
    const res = await call(steps[id], ctx);
    if (!alive() || res.stale) return 'abandon';
    if (res.error) {
      fail(id, res.error);
      return 'fatal';
    }
    patch(id, { status: 'ok', summary: res.summary ?? '', details: res.details ?? [] });
    return 'ok';
  }

  function restoreLang(lang, done, targets) {
    memory.counts[lang] = done.count;
    memory.donePages.push(...done.pages);
    patch('fetch', { status: 'running', summary: fetchSummary({ counts: memory.counts, targets }) });
  }

  async function fetchLang(lang, targets, ctx, alive) {
    patch('fetch', { status: 'running', summary: fetchSummary({ counts: memory.counts, targets }) });
    const res = await call(steps.fetch, { ...ctx, lang });
    if (!alive() || res.stale) return 'abandon';
    if (res.error) {
      memory.problems.push({
        step: 'fetch', id: 'all items', lang, error: res.error,
      });
    } else {
      memory.counts[lang] = res.items.length;
      const mem = memory;
      res.items.forEach((it) => {
        if (it.error) {
          mem.problems.push({
            step: 'fetch', id: it.id, lang, error: it.error,
          });
        } else {
          mem.items.push({ id: it.id, lang });
        }
      });
    }
    patch('fetch', { summary: fetchSummary({ counts: memory.counts, targets }), problems: [...memory.problems] });
    return 'ok';
  }

  async function fetchReady({ items, targets }, ctx, alive) {
    const langs = readyLangs(items, targets).filter((lang) => !memory.langs.has(lang));
    for (let i = 0; i < langs.length; i += 1) {
      const lang = langs[i];
      if (!alive()) return 'abandon';
      memory.langs.add(lang);
      const done = steps.savedLang?.(lang);
      if (done) {
        restoreLang(lang, done, targets);
      // eslint-disable-next-line no-await-in-loop
      } else if (await fetchLang(lang, targets, ctx, alive) === 'abandon') {
        return 'abandon';
      }
    }
    return 'ok';
  }

  function finishFetch(targets) {
    if (!memory.langs.size) {
      patch('fetch', { status: 'skipped', summary: 'nothing to fetch' });
      return;
    }
    patch('fetch', {
      status: memory.problems.length ? 'failed' : 'ok',
      summary: fetchSummary({ counts: memory.counts, targets }),
      problems: [...memory.problems],
    });
  }

  async function status(ctx, alive) {
    const startedAt = now();
    const limit = getLimitMs();
    patch('status', { status: 'running' });
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const res = await call(steps.status, ctx);
      if (!alive() || res.stale) return 'abandon';
      if (res.error) {
        fail('status', res.error);
        return 'fatal';
      }
      const { items, targets, progress } = res;
      patch('status', { summary: statusSummary({ items, targets, progress }) });
      // eslint-disable-next-line no-await-in-loop
      if (await fetchReady(res, ctx, alive) === 'abandon') return 'abandon';
      if (isSettled(items)) {
        const problems = statusProblems(items);
        patch('status', { status: problems.length ? 'failed' : 'ok', problems });
        finishFetch(targets);
        return 'ok';
      }
      if (now() - startedAt >= limit) {
        snap.stages.filter((s) => s.status === 'running').forEach((s) => { s.status = 'paused'; });
        snap.phase = 'paused';
        snap.note = PAUSED_NOTE;
        emit();
        return 'paused';
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(pollMs);
      if (!alive()) return 'abandon';
    }
  }

  async function write(ctx, alive) {
    if (!memory.items.length) {
      snap.pages.push(...memory.donePages);
      const already = memory.donePages.length;
      patch('write', { status: 'skipped', summary: already ? `${already} page${already === 1 ? '' : 's'} already written` : 'nothing to write' });
      return 'ok';
    }
    snap.pages.push(...memory.donePages);
    const counts = { written: 0, unchanged: 0, already: 0 };
    const problems = [];
    patch('write', { status: 'running' });
    for (let i = 0; i < memory.items.length; i += 1) {
      const item = memory.items[i];
      if (!alive()) return 'abandon';
      const prior = steps.savedWrite?.(item);
      if (prior) {
        counts.already += 1;
        snap.pages.push({ ...item, path: prior.path });
      } else {
        // eslint-disable-next-line no-await-in-loop
        const res = await call(steps.write, { ...ctx, ...item });
        if (!alive() || res.stale) return 'abandon';
        if (res.error) {
          problems.push({
            step: 'write', id: item.id, lang: item.lang, error: res.error,
          });
        } else {
          counts[res.written === false ? 'unchanged' : 'written'] += 1;
          snap.pages.push({ ...item, path: res.path });
        }
      }
      patch('write', { summary: writeSummary(counts), problems: [...problems] });
    }
    patch('write', { status: problems.length ? 'failed' : 'ok' });
    return 'ok';
  }

  async function pipeline(from, id) {
    const alive = () => id === runId;
    const ctx = { isActive: alive };
    const start = index(from);
    const reload = start > index('load') && !steps.isLoaded();
    const stages = ORDER.filter((stage, i) => i >= start || (reload && stage === 'load'));
    for (let i = 0; i < stages.length; i += 1) {
      const stage = stages[i];
      if (!alive()) return;
      let outcome = 'ok';
      if (stage === 'status') {
        // eslint-disable-next-line no-await-in-loop
        outcome = await status(ctx, alive);
      } else if (stage === 'write') {
        // eslint-disable-next-line no-await-in-loop
        outcome = await write(ctx, alive);
      } else if (stage !== 'fetch') {
        // eslint-disable-next-line no-await-in-loop
        outcome = await simple(stage, ctx, alive);
      }
      if (outcome === 'abandon') {
        if (alive()) stop();
        return;
      }
      if (outcome === 'paused') return;
      if (outcome === 'fatal') break;
    }
    if (alive()) conclude();
  }

  function begin(from, resume = false) {
    if (snap.phase === 'running') return Promise.resolve();
    runId += 1;
    const start = index(from);
    const reload = start > index('load') && !steps.isLoaded();
    if (!resume && start <= index('status')) memory = newMemory();
    snap = {
      phase: 'running',
      failedAt: null,
      error: null,
      problems: [],
      pages: [],
      note: '',
      stages: snap.stages.map((stage, i) => {
        if (i >= start || (reload && stage.id === 'load')) return newStage(STEPS[i]);
        return stage.status === 'ok' ? stage : { ...newStage(STEPS[i]), status: 'skipped' };
      }),
    };
    emit();
    return pipeline(from, runId);
  }

  return {
    run: () => begin('setup'),
    continueJob: () => (snap.phase === 'paused' ? begin('status', true) : begin('status')),
    retry: () => begin(RETRY_AT[snap.failedAt] ?? snap.failedAt ?? 'setup'),
    stop,
    get state() {
      return JSON.parse(JSON.stringify(snap));
    },
  };
}
