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
export const JOBS_KEY = 'translation-tester:jobs:v2';
export const LEGACY_JOB_KEYS = ['translation-tester:job', 'translation-tester:jobs:v1'];

const newProgress = () => ({ langs: {}, writes: {} });
const writeKey = (lang, id) => `${lang}:${id}`;
const plain = (error) => ({ code: error?.code, message: error?.message });

export function isLangDone(entry, lang) {
  const state = entry?.progress?.langs?.[lang];
  return Boolean(state?.fetched && state?.written);
}

export function savedWrite(entry, lang, id) {
  const record = entry?.progress?.writes?.[writeKey(lang, id)];
  return record && !record.error ? record : null;
}

export function savedLang(entry, lang) {
  if (!isLangDone(entry, lang)) return null;
  const pages = entry.job.items
    .map((item) => ({ id: item.id, lang, record: savedWrite(entry, lang, item.id) }))
    .filter((p) => p.record)
    .map((p) => ({ id: p.id, lang, path: p.record.path }));
  return { count: pages.length, pages };
}

export default function createJobStore({ storage, now = () => Date.now() }) {
  const read = () => {
    try {
      const value = JSON.parse(storage.getItem(JOBS_KEY) ?? '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch {
      return {};
    }
  };
  const write = (jobs) => storage.setItem(JOBS_KEY, JSON.stringify(jobs));
  const change = (id, key, fn) => {
    const jobs = read();
    const entry = jobs[id];
    if (!entry || entry.job?.submissionKey !== key) return null;
    jobs[id] = fn(entry);
    write(jobs);
    return jobs[id];
  };
  LEGACY_JOB_KEYS.forEach((key) => storage.removeItem(key));

  return {
    list: () => Object.entries(read())
      .map(([connectorId, entry]) => ({ connectorId, ...entry }))
      .sort((a, b) => a.startedAt - b.startedAt),
    get: (id) => read()[id] ?? null,
    start(id, job, meta = {}) {
      const jobs = read();
      jobs[id] = {
        job,
        startedAt: now(),
        org: meta.org,
        site: meta.site,
        sourceLang: meta.sourceLang,
        targets: meta.targets ?? job.targets,
        stub: Boolean(meta.stub),
        progress: newProgress(),
      };
      write(jobs);
      return jobs[id];
    },
    update: (id, job) => change(id, job.submissionKey, (entry) => ({ ...entry, job })),
    setStatuses: (id, key, statuses) => change(id, key, (entry) => {
      const langs = { ...entry.progress.langs };
      Object.entries(statuses).forEach(([lang, status]) => {
        langs[lang] = { ...langs[lang], status };
      });
      return { ...entry, progress: { ...entry.progress, langs } };
    }),
    markFetched: (id, key, lang) => change(id, key, (entry) => {
      const prev = entry.progress.langs[lang];
      const langs = { ...entry.progress.langs, [lang]: { ...prev, fetched: true } };
      return { ...entry, progress: { ...entry.progress, langs } };
    }),
    recordWrite: (id, key, {
      lang, itemId, path, result,
    }) => change(id, key, (entry) => {
      const record = result.error
        ? { error: plain(result.error), path }
        : { written: result.written !== false, path };
      const writes = { ...entry.progress.writes, [writeKey(lang, itemId)]: record };
      const written = entry.job.items.every((item) => {
        const r = writes[writeKey(lang, item.id)];
        return r && !r.error;
      });
      return {
        ...entry,
        progress: {
          writes,
          langs: { ...entry.progress.langs, [lang]: { ...entry.progress.langs[lang], written } },
        },
      };
    }),
    remove(id) {
      const jobs = read();
      delete jobs[id];
      write(jobs);
    },
  };
}
