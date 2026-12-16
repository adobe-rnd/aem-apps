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
// Pure model commands: each returns `{ model, label, … }` and never mutates its input;
// untouched subtrees are shared, so history can keep snapshots. Invalid requests throw
// `CommandError`.

import { createId, createNode, switchableElements } from './elements.js';
import {
  KEY_PATTERN, deriveKey, deriveDefName, keyClash, uniquify, validateDefName,
} from './keys.js';
import {
  DEFS_KEYWORD, LEGACY_DEFS_KEYWORD, defsKeywordOf,
  crossesComponent, findNode, getDef, isDescendant, refUsages, siblingKeys, wouldCreateCycle,
} from './query.js';
import { mapRefs } from './json.js';
import { encodePointerToken } from './pointer.js';
import {
  dataNode, documentRole, isReadOnlyRole, takesFields,
} from './document.js';

export class CommandError extends Error {}

const FIELD_ONLY = ['key', 'keyLocked', 'keyManual', 'savedKey', 'required'];

function omit(obj, keys) {
  const out = { ...obj };
  keys.forEach((key) => delete out[key]);
  return out;
}

function mapNode(node, id, fn) {
  if (!node) return node;
  if (node.id === id) return fn(node);
  if (node.kind === 'object' && node.children) {
    let changed = false;
    const children = node.children.map((child) => {
      const next = mapNode(child, id, fn);
      if (next !== child) changed = true;
      return next;
    });
    return changed ? { ...node, children } : node;
  }
  if (node.kind === 'array' && node.item) {
    const item = mapNode(node.item, id, fn);
    return item !== node.item ? { ...node, item } : node;
  }
  return node;
}

/** Replaces the node `id` (wherever it lives) with `fn(node)`. */
function replaceNode(model, id, fn) {
  const root = mapNode(model.root, id, fn);
  let defsChanged = false;
  const defs = model.defs.map((def) => {
    const node = mapNode(def.node, id, fn);
    if (node === def.node) return def;
    defsChanged = true;
    return { ...def, node };
  });
  if (root === model.root && !defsChanged) return model;
  return { ...model, root, defs: defsChanged ? defs : model.defs };
}

function requireEntry(model, id) {
  const entry = findNode(model, id);
  if (!entry) throw new CommandError(`Node "${id}" not found`);
  return entry;
}

const READ_ONLY = 'The metadata is defined by the specification and can\'t be changed.';

/** Refuses edits to the read-only parts of a document schema (its metadata). */
function assertEditable(model, nodeId) {
  if (isReadOnlyRole(documentRole(model, nodeId))) throw new CommandError(READ_ONLY);
}

/** Refuses removing, moving or copying a fixed part of a document schema. */
function assertLoose(model, entry, verb) {
  const role = documentRole(model, entry.node.id);
  if (!role) return;
  throw new CommandError(`"${entry.node.key}" is part of every document; it can't be ${verb}.`);
}

function assertTakesFields(model, parentId) {
  const role = documentRole(model, parentId);
  if (takesFields(role)) return;
  if (isReadOnlyRole(role)) throw new CommandError(READ_ONLY);
  throw new CommandError('Add fields inside "data". The schema file has only "metadata" and "data" at the top.');
}

function cloneWithNewIds(node) {
  if (!node) return node;
  const copy = { ...node, id: createId() };
  if (node.children) copy.children = node.children.map(cloneWithNewIds);
  if (node.item) copy.item = cloneWithNewIds(node.item);
  return copy;
}

/** A copy no saved document has used yet: every field in it is new. */
function unsavedCopy(node) {
  if (!node) return node;
  const copy = omit(node, ['savedKey', 'savedUntitled', 'keyLocked']);
  if (node.children) copy.children = node.children.map(unsavedCopy);
  if (node.item) copy.item = unsavedCopy(node.item);
  return copy;
}

/** Shapes a node for its new slot: Group children need a unique key, list items have none. */
function fitToParent(node, parent) {
  if (parent.kind === 'array') return omit(node, FIELD_ONLY);
  const taken = siblingKeys(parent, node.id);
  if (node.key && !taken.includes(node.key)) return node;
  const key = deriveKey(node.key || node.title || node.kind, taken);
  return { ...omit(node, ['savedKey']), key, keyLocked: false };
}

function insertInto(model, parentId, index, node, { replace = false } = {}) {
  const parent = requireEntry(model, parentId).node;
  assertTakesFields(model, parentId);
  if (parent.kind !== 'object' && parent.kind !== 'array') {
    throw new CommandError('Only Groups and Lists can contain fields');
  }
  if (wouldCreateCycle(model, parentId, node)) {
    throw new CommandError('A component cannot contain itself');
  }
  if (parent.kind === 'array' && parent.item && parent.item.id !== node.id && !replace) {
    throw new CommandError('A List holds one kind of entry; remove the current one first');
  }
  const fitted = fitToParent(node, parent);
  const next = replaceNode(model, parentId, (p) => {
    if (p.kind === 'array') return { ...p, item: fitted };
    const children = [...(p.children ?? [])];
    const at = Math.max(0, Math.min(index ?? children.length, children.length));
    children.splice(at, 0, fitted);
    return { ...p, children };
  });
  return { model: next, node: fitted };
}

function detach(model, entry) {
  const { node, parent } = entry;
  return replaceNode(model, parent.id, (p) => {
    if (p.kind === 'array') return { ...p, item: null };
    return { ...p, children: p.children.filter((c) => c.id !== node.id) };
  });
}

/** Inserts into a Group at `index`, or a List's item slot; a filled slot needs `replace`. */
export function insertNode(model, {
  parentId, index, node, replace,
}) {
  const { model: next, node: inserted } = insertInto(model, parentId, index, node, { replace });
  return { model: next, label: `Add ${inserted.title || 'field'}`, nodeId: inserted.id };
}

export function moveNode(model, {
  nodeId, parentId, index, replace,
}) {
  const entry = requireEntry(model, nodeId);
  if (!entry.parent) throw new CommandError('This node cannot be moved');
  assertLoose(model, entry, 'moved');
  if (isDescendant(entry.node, parentId)) {
    throw new CommandError('A field cannot be moved into itself');
  }
  if (crossesComponent(model, nodeId, parentId)) {
    throw new CommandError('Fields cannot move into or out of a component');
  }
  let at = index;
  if (entry.parent.id === parentId && entry.parent.kind === 'object' && at > entry.index) at -= 1;
  if (entry.parent.id === parentId && at === entry.index) return { model, label: 'Move' };
  const without = detach(model, entry);
  const { model: next } = insertInto(without, parentId, at, entry.node, { replace });
  return { model: next, label: `Move ${entry.node.title || 'field'}`, nodeId };
}

export function removeNode(model, { nodeId }) {
  const entry = requireEntry(model, nodeId);
  if (!entry.parent) throw new CommandError('This node cannot be removed');
  assertLoose(model, entry, 'removed');
  return { model: detach(model, entry), label: `Remove ${entry.node.title || 'field'}` };
}

export function duplicateNode(model, { nodeId }) {
  const entry = requireEntry(model, nodeId);
  if (entry.parent?.kind !== 'object') throw new CommandError('Only Group fields can be duplicated');
  assertLoose(model, entry, 'duplicated');
  const copy = {
    ...unsavedCopy(cloneWithNewIds(entry.node)),
    keyLocked: false,
    keyManual: false,
  };
  // A field without a label (a component use) keeps a valid key, with a number.
  const taken = siblingKeys(entry.parent);
  copy.key = !copy.title && KEY_PATTERN.test(copy.key)
    ? uniquify(copy.key, taken)
    : deriveKey(copy.title || copy.key, taken);
  const { model: next } = insertInto(model, entry.parent.id, entry.index + 1, copy);
  return { model: next, label: `Duplicate ${entry.node.title || 'field'}`, nodeId: copy.id };
}

/**
 * Patches node fields (`undefined` removes one). A title change re-derives the key until
 * the key was edited manually or saved once. A key a sibling already uses is refused.
 */
export function updateNode(model, { nodeId, patch }) {
  const entry = requireEntry(model, nodeId);
  assertEditable(model, nodeId);
  const role = documentRole(model, nodeId);
  if (role === 'data' && FIELD_ONLY.some((field) => field in patch)) {
    throw new CommandError('The "data" key is fixed; every document stores its content there.');
  }
  const parentIsGroup = entry.parent?.kind === 'object';
  const clash = 'key' in patch && parentIsGroup
    && keyClash(patch.key, siblingKeys(entry.parent, nodeId));
  if (clash) throw new CommandError(clash);
  let next = { ...entry.node };
  // An edit saves the inferred `type` of a field that had none.
  delete next.missingType;
  Object.entries(patch).forEach(([field, value]) => {
    if (value === undefined) delete next[field];
    else next[field] = value;
  });
  if ('key' in patch) next.keyManual = true;
  if ('title' in patch) delete next.savedUntitled;
  if ('title' in patch && parentIsGroup && role !== 'data' && !next.keyManual && !next.keyLocked) {
    next.key = deriveKey(next.title, siblingKeys(entry.parent, nodeId));
  }
  if ('enum' in patch && Array.isArray(next.enum) && next.default !== undefined
    && !next.enum.includes(next.default)) {
    delete next.default;
  }
  if (!parentIsGroup) next = omit(next, FIELD_ONLY);
  const updated = replaceNode(model, nodeId, () => next);
  const fields = Object.keys(patch).sort().join(',');
  return {
    model: updated,
    label: `Edit ${next.title || 'field'}`,
    coalesceKey: `${nodeId}:${fields}`,
  };
}

/** Switches between the text elements (`switchableElements`); others would lose content. */
export function changeElement(model, { nodeId, element }) {
  const { node } = requireEntry(model, nodeId);
  assertEditable(model, nodeId);
  const el = switchableElements(node).find(({ id }) => id === element);
  if (!el) throw new CommandError(`Cannot change this field to "${element}"`);
  return {
    model: replaceNode(model, nodeId, () => ({ ...node, variant: el.variant })),
    label: `Change ${node.title || 'field'} to ${el.label}`,
  };
}

function assertDefName(model, name, exceptId) {
  const taken = model.defs.filter((d) => d.id !== exceptId).map((d) => d.name);
  const error = validateDefName(name, taken);
  if (error) throw new CommandError(error);
}

export function addDef(model, { name } = {}) {
  const defName = name ?? deriveDefName('Component', model.defs.map((d) => d.name));
  assertDefName(model, defName);
  const def = { id: createId(), name: defName, node: createNode('group', { title: defName }) };
  return { model: { ...model, defs: [...model.defs, def] }, label: `Add ${defName}`, defId: def.id };
}

const LEGACY_REF_PREFIX = `#/${LEGACY_DEFS_KEYWORD}/`;

/** `$ref`s into `definitions` pointing into `$defs`. */
const intoDefs = (ref) => (ref.startsWith(LEGACY_REF_PREFIX)
  ? `#/${DEFS_KEYWORD}/${ref.slice(LEGACY_REF_PREFIX.length)}` : null);

/** `node` with the `$ref`s in the parts kept as is (extras, unsupported nodes) moved. */
function retargetNodeRefs(node, move) {
  if (!node) return node;
  const next = { ...node };
  let changed = false;
  const set = (key, value) => {
    if (value === node[key]) return;
    next[key] = value;
    changed = true;
  };
  if (node.kind === 'object' && node.children) {
    const children = node.children.map((child) => retargetNodeRefs(child, move));
    if (children.some((child, i) => child !== node.children[i])) set('children', children);
  }
  if (node.kind === 'array' && node.item) set('item', retargetNodeRefs(node.item, move));
  if (node.extras) set('extras', mapRefs(node.extras, move));
  if (node.kind === 'unsupported') set('raw', mapRefs(node.raw, move));
  return changed ? next : node;
}

function retargetModelRefs(model, move) {
  const root = retargetNodeRefs(model.root, move);
  const defs = model.defs.map((def) => {
    const node = retargetNodeRefs(def.node, move);
    return node === def.node ? def : { ...def, node };
  });
  const same = root === model.root && defs.every((def, i) => def === model.defs[i]);
  return same ? model : { ...model, root, defs };
}

export function renameDef(model, { defId, name }) {
  const def = getDef(model, defId);
  if (!def) throw new CommandError('Component not found');
  assertDefName(model, name, defId);
  const keyword = defsKeywordOf(model);
  const from = `#/${keyword}/${encodePointerToken(def.name)}`;
  const to = `#/${keyword}/${encodePointerToken(name)}`;
  const move = (ref) => (ref === from || ref.startsWith(`${from}/`) ? to + ref.slice(from.length) : null);
  const renamed = { ...model, defs: model.defs.map((d) => (d.id === defId ? { ...d, name } : d)) };
  return {
    model: retargetModelRefs(renamed, move),
    label: `Rename component to ${name}`,
  };
}

function detachedCopy(model, refNode) {
  const def = getDef(model, refNode.refDefId);
  if (!def) throw new CommandError('Component not found');
  const copy = cloneWithNewIds(def.node);
  const fields = {};
  FIELD_ONLY.forEach((k) => {
    if (refNode[k] !== undefined) fields[k] = refNode[k];
  });
  if (refNode.title) fields.title = refNode.title;
  if (refNode.description) fields.description = refNode.description;
  // A ref's `readOnly` and `default` win over the component's; its other keywords stay extras.
  if (refNode.readOnly !== undefined) fields.readOnly = refNode.readOnly;
  const { default: value, ...extras } = refNode.extras ?? {};
  if (value !== undefined) fields.default = value;
  if (Object.keys(extras).length) fields.extras = { ...copy.extras, ...extras };
  return { ...copy, ...fields, id: refNode.id };
}

/**
 * Saves the components of an older schema under `$defs`, not `definitions`. References the
 * editor models follow, as they point to components by id; those in parts kept as-is (such as
 * an `additionalProperties` schema) are rewritten.
 */
export function updateDefsKeyword(model) {
  if (!model.defsKeyword) return { model, label: '' };
  const { defsKeyword, ...next } = model;
  return { model: retargetModelRefs(next, intoDefs), label: 'Update components to $defs' };
}

/** Replaces a component usage with an editable copy of the component. */
export function detachRef(model, { nodeId }) {
  const { node } = requireEntry(model, nodeId);
  assertEditable(model, nodeId);
  if (node.kind !== 'ref') throw new CommandError('Only component usages can be detached');
  return {
    model: replaceNode(model, nodeId, () => detachedCopy(model, node)),
    label: 'Detach component',
  };
}

/** Deletes a component; usages (if any) are detached first. */
export function deleteDef(model, { defId }) {
  const def = getDef(model, defId);
  if (!def) throw new CommandError('Component not found');
  let next = model;
  refUsages(model, defId).forEach(({ node }) => {
    next = replaceNode(next, node.id, () => detachedCopy(model, node));
  });
  next = { ...next, defs: next.defs.filter((d) => d.id !== defId) };
  if (refUsages(next, defId).length) throw new CommandError('A component cannot contain itself');
  return {
    model: next,
    label: `Delete ${def.name}`,
  };
}

/** Moves a Group/List into `$defs` and leaves a reference in its place. */
export function makeComponent(model, { nodeId, name }) {
  const entry = requireEntry(model, nodeId);
  if (!entry.parent) throw new CommandError('This node cannot become a component');
  assertLoose(model, entry, 'made reusable');
  if (!['object', 'array'].includes(entry.node.kind)) {
    throw new CommandError('Only Groups and Lists can become components');
  }
  const defName = name ?? deriveDefName(entry.node.title, model.defs.map((d) => d.name));
  assertDefName(model, defName);
  const def = { id: createId(), name: defName, node: omit(entry.node, FIELD_ONLY) };
  def.node = { ...def.node, id: createId() };
  const ref = {
    id: entry.node.id, kind: 'ref', refDefId: def.id, title: '',
  };
  FIELD_ONLY.forEach((k) => {
    if (entry.node[k] !== undefined) ref[k] = entry.node[k];
  });
  const replaced = replaceNode(model, nodeId, () => ref);
  return {
    model: { ...replaced, defs: [...replaced.defs, def] },
    label: `Make ${defName} reusable`,
    defId: def.id,
  };
}

const DATA_FIELDS = [...FIELD_ONLY, 'title', 'description', 'readOnly', 'extras'];

function pick(obj, keys) {
  const kept = keys.filter((key) => obj[key] !== undefined);
  return Object.fromEntries(kept.map((key) => [key, obj[key]]));
}

/**
 * Switches the `data` of a document schema between a Group (one entry) and a List (entries):
 * a Group's fields become the fields of the List's item, and back.
 */
export function changeDataKind(model, { kind }) {
  const data = dataNode(model);
  if (!data || !['object', 'array'].includes(data.kind) || !['object', 'array'].includes(kind)) {
    throw new CommandError('Only "data" switches between a Group and a List');
  }
  if (data.kind === kind) return { model, label: 'Change data' };
  const kept = { id: data.id, ...pick(data, DATA_FIELDS) };
  let next;
  if (kind === 'array') {
    const item = data.children?.length ? {
      id: createId(), kind: 'object', title: data.title || 'Entry', children: data.children,
    } : null;
    next = { ...kept, kind: 'array', item };
  } else {
    const { item } = data;
    let children = [];
    if (item?.kind === 'object') children = item.children ?? [];
    else if (item) children = [fitToParent(item, { kind: 'object', children: [] })];
    next = { ...kept, kind: 'object', children };
  }
  return {
    model: replaceNode(model, data.id, () => next),
    label: kind === 'array' ? 'Make data a List' : 'Make data a Group',
  };
}

function keyedIds(node, keys) {
  if (!node) return keys;
  if (node.key !== undefined) keys.set(node.id, node.key);
  node.children?.forEach((child) => keyedIds(child, keys));
  return keyedIds(node.item, keys);
}

function lockNodeKeys(node, keys) {
  if (!node) return node;
  let next = node;
  if (keys.has(node.id)) {
    const savedKey = keys.get(node.id);
    if (!node.keyLocked || node.savedKey !== savedKey) {
      next = { ...next, keyLocked: true, savedKey };
    }
  }
  if (node.children) {
    const children = node.children.map((child) => lockNodeKeys(child, keys));
    if (children.some((c, i) => c !== node.children[i])) next = { ...next, children };
  }
  if (node.item) {
    const item = lockNodeKeys(node.item, keys);
    if (item !== node.item) next = { ...next, item };
  }
  return next;
}

/**
 * Applied after a successful save, not a user command: the keys of the fields `saved` has stop
 * following their label. `model` may have moved on while saving; fields added since stay free.
 */
export function lockKeys(model, saved = model) {
  const keys = new Map();
  keyedIds(saved.root, keys);
  saved.defs.forEach((def) => keyedIds(def.node, keys));
  const root = lockNodeKeys(model.root, keys);
  const defs = model.defs.map((def) => {
    const node = lockNodeKeys(def.node, keys);
    return node === def.node ? def : { ...def, node };
  });
  return { ...model, root, defs };
}
