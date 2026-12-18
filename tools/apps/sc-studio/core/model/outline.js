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
 * Record mode's Outline, from the SDK engine's model tree (as Experience Workspace's form
 * outline, da-live form/tool-panel/outline, reads it): the record's own fields, and each entry
 * of a list of groups (a page's sections) as one row named by what it holds
 * ("Adventure · Mont Blanc ski touring"). The fields
 * inside an entry stay in the form: the outline is for finding a component, not every field.
 */

const isGroup = (node) => node?.kind === 'object' || node?.kind === 'array';
const TYPE_KEYS = ['type', 'kind', 'variant', 'template'];
const TITLE_KEYS = ['title', 'heading', 'headline', 'name', 'label'];
const MAX_TEXT = 80;

/** "trail-alert" → "Trail alert", "mont-blanc_ski" → "Mont blanc ski", "FieldNotes" → "Field
 * notes". */
export const humanize = (text) => {
  const words = String(text ?? '').trim()
    .replace(/([a-z])([A-Z])/g, (m, a, b) => `${a} ${b.toLowerCase()}`)
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const text = (node) => (typeof node?.value === 'string' ? node.value.trim() : '');
const byKey = (fields, keys) => keys
  .map((k) => fields.find((c) => c.key === k && text(c)))
  .find(Boolean);

/**
 * An entry's name in the outline: its type, then its title (a title or heading field, else the
 * record it references, else its first short text), as "Type · Title"; "#n Label" with neither.
 * @param {object} item the entry's model node (an object)
 * @param {number} n its position, from 1
 * @param {{ recordName?: (path: string) => string | undefined }} [o] a referenced record's name
 */
export function entryLabel(item, n, { recordName } = {}) {
  const fields = (item.children ?? []).filter((c) => !isGroup(c));
  const type = byKey(fields, TYPE_KEYS);
  const own = byKey(fields, TITLE_KEYS);
  const ref = fields.find((c) => c !== type && /^\/[\w-]/.test(text(c)) && !/\s/.test(text(c)));
  const isShort = (c) => text(c) && text(c).length <= MAX_TEXT && !/^(\/|https?:)/.test(text(c));
  const short = fields.find((c) => c !== type && !c.enumValues && isShort(c));
  let title = text(own);
  if (!title && ref) title = recordName?.(text(ref)) || humanize(text(ref).split('/').pop());
  if (!title && short) title = text(short);
  const parts = [type && humanize(text(type)), title].filter(Boolean);
  return parts.length ? parts.join(' · ') : `#${n} ${item.label}`;
}

/**
 * The rows: the record (the root), its own fields, and under a list of groups each entry, named
 * by entryLabel. Nothing deeper: an entry's own fields are its form's.
 */
export function outlineTree(root, options = {}) {
  const row = (node, label = node.label, children = []) => ({
    pointer: node.pointer, label, children,
  });
  const entries = (list) => (list.items ?? [])
    .map((item, i) => (item.kind === 'object' ? row(item, entryLabel(item, i + 1, options)) : null))
    .filter(Boolean);
  return row(root, root.label, (root.children ?? []).map((child) => (child.kind === 'array'
    ? row(child, child.label, entries(child))
    : row(child))));
}

/** Every row's pointer. */
export function rowPointers(tree, out = new Set()) {
  out.add(tree.pointer);
  tree.children.forEach((child) => rowPointers(child, out));
  return out;
}

/** The row a pointer belongs to: its own, or its nearest ancestor's (an entry of a text list). */
export function rowFor(pointer, rows) {
  let p = String(pointer ?? '');
  while (p && !rows.has(p)) p = p.slice(0, p.lastIndexOf('/'));
  return rows.has(p) ? p : null;
}
