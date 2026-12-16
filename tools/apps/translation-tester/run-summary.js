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
const percent = (progress) => (typeof progress === 'number' ? ` (${Math.round(progress * 100)}%)` : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const itemsFor = (items, lang) => items.filter((i) => !i.lang || i.lang === lang);
const targetsOf = (pair) => [].concat(pair.targets ?? pair.target ?? []);

export function checkLanguages({ pairs, sourceLang, targets }) {
  if (!targets.length) {
    return { error: { code: 'unsupported-language', message: 'No target languages are set' } };
  }
  if (pairs === 'any') {
    return { summary: `any language pair, ${targets.map((t) => `${sourceLang}→${t}`).join(', ')}` };
  }
  const lower = (v) => String(v).toLowerCase();
  const list = Array.isArray(pairs) ? pairs : [];
  const count = list.reduce((n, p) => n + targetsOf(p).length, 0);
  const supported = list.filter((p) => lower(p.source) === lower(sourceLang))
    .flatMap(targetsOf).map(lower);
  const missing = targets.filter((t) => !supported.includes(lower(t)));
  if (missing.length) {
    return {
      error: {
        code: 'unsupported-language',
        message: `The connector does not support ${missing.map((t) => `${sourceLang}→${t}`).join(', ')} (${plural(count, 'pair')} reported)`,
      },
    };
  }
  return { summary: `${plural(count, 'pair')}, ${targets.map((t) => `${sourceLang}→${t}`).join(', ')} supported` };
}

export const JOB_DONE = ['done', 'done-with-issues', 'cancelled'];
const WRITTEN = ['applied', 'unchanged'];
const FETCH_CODES = ['unsupported-message'];
const WRITE_CODES = ['merge-error', 'da-error', 'plan-changed'];
const fileOf = (path = '') => path.split('/').pop();

export function languageStatus(items, lang) {
  const own = itemsFor(items, lang);
  if (!own.length) return 'in progress';
  if (own.some((i) => ['failed', 'plan-changed'].includes(i.state))) return 'failed';
  if (own.some((i) => i.state === 'cancelled')) return 'cancelled';
  if (own.every((i) => WRITTEN.includes(i.state))) return 'written';
  return own.every((i) => i.state === 'ready' || WRITTEN.includes(i.state)) ? 'ready' : 'in progress';
}

export function statusSummary({ items, targets, progress }) {
  return targets.map((lang) => {
    const state = languageStatus(items, lang);
    return `${lang} ${state}${state === 'in progress' ? percent(progress) : ''}`;
  }).join(', ');
}

function stepOf(item) {
  if (item.state === 'plan-changed') return 'write';
  if (item.state === 'cancelled') return 'status';
  if (FETCH_CODES.includes(item.error?.code)) return 'fetch';
  return WRITE_CODES.includes(item.error?.code) ? 'write' : 'status';
}

function problemError(item) {
  if (item.error) return item.error;
  if (item.state === 'plan-changed') {
    return { code: 'plan-changed', message: `${item.target} changed since the plan, so it was not written` };
  }
  return { code: 'item-failed', message: `the vendor reports this item as ${item.state}` };
}

export function itemProblems(items = []) {
  const problems = { status: [], fetch: [], write: [] };
  items.filter((i) => ['failed', 'cancelled', 'plan-changed'].includes(i.state)).forEach((i) => {
    const step = stepOf(i);
    problems[step].push({
      step, id: fileOf(i.source), lang: i.lang, error: problemError(i),
    });
  });
  return problems;
}

const isFetched = (item) => WRITTEN.includes(item.state) || item.state === 'plan-changed'
  || (item.state === 'failed' && stepOf(item) !== 'status');

export function fetchCounts(items = []) {
  return items.filter(isFetched).reduce((counts, i) => ({
    ...counts, [i.lang]: (counts[i.lang] ?? 0) + 1,
  }), {});
}

export function writeCounts(items = []) {
  return {
    written: items.filter((i) => i.state === 'applied').length,
    unchanged: items.filter((i) => i.state === 'unchanged').length,
  };
}

export function fetchSummary({ counts, targets }) {
  return targets.map((lang) => (lang in counts ? `${lang} ${plural(counts[lang], 'item')}` : `${lang} waiting`)).join(', ');
}

export function writeSummary({ written, unchanged }) {
  return `${plural(written, 'page')} written, ${unchanged} unchanged`;
}

export function planLines(plan) {
  return (plan?.items ?? []).map((i) => `${i.op} ${i.target.path} (${i.lang})`);
}

export function shortKey(key = '') {
  return `${String(key).slice(0, 8)}…`;
}
