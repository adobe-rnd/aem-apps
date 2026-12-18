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
/*
 * A record on a Helix 6 site: its `<path>.json`, `{ metadata, data }` as is, with no HTML
 * between. Written as Experience Workspace's form writes it (da-live blocks/form/utils/
 * persistence.js `serializeJson`), so either can open what the other saved.
 */

/** A record's source file in the site: `json` on Helix 6 (the Source Bus), `html` elsewhere. */
export const recordExt = (sourceBus) => (sourceBus ? 'json' : 'html');

/**
 * A data value without its empty values, the way the SDK's HTML writer leaves them out: null,
 * blank strings, and arrays or objects whose every value is empty. `0` and `false` are values.
 * undefined when the whole value is empty.
 */
function pruneEmpty(value) {
  if (Array.isArray(value)) {
    const items = value.map(pruneEmpty).filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .map(([key, entry]) => [key, pruneEmpty(entry)])
      .filter(([, entry]) => entry !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}

/** The text of a record's `.json`: `{ metadata, data }`, without its empty data values. */
export function recordJson({ metadata, data }) {
  return JSON.stringify({ metadata, data: pruneEmpty(data) ?? {} });
}

/** A record read from its `.json` text; throws, for the author, when the text isn't one. */
export function parseRecordJson(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('This record isn\'t valid JSON. Open it in the form editor to fix it.');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error('This file isn\'t a structured content record.');
  }
  return json;
}
