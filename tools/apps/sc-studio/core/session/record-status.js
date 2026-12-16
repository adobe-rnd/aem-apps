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
// The record's state line: what the author reads under the record's name.

export const SOURCE_ONLY = 'Saved to EW source only: governance is never published';
export const SAVED = 'Saved, not previewed yet';
export const CHECK_FAILED = "Couldn't check whether this record was changed elsewhere. Reload if it was, before you edit.";
export const SAVE_FAILED = "Couldn't save. Your changes are kept here; edit any field to try again.";

const when = (date) => new Date(date).toLocaleString([], {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
const time = (date) => (date ? new Date(date).getTime() : 0);
const fields = (n) => `${n} ${n === 1 ? 'field' : 'fields'}`;

/**
 * From AEM's status of the record (`preview`, `live`, each with `lastModified`) and when
 * Experience Workspace last saved it (`edited`).
 */
export function publishStatus({ preview, live, edited }) {
  const [previewed, published] = [preview, live].map((s) => time(s?.lastModified));
  if (!previewed || time(edited) > previewed) return SAVED;
  if (!published || previewed > published) return `Previewed ${when(preview.lastModified)}, not published`;
  return `Published ${when(live.lastModified)}`;
}

/** A record with validation errors; a governance record (`sourceOnly`) only needs filling in. */
export function errorStatus(errors, sourceOnly = false) {
  return sourceOnly
    ? `Fill in ${fields(errors)}.`
    : `Fix ${fields(errors)} before you preview or publish.`;
}

/** Preview or Publish blocked by errors. */
export function blockedStatus(errors, live) {
  return `Fix ${fields(errors)} before you ${live ? 'publish' : 'preview'}.`;
}
