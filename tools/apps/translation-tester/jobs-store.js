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
export const JOBS_KEY = 'translation-tester:jobs:v3';
export const LEGACY_JOB_KEYS = [
  'translation-tester:job', 'translation-tester:jobs:v1', 'translation-tester:jobs:v2',
];

export const jobConnector = (record) => record?.intent?.config?.connector;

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
  LEGACY_JOB_KEYS.forEach((key) => storage.removeItem(key));

  return {
    list: () => Object.entries(read())
      .map(([connectorId, entry]) => ({ connectorId, ...entry }))
      .sort((a, b) => a.startedAt - b.startedAt),
    get: (id) => read()[id] ?? null,
    start(id, job, status, meta = {}) {
      const jobs = read();
      jobs[id] = {
        job,
        status,
        startedAt: now(),
        org: meta.org,
        site: meta.site,
        sourceLang: meta.sourceLang,
        targets: meta.targets ?? [],
        stub: Boolean(meta.stub),
      };
      write(jobs);
      return jobs[id];
    },
    update(id, job, status) {
      const jobs = read();
      const entry = jobs[id];
      if (!entry || entry.job?.id !== job?.id) return null;
      jobs[id] = { ...entry, job, status };
      write(jobs);
      return jobs[id];
    },
    remove(id) {
      const jobs = read();
      delete jobs[id];
      write(jobs);
    },
  };
}
