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
 * Page mode's Outline: the line under a field's name, as Experience Workspace's page outline
 * shows a paragraph's text under "Default content".
 */

/**
 * What a field on the page shows: an image's file name, or its text on one line.
 * @param {{ kind?: string, text?: string, media?: string }} field as the bridge reports it
 * @returns {string}
 */
export function fieldSnippet(field) {
  if (field?.kind === 'media') return String(field.media || field.text || '').split('/').pop().split('?')[0];
  return String(field?.text ?? '').replace(/\s+/g, ' ').trim();
}

/** A record's name in the outline: its label, or the last part of its path. */
export const recordLabel = (record) => record?.label || String(record?.path ?? '').split('/').pop();

/**
 * Each record's place among its siblings (the records at its depth under the same parent), for
 * the treegrid's aria-posinset and aria-setsize: the bridge lists them flat, in page order.
 * @param {{ depth?: number }[]} records
 * @returns {{ posinset: number, setsize: number }[]}
 */
export function siblingPositions(records) {
  const depth = (r) => r?.depth ?? 0;
  const groups = records.map((r, i) => {
    let p = i - 1;
    while (p >= 0 && depth(records[p]) >= depth(r)) p -= 1;
    return `${p}:${depth(r)}`; // the parent's index, and the depth
  });
  const seen = {};
  const positions = groups.map((g) => { seen[g] = (seen[g] ?? 0) + 1; return seen[g]; });
  return positions.map((posinset, i) => ({ posinset, setsize: seen[groups[i]] }));
}
