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
// Changes that break content saved with the last saved schema: warnings, which saving asks to
// confirm. Content is stored by key path, so fields are matched by path, through component
// references, never by id: a field deleted and re-added under the same key is a changed field.
// Issue: lint's shape, plus `where`, the field's labels ("Author › Name") for the author.

import { ELEMENTS, FORMAT_VARIANTS, elementOf } from './elements.js';
import { getDef, walk } from './query.js';

const ITEM = '[]';
const UNCOMPARED = ['ref', 'unsupported'];
const TEXT = ['text', 'long-text'];

const labelOf = (node) => ELEMENTS[elementOf(node)]?.label ?? node.kind;
const quoted = (values) => values.map((v) => `"${v}"`).join(', ');
const pathKey = (path) => path.join('/');

/**
 * Every field content can hold, by key path: `{ path, labels, node, at, def, required }`.
 * `labels` name the field and its parents as the author sees them; list items add none of their
 * own. `def` is the component a reference uses.
 */
function fieldsByPath(model) {
  const fields = new Map();
  const visit = (node, path, labels, required, seen) => {
    const def = node.kind === 'ref' ? getDef(model, node.refDefId) : null;
    if (def && seen.has(def.id)) return;
    const shape = def?.node ?? node;
    fields.set(pathKey(path), {
      path, labels, node: shape, at: node, def, required,
    });
    const inner = def ? new Set([...seen, def.id]) : seen;
    if (shape.kind === 'object') {
      (shape.children ?? []).forEach((child) => {
        const label = child.title || getDef(model, child.refDefId)?.node.title || child.key;
        visit(child, [...path, child.key], [...labels, label], !!child.required, inner);
      });
    }
    if (shape.kind === 'array' && shape.item) {
      visit(shape.item, [...path, ITEM], labels, false, inner);
    }
  };
  visit(model.root, [], [], false, new Set());
  return fields;
}

const higher = (before, after, floor) => after !== undefined && after > (before ?? floor);
const lower = (before, after) => after !== undefined && after < (before ?? Infinity);

const SHOWN = 3;

/** One message for the fields removed from a parent; `swap` names the components it changed. */
function removedMessage(gone, swap) {
  const names = gone.map(({ path, labels }) => (path.at(-1) === ITEM ? 'the list\'s item' : `"${labels.at(-1)}"`));
  const shown = names.slice(0, SHOWN).join(', ');
  const more = names.length - SHOWN;
  const list = more > 0 ? `${shown} and ${more} more` : shown.replace(/, ([^,]+)$/, ' and $1');
  const one = gone.length === 1;
  const lost = `content saved in ${one ? 'it' : 'them'} is left behind.`;
  if (swap) {
    return `Switched from the "${swap.from}" component to "${swap.to}", which doesn't have ${list}: ${lost}`;
  }
  return `${list[0].toUpperCase()}${list.slice(1)} ${one ? 'was' : 'were'} removed, renamed or moved: ${lost}`;
}

/** How `after` stops accepting what `before` accepted: `{ code, message, field? }[]`. */
function changes(before, after) {
  const out = [];
  const add = (code, message, field) => out.push({ code, message, field });
  if (UNCOMPARED.includes(before.kind) || UNCOMPARED.includes(after.kind)) return out;

  if (before.kind === 'number' && after.kind === 'integer') {
    add('breaking-type', 'Now a whole number: saved decimals don\'t fit.');
  } else if (!(before.kind === after.kind || (before.kind === 'integer' && after.kind === 'number'))
    || (after.kind === 'shared' && before.variant !== after.variant)) {
    add('breaking-type', `Changed from ${labelOf(before)} to ${labelOf(after)}: saved values don't fit.`);
    return out;
  }

  if (after.kind === 'string') {
    if (after.variant === 'choice' && before.variant !== 'choice') {
      add('breaking-choice', 'Now a Choice: saved text that isn\'t one of the choices doesn\'t fit.', 'enum');
    } else if (after.variant === 'choice') {
      const removed = (before.enum ?? []).filter((v) => !(after.enum ?? []).includes(v));
      if (removed.length) {
        add('breaking-choice', `Removed ${quoted(removed)}: content that uses ${removed.length === 1 ? 'it' : 'them'} doesn't fit.`, 'enum');
      }
    } else if (FORMAT_VARIANTS.includes(after.variant) && after.variant !== before.variant) {
      add('breaking-format', `Now a ${labelOf(after)}: saved values in another format don't fit.`);
    } else if (before.variant === 'rich-text' && TEXT.includes(after.variant)) {
      add('breaking-format', 'No longer rich text: saved formatting shows as markup.');
    }
    if (higher(before.minLength, after.minLength, 0)) {
      add('breaking-limit', 'Higher minimum length: shorter saved text doesn\'t fit.', 'minLength');
    }
    if (lower(before.maxLength, after.maxLength)) {
      add('breaking-limit', 'Lower maximum length: longer saved text doesn\'t fit.', 'maxLength');
    }
    if (after.pattern !== undefined && after.pattern !== before.pattern) {
      add('breaking-limit', 'New pattern: saved text may not match it.', 'pattern');
    }
  }
  if (after.kind === 'number' || after.kind === 'integer') {
    if (higher(before.minimum, after.minimum, -Infinity)) {
      add('breaking-limit', 'Higher minimum: smaller saved numbers don\'t fit.', 'minimum');
    }
    if (lower(before.maximum, after.maximum)) {
      add('breaking-limit', 'Lower maximum: larger saved numbers don\'t fit.', 'maximum');
    }
  }
  if (after.kind === 'array') {
    if (higher(before.minItems, after.minItems, 0)) {
      add('breaking-limit', 'More items required: shorter saved lists don\'t fit.', 'minItems');
    }
    if (lower(before.maxItems, after.maxItems)) {
      add('breaking-limit', 'Fewer items allowed: longer saved lists don\'t fit.', 'maxItems');
    }
  }
  if (after.kind === 'shared') {
    const added = (after.requiredProperties ?? [])
      .filter((p) => !(before.requiredProperties ?? []).includes(p));
    if (added.length) {
      add('breaking-required', `Now requires ${quoted(added)}: saved assets without ${added.length === 1 ? 'it' : 'them'} don't fit.`);
    }
  }
  return out;
}

/**
 * The changes from `saved` (the last saved model, or null for a schema never saved) to `model`
 * that saved content may not survive.
 */
export function breakingChanges(saved, model) {
  if (!saved || !model) return [];
  const before = fieldsByPath(saved);
  const after = fieldsByPath(model);
  const pointers = new Map([...walk(model)].map(({ node, pointer }) => [node.id, pointer]));
  const retyped = new Set();
  const issues = new Map();
  // Removed fields by the parent that held them, so swapping a component is one issue.
  const removed = new Map();
  const report = ({ code, message, field }, { labels, at }) => {
    const id = `${at.id}|${code}|${message}`;
    if (issues.has(id)) return;
    issues.set(id, {
      code,
      severity: 'warning',
      message,
      nodeId: at.id,
      schemaPath: pointers.get(at.id) ?? '',
      field,
      where: labels.join(' › ') || 'Top level',
    });
  };
  // A field whose parent was removed or retyped is covered by the parent's issue.
  const covered = (path) => path.slice(0, -1).some((_, i) => {
    const key = pathKey(path.slice(0, i + 1));
    return retyped.has(key) || !after.has(key) || !before.has(key);
  });

  before.forEach((was, key) => {
    const now = after.get(key);
    if (covered(was.path)) return;
    if (!now) {
      const parentKey = pathKey(was.path.slice(0, -1));
      const parent = after.get(parentKey);
      const group = removed.get(parent.at.id) ?? { parent, was: before.get(parentKey), gone: [] };
      group.gone.push(was);
      removed.set(parent.at.id, group);
      return;
    }
    const found = changes(was.node, now.node);
    if (found.some((c) => c.code === 'breaking-type')) retyped.add(key);
    found.forEach((change) => report(change, now));
    if (now.required && !was.required) {
      report({ code: 'breaking-required', message: 'Now required: saved content without it doesn\'t fit.', field: 'required' }, now);
    }
  });
  after.forEach((now, key) => {
    if (before.has(key) || !now.required || covered(now.path)) return;
    report({ code: 'breaking-required', message: 'New required field: saved content doesn\'t have it.', field: 'required' }, now);
  });
  removed.forEach(({ parent, was: { def }, gone }) => {
    const swap = def && parent.def && def.id !== parent.def.id
      ? { from: def.name, to: parent.def.name } : null;
    const { labels } = gone.length === 1 && !swap ? gone[0] : parent;
    const message = removedMessage(gone, swap);
    report({ code: 'breaking-removed', message }, { at: parent.at, labels });
  });
  return [...issues.values()];
}

export const isBreaking = (issue) => !!issue.code?.startsWith('breaking-');
