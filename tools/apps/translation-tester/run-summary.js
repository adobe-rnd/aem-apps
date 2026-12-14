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

export function canContinue({ job, connector, phase }) {
  if (phase === 'paused') return true;
  return Boolean(job?.submissionKey) && (!connector || connector.id === job.connector?.id);
}

export function limitMs(text, fallbackMinutes = 10) {
  const minutes = Number(text);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : fallbackMinutes) * 60000;
}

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

export function languageStatus(items, lang) {
  const own = itemsFor(items, lang);
  if (!own.length) return 'in progress';
  if (own.some((i) => i.status === 'failed')) return 'failed';
  if (own.some((i) => i.status === 'cancelled')) return 'cancelled';
  return own.every((i) => i.status === 'ready') ? 'ready' : 'in progress';
}

export function readyLangs(items, targets) {
  return targets.filter((lang) => languageStatus(items, lang) === 'ready');
}

export function statusSummary({ items, targets, progress }) {
  return targets.map((lang) => {
    const state = languageStatus(items, lang);
    return `${lang} ${state}${state === 'in progress' ? percent(progress) : ''}`;
  }).join(', ');
}

export function statusProblems(items) {
  return items.filter((i) => i.error || ['failed', 'cancelled'].includes(i.status)).map((i) => ({
    step: 'status',
    id: i.id,
    lang: i.lang,
    error: i.error ?? { code: 'item-failed', message: `the vendor reports this item as ${i.status}` },
  }));
}

export function fetchSummary({ counts, targets }) {
  return targets.map((lang) => (lang in counts ? `${lang} ${plural(counts[lang], 'item')}` : `${lang} waiting`)).join(', ');
}

export function writeSummary({ written, unchanged }) {
  return `${plural(written, 'page')} written, ${unchanged} unchanged`;
}

export function shortKey(key = '') {
  return `${String(key).slice(0, 8)}…`;
}
