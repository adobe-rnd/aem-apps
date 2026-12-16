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
import { fail } from '../result.js';
import { clean } from '../shared.js';
import { checkIntent } from './plan.js';

export const VERSION = 1;
export const TERMINAL = ['applied', 'unchanged', 'plan-changed', 'failed', 'cancelled'];
const ITEM_STATES = ['planned', 'submitted', 'translating', 'ready', ...TERMINAL];
const JOB_STATES = ['planned', 'running', 'done', 'done-with-issues', 'cancelled'];

export const isTerminal = (item) => TERMINAL.includes(item.state);

const OPS = ['create', 'merge', 'replace'];
const isText = (v) => typeof v === 'string' && v.length > 0;
const isTexts = (v) => Array.isArray(v) && v.every(isText);

const isPlanItem = (p) => isText(p?.key) && isText(p.lang) && OPS.includes(p.op)
  && isText(p.source?.path) && ['html', 'json'].includes(p.source.fileType)
  && isText(p.source.hash) && isText(p.target?.path) && typeof p.target.exists === 'boolean';

const isSubmission = (s) => isText(s?.key) && isTexts(s.sources) && isTexts(s.targets);

/** A new, unstarted job record for a plan. */
export function newRecord({
  id, org, intent, plan, now,
}) {
  return {
    version: VERSION,
    id,
    org,
    createdAt: new Date(now).toISOString(),
    intent,
    plan,
    state: 'planned',
    items: plan.items.map((item) => ({ key: item.key, state: 'planned' })),
    submissions: [],
  };
}

/** The job state that follows from the item states. */
export function jobState(record) {
  const states = record.items.map((item) => item.state);
  if (states.includes('planned') && states.every((s) => s === 'planned' || s === 'cancelled')) return 'planned';
  if (!states.every((s) => TERMINAL.includes(s))) return 'running';
  if (states.some((s) => s === 'failed' || s === 'plan-changed')) return 'done-with-issues';
  if (states.every((s) => s === 'cancelled')) return 'cancelled';
  return 'done';
}

const SENT = ['submitted', 'translating', 'ready'];

function checkLinks(saved, bad) {
  const { items: wanted } = saved.intent;
  const planned = saved.plan.items;
  const sameAsIntent = (p, i) => p.key === wanted[i]?.target && p.target.path === wanted[i].target
    && p.source.path === wanted[i].source && p.lang === wanted[i].lang;
  if (planned.length !== wanted.length || !planned.every(sameAsIntent)) {
    return bad('has a plan that does not match its intent');
  }
  if (saved.state !== jobState(saved)) return bad(`has state ${saved.state}, but its items say ${jobState(saved)}`);
  const pairs = new Set(planned.map((p) => `${p.source.path}|${p.lang}`));
  const owners = new Map();
  const stray = saved.submissions.find((s) => s.sources.some((path) => {
    if (owners.has(path)) return true;
    owners.set(path, s);
    return !s.targets.every((lang) => pairs.has(`${path}|${lang}`));
  }));
  if (stray) return bad(`has submission ${stray.key} that does not match its plan`);
  const lost = planned.find((p, i) => SENT.includes(saved.items[i].state)
    && !owners.get(p.source.path)?.targets.includes(p.lang));
  if (lost) return bad(`has item ${lost.key} that is ${saved.items[planned.indexOf(lost)].state} without a submission`);
  return null;
}

/**
 * Checks a saved record before it is used again. It is caller-held state, so this guards
 * against mistakes, not tampering.
 * @returns {null|{ error: object }}
 */
export function checkRecord(saved, org) {
  const bad = (why) => fail('invalid-job', `the saved job ${why}`);
  if (!saved || typeof saved !== 'object') return bad('is not an object');
  if (saved.version !== VERSION) return bad(`has version ${saved.version}, expected ${VERSION}`);
  if (typeof saved.id !== 'string' || !saved.id) return bad('has no id');
  if (saved.org !== org) return bad(`belongs to org ${saved.org}, not ${org}`);
  const intent = checkIntent(saved.intent);
  if (intent) return bad(`has an invalid intent: ${intent.error.message}`);
  if (!JOB_STATES.includes(saved.state)) return bad(`has state ${saved.state}`);
  const planned = saved.plan?.items;
  const matches = (p, i) => isPlanItem(p) && p.key === saved.items[i]?.key
    && ITEM_STATES.includes(saved.items[i].state);
  if (!Array.isArray(planned) || !Array.isArray(saved.items)
    || planned.length !== saved.items.length || !planned.every(matches)) {
    return bad('has items that do not match its plan');
  }
  if (!Array.isArray(saved.submissions) || !saved.submissions.every(isSubmission)) {
    return bad('has invalid submissions');
  }
  if (saved.connector !== undefined
    && !(isText(saved.connector?.id) && isText(saved.connector.version))) {
    return bad('has an invalid connector');
  }
  if (saved.submissions.length && saved.connector?.id !== saved.intent.config.connector) {
    return bad('has submissions but not the connector they were sent with');
  }
  return checkLinks(saved, bad);
}

/** The status view of a record: one row per plan item. */
export function statusOf(record) {
  return clean({
    state: record.state,
    progress: record.progress,
    items: record.plan.items.map((planned, i) => {
      const item = record.items[i];
      return clean({
        key: planned.key,
        lang: planned.lang,
        source: planned.source.path,
        target: planned.target.path,
        op: planned.op,
        state: item.state,
        vendorStatus: item.vendorStatus,
        error: item.error,
        report: item.report,
      });
    }),
  });
}
