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
  deriveKey, deriveDefName, keyClash, validateDefName,
} from './keys.js';
import {
  crossesComponent, findNode, getDef, isDescendant, refUsages, siblingKeys, wouldCreateCycle,
} from './query.js';
import { parseSchema } from './parse.js';
import { stringifySchema } from './serialize.js';
import { reconcile } from './reconcile.js';
import {
  dataNode, documentRole, isReadOnlyRole, takesFields,
} from './document.js';

export class CommandError extends Error {}

const FIELD_ONLY = ['key', 'keyLocked', 'keyManual', 'required'];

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

const READ_ONLY = 'The metadata is defined by Adobe and can\'t be changed.';

/** Refuses edits to the read-only parts of a document schema (its metadata). */
function assertEditable(model, nodeId) {
  if (isReadOnlyRole(documentRole(model, nodeId))) throw new CommandError(READ_ONLY);
}

/** Refuses removing, moving or copying a fixed part of a document schema. */
function assertLoose(model, entry, verb) {
  const role = documentRole(model, entry.node.id);
  if (!role) return;
  if (role === 'metadata-field') throw new CommandError(READ_ONLY);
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

/** Shapes a node for its new slot: Group children need a unique key, list items have none. */
function fitToParent(node, parent) {
  if (parent.kind === 'array') return omit(node, FIELD_ONLY);
  const taken = siblingKeys(parent, node.id);
  if (node.key && !taken.includes(node.key)) return node;
  const key = deriveKey(node.key || node.title || node.kind, taken);
  return { ...node, key, keyLocked: false };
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
  const copy = { ...cloneWithNewIds(entry.node), keyLocked: false, keyManual: false };
  copy.key = deriveKey(copy.title || copy.key, siblingKeys(entry.parent));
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
  Object.entries(patch).forEach(([field, value]) => {
    if (value === undefined) delete next[field];
    else next[field] = value;
  });
  if ('key' in patch) next.keyManual = true;
  if ('title' in patch && parentIsGroup && role !== 'data' && !next.keyManual && !next.keyLocked) {
    next.key = deriveKey(next.title, siblingKeys(entry.parent, nodeId));
  }
  if ('enum' in patch && Array.isArray(next.enum) && next.default !== undefined
    && !next.enum.includes(next.default)) {
    delete next.default;
  }
  if (!parentIsGroup) next = omit(next, FIELD_ONLY);
  let updated = replaceNode(model, nodeId, () => next);
  // The document's title is a copy of the data title (SDK `toDocumentSchema`): one edit sets both.
  const twin = { document: dataNode(model), data: model.root }[role];
  if (twin && 'title' in patch) {
    updated = replaceNode(updated, twin.id, (node) => (
      next.title === undefined ? omit(node, ['title']) : { ...node, title: next.title }
    ));
  }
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

export function renameDef(model, { defId, name }) {
  if (!getDef(model, defId)) throw new CommandError('Component not found');
  assertDefName(model, name, defId);
  return {
    model: { ...model, defs: model.defs.map((d) => (d.id === defId ? { ...d, name } : d)) },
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
  return { ...copy, ...fields, id: refNode.id };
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

/**
 * Replaces the whole schema with `json`, the file edited as text; what stays in place keeps its
 * identity (see reconcile.js). Typing merges into one step; an edit that changes nothing is none.
 */
export function replaceSchema(model, { json }) {
  const next = reconcile(model, parseSchema(json, { name: model.name, document: model.document }));
  if (stringifySchema(next) === stringifySchema(model)) return { model, label: 'Edit JSON' };
  return { model: next, label: 'Edit JSON', coalesceKey: 'schema-json' };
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

function keyedIds(node, ids) {
  if (!node) return ids;
  if (node.key !== undefined) ids.add(node.id);
  node.children?.forEach((child) => keyedIds(child, ids));
  return keyedIds(node.item, ids);
}

function lockNodeKeys(node, ids) {
  if (!node) return node;
  let next = node;
  if (ids.has(node.id) && !node.keyLocked) next = { ...next, keyLocked: true };
  if (node.children) {
    const children = node.children.map((child) => lockNodeKeys(child, ids));
    if (children.some((c, i) => c !== node.children[i])) next = { ...next, children };
  }
  if (node.item) {
    const item = lockNodeKeys(node.item, ids);
    if (item !== node.item) next = { ...next, item };
  }
  return next;
}

/**
 * Applied after a successful save, not a user command: the keys of the fields `saved` has stop
 * following their label. `model` may have moved on while saving; fields added since stay free.
 */
export function lockKeys(model, saved = model) {
  const ids = new Set();
  keyedIds(saved.root, ids);
  saved.defs.forEach((def) => keyedIds(def.node, ids));
  const root = lockNodeKeys(model.root, ids);
  const defs = model.defs.map((def) => {
    const node = lockNodeKeys(def.node, ids);
    return node === def.node ? def : { ...def, node };
  });
  return { ...model, root, defs };
}
