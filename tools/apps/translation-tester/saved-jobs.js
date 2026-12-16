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
const defaultFormat = (ts) => new Date(ts).toLocaleString();

export function progressText(entry) {
  const langs = entry.progress?.langs ?? {};
  return (entry.targets ?? []).map((lang) => {
    const s = langs[lang] ?? {};
    let status = s.status ?? 'unknown';
    if (s.written) status = 'written';
    else if (s.fetched) status = 'fetched';
    return `${lang} ${status}`;
  }).join(' · ');
}

export function connectorSavedNote({ jobs, formatTime = defaultFormat }) {
  if (!jobs.length) return '';
  const list = jobs.map((j) => `${j.connectorId} (${formatTime(j.startedAt)})`).join(' · ');
  return `Saved jobs: ${list}. Load that connector from the gateway to continue.`;
}

export function runSavedNote({ id, entry, formatTime = defaultFormat }) {
  if (!entry) return '';
  return `Saved job for ${id} from ${formatTime(entry.startedAt)} · ${progressText(entry)}`;
}

export function showSavedJob({ entry, phase }) {
  return Boolean(entry) && phase !== 'running';
}

export function resumeStatusError({ error, entry, sameSession }) {
  if (!entry?.stub || sameSession) return error;
  return {
    code: 'stub-job-lost',
    message: `${error.message ?? error.code}. The stub vendor keeps jobs in memory, so this job cannot be resumed after a reload.`,
  };
}
