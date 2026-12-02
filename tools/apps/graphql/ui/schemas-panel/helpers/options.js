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
import { compareText, matchKeywords } from '../../utils/list.js';

// Site schemas plus selected ids that no longer exist, so they can be removed. `saved`, the
// saved endpoint's ids, marks each option `saved`, so the list can show unsaved changes.
export function getSchemaOptions({ draft, schemas = [], saved }) {
  const selected = new Set(draft.schemas);
  const savedIds = saved && new Set(saved);
  const known = new Set(schemas.map(({ id }) => id));
  const withSaved = (option) => (savedIds ? { ...option, saved: savedIds.has(option.id) } : option);
  const rows = schemas.map((entry) => withSaved({
    id: entry.id,
    title: entry.schema?.title,
    selected: selected.has(entry.id),
    usable: !!entry.valid,
    issues: entry.issues ?? [],
  }));
  const missing = [...selected].filter((id) => !known.has(id)).map((id) => withSaved({
    id,
    selected: true,
    usable: false,
    missing: true,
    issues: [],
  }));
  return [...rows, ...missing];
}

// The endpoint's schemas as saving will write them.
export const getIncludedOptions = (options = []) => options.filter((option) => option.selected);

// What the list shows: all schemas or the endpoint's.
export const SCHEMA_FILTERS = {
  all: () => true,
  included: (option) => option.selected,
};

// 'add' or 'remove' when saving changes whether the endpoint has the schema.
export function getSchemaChange({ selected, saved }) {
  if (saved === undefined || selected === saved) return undefined;
  return selected ? 'add' : 'remove';
}

// A schema can be included unless it can't be used; one that's included can always be removed.
export const canToggle = (option) => option.selected || option.usable;

// Only a schema that cannot be used has a status.
export function getSchemaStatus({ usable, missing }) {
  if (usable) return undefined;
  return missing ? 'missing' : 'invalid';
}

// Keeps rows where any whitespace-separated keyword is in the id, title or status label.
// `statusLabel(option)` lets the view make its status wording searchable too.
export function filterSchemaOptions({ options = [], query = '', statusLabel }) {
  return matchKeywords({
    values: options,
    query,
    fields: (option) => [option.id, option.title, statusLabel?.(option)],
  });
}

// Ascending, by status: schemas that can't be used, then unsaved changes, then the rest.
const STATUS_RANK = { missing: 0, invalid: 1 };
const CHANGE_RANK = { add: 0, remove: 1 };
const statusRank = (option) => (STATUS_RANK[getSchemaStatus(option)] ?? 2) * 3
  + (CHANGE_RANK[getSchemaChange(option)] ?? 2);

const COMPARE = {
  id: (a, b) => compareText(a.id, b.id),
  title: (a, b) => compareText(a.title || a.id, b.title || b.id),
  status: (a, b) => statusRank(a) - statusRank(b),
};

// Ties sort by title, then id, ascending.
export function sortSchemaOptions({ options = [], key = 'title', direction = 'ascending' }) {
  const sign = direction === 'descending' ? -1 : 1;
  return [...options].sort((a, b) => sign * COMPARE[key](a, b)
    || COMPARE.title(a, b) || COMPARE.id(a, b));
}
