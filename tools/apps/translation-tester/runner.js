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
import {
  JOB_DONE, statusSummary, itemProblems, fetchCounts, fetchSummary, writeCounts, writeSummary,
} from './run-summary.js';

const ORDER = STEPS.map((s) => s.id);
const index = (id) => ORDER.indexOf(id);
const RETRY_AT = {
  fetch: 'status', write: 'status', languages: 'config', submit: 'config',
};

const newStage = ({ id, title }) => ({
  id, label: title, status: 'pending', summary: '', details: [], links: [], problems: [], error: null,
});

export default function createRunner({
  steps, wait, onChange = () => {}, pollMs = 30000,
}) {
  let runId = 0;
  let wake = null;
  let snap = {
    phase: 'idle', failedAt: null, error: null, problems: [], stages: STEPS.map(newStage),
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
    patch(id, {
      status: 'ok', summary: res.summary ?? '', details: res.details ?? [], links: res.links ?? [],
    });
    return 'ok';
  }

  function showJob({ status: job, targets }, done) {
    const { items, progress } = job;
    const problems = itemProblems(items);
    const counts = fetchCounts(items);
    const written = writeCounts(items);
    const fetched = Object.keys(counts).length > 0 || problems.fetch.length > 0;
    const wrote = written.written + written.unchanged + problems.write.length > 0;
    const settle = (list, any, idle) => {
      if (done) {
        if (!any) return { status: 'skipped', summary: idle };
        return { status: list.length ? 'failed' : 'ok' };
      }
      return any ? { status: 'running' } : {};
    };
    patch('status', { summary: statusSummary({ items, targets, progress }) });
    patch('fetch', {
      summary: fetchSummary({ counts, targets }),
      problems: problems.fetch,
      ...settle(problems.fetch, fetched, 'nothing to fetch'),
    });
    patch('write', {
      summary: writeSummary(written),
      problems: problems.write,
      ...settle(problems.write, wrote, 'nothing to write'),
    });
    return problems.status;
  }

  async function status(ctx, alive) {
    patch('status', { status: 'running' });
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const res = await call(steps.status, ctx);
      if (!alive() || res.stale) return 'abandon';
      const done = Boolean(res.status)
        && (Boolean(res.error) || JOB_DONE.includes(res.status.state));
      const problems = res.status ? showJob(res, done) : [];
      if (res.error) {
        fail('status', res.error);
        return 'fatal';
      }
      if (done) {
        patch('status', { status: problems.length ? 'failed' : 'ok', problems });
        return 'ok';
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(pollMs);
      if (!alive()) return 'abandon';
    }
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
      } else if (!['fetch', 'write'].includes(stage)) {
        // eslint-disable-next-line no-await-in-loop
        outcome = await simple(stage, ctx, alive);
      }
      if (outcome === 'abandon') {
        if (alive()) stop();
        return;
      }
      if (outcome === 'fatal') break;
    }
    if (alive()) conclude();
  }

  function begin(from) {
    if (snap.phase === 'running') return Promise.resolve();
    runId += 1;
    const start = index(from);
    const reload = start > index('load') && !steps.isLoaded();
    snap = {
      phase: 'running',
      failedAt: null,
      error: null,
      problems: [],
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
    continueJob: () => begin('status'),
    retry: () => begin(RETRY_AT[snap.failedAt] ?? snap.failedAt ?? 'setup'),
    stop,
    get state() {
      return JSON.parse(JSON.stringify(snap));
    },
  };
}
