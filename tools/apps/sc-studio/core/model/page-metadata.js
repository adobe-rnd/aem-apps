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
 * Page mode's Page panel: the head the app rendered, and for each value the fields on the page
 * that show it (the bridge matches them), named by their record.
 */
import { recordLabel } from './page-outline.js';

/** The head values the panel shows, in this order. */
export const HEAD_ROWS = [
  ['title', 'Title'], ['description', 'Description'], ['canonical', 'Canonical'], ['robots', 'Robots'], ['image', 'Image'],
];

/**
 * @param {{ [key: string]: string, sources?: object } | null} head as the bridge reports it
 * @param {{ path: string, label?: string }[]} records the page's records (the outline)
 * @returns {{ key: string, label: string, value: string, from: object[] }[]} each `from` is
 *   { path, field, text }: a field on the page showing the value, named "<record> › <field>"
 */
export function metadataRows(head, records = []) {
  if (!head) return [];
  return HEAD_ROWS.filter(([key]) => head[key]).map(([key, label]) => ({
    key,
    label,
    value: String(head[key]),
    from: (head.sources?.[key] ?? []).map((s) => ({
      path: s.path,
      field: s.field,
      text: `${recordLabel(records.find((r) => r.path === s.path) ?? { path: s.path })} › ${s.label}`,
    })),
  }));
}
