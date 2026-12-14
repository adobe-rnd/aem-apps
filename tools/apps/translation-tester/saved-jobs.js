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
const FILES_NOTE = 'Files are not kept across a reload, so choose the connector folder again.';
const HEADERS_NOTE = 'Egress headers are kept for this tab only: re-enter them if the connector needs them.';
const STUB_NOTE = 'The stub vendor keeps jobs in memory, so a stub job cannot be resumed after a reload.';

export function progressText(entry) {
  const langs = entry.progress?.langs ?? {};
  return (entry.targets ?? []).map((lang) => {
    const s = langs[lang] ?? {};
    const parts = [s.status ?? 'unknown'];
    if (s.fetched) parts.push('fetched');
    if (s.written) parts.push('written');
    return `${lang} ${parts.join(', ')}`;
  }).join('; ');
}

export function continueState({ jobs, connectorId, phase }) {
  if (phase === 'paused') return { visible: true, enabled: true };
  return {
    visible: jobs.length > 0,
    enabled: Boolean(connectorId) && jobs.some((j) => j.connectorId === connectorId),
  };
}

export function describeSavedJobs({ jobs, connectorId, formatTime = defaultFormat }) {
  const rows = jobs.map((j) => ({
    id: j.connectorId,
    started: formatTime(j.startedAt),
    progress: progressText(j),
    stub: Boolean(j.stub),
  }));
  const messages = [];
  const waiting = rows.filter((r) => r.id !== connectorId);
  const ready = rows.find((r) => r.id === connectorId);
  if (ready) messages.push(`The saved job for ${ready.id} (started ${ready.started}) will resume: press Continue.`);
  waiting.forEach((r) => {
    if (!connectorId) {
      messages.push(`A saved job for ${r.id} (started ${r.started}) is waiting. Choose the connector folder, then press Continue. ${FILES_NOTE}`);
    } else {
      messages.push(`The saved job for ${r.id} (started ${r.started}) belongs to connector ${r.id}, not ${connectorId}. Choose the ${r.id} connector folder to continue it.`);
    }
  });
  if (waiting.some((r) => !r.stub) && !connectorId) messages.push(HEADERS_NOTE);
  if (rows.some((r) => r.stub)) messages.push(STUB_NOTE);
  return { rows, messages };
}

export function resumeStatusError({ error, entry, sameSession }) {
  if (!entry?.stub || sameSession) return error;
  return {
    code: 'stub-job-lost',
    message: `${error.message ?? error.code}. The stub vendor keeps jobs in memory, so this job cannot be resumed after a reload.`,
  };
}
