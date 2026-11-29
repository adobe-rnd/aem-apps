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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '../../expect.js';
import { SchemaStore } from '../../../../../../tools/apps/schema-editor/core/session/store.js';
import { createSchemaBus } from '../../../../../../tools/apps/schema-editor/core/session/bus.js';
import { createNode } from '../../../../../../tools/apps/schema-editor/core/model/elements.js';
import {
  insertNode, updateNode, removeNode, addDef, deleteDef,
} from '../../../../../../tools/apps/schema-editor/core/model/commands.js';
import { stringifySchema } from '../../../../../../tools/apps/schema-editor/core/model/serialize.js';
import { PERSON } from '../../fixtures.js';
import { toDocumentSchema } from '../../../../../../tools/deps/da-sc-sdk/dist/index.js';

const SCHEMA = {
  type: 'object',
  title: 'Root',
  properties: { a: { type: 'string', title: 'A' } },
};

function setup({ read, save } = {}) {
  const bus = createSchemaBus();
  const saves = [];
  const repository = {
    read: read ?? (async () => ({ json: structuredClone(SCHEMA) })),
    save: save ?? (async (args) => {
      saves.push(args);
      return { ok: true };
    }),
  };
  const store = new SchemaStore({
    org: 'o', site: 's', name: 'page', bus, repository,
  });
  const seen = {
    model: [], selection: [], save: [], toast: [],
  };
  bus.modelState.subscribe((s) => seen.model.push(s));
  bus.selectionState.subscribe((s) => seen.selection.push(s));
  bus.saveState.subscribe((s) => seen.save.push(s));
  bus.toastRequest.subscribe((s) => seen.toast.push(s));
  return {
    store, bus, saves, seen,
  };
}

describe('SchemaStore', () => {
  it('loads a schema and broadcasts state', async () => {
    const { store, bus, seen } = setup();
    expect(await store.load()).to.equal(true);
    expect(store.status).to.equal('ready');
    expect(store.dirty).to.equal(false);
    expect(seen.model.at(-1)).to.include({ status: 'ready', dirty: false });
    let replayed;
    bus.modelState.subscribe((s) => { replayed = s; });
    expect(replayed.model).to.equal(store.model);
  });

  it('reports load errors', async () => {
    const { store } = setup({ read: async () => ({ error: 'nope', status: 404 }) });
    expect(await store.load()).to.equal(false);
    expect(store.status).to.equal('error');
    expect(store.error).to.contain('not found');
  });

  it('shows the ping message and does not save where the site\'s storage is unknown', async () => {
    const error = 'The storage of this site is not known. Try again later. Your changes are not saved.';
    const { store, saves } = setup({ read: async () => ({ error, storageUnknown: true }) });
    expect(await store.load()).to.equal(false);
    expect(store.status).to.equal('error');
    expect(store.missing).to.equal(false);
    expect(store.error).to.equal(error);
    expect(await store.save()).to.deep.equal({ ok: false });
    expect(saves).to.have.length(0);
  });

  it('opens a document schema with other metadata repaired, unsaved, and saves the fix', async () => {
    const copied = toDocumentSchema({ name: 'other', schema: { ...SCHEMA, title: 'Data' } });
    copied.title = 'Old';
    const { store, saves, seen } = setup({ read: async () => ({ json: copied, document: true }) });
    expect(await store.load()).to.equal(true);
    expect(store.status).to.equal('ready');
    expect(store.counts.error).to.equal(0);
    expect(store.dirty).to.equal(true);
    expect(seen.toast.map(({ message }) => message)).to.deep.equal([
      'The metadata and title of this schema file were updated to match its name and data. '
        + 'Save to keep the change.',
    ]);
    expect(await store.save()).to.deep.equal({ ok: true });
    const [{ json }] = saves;
    expect(json).to.deep.equal(toDocumentSchema({ name: 'page', schema: { ...SCHEMA, title: 'Data' } }));
    expect(store.dirty).to.equal(false);
  });

  it('opens a document schema with the SDK\'s fixed parts as is', async () => {
    const stored = toDocumentSchema({ name: 'page', schema: SCHEMA });
    const { store, seen } = setup({ read: async () => ({ json: stored, document: true }) });
    await store.load();
    expect(store.dirty).to.equal(false);
    expect(seen.toast).to.have.length(0);
  });

  it('dispatches commands with undo/redo and dirty tracking', async () => {
    const { store, seen } = setup();
    await store.load();
    const node = createNode('text', { title: 'B', siblingKeys: [] });
    const { ok, result } = store.dispatch(insertNode, { parentId: store.model.root.id, node });
    expect(ok).to.equal(true);
    expect(store.dirty).to.equal(true);
    expect(seen.model.at(-1)).to.include({ dirty: true, canUndo: true });
    store.select(result.nodeId);
    expect(store.selection).to.equal(result.nodeId);
    store.undo();
    expect(store.dirty).to.equal(false);
    expect(store.selection).to.equal(null);
    store.redo();
    expect(store.model.root.children).to.have.length(2);
  });

  it('turns command errors into toasts', async () => {
    const { store, seen } = setup();
    await store.load();
    const { ok } = store.dispatch(removeNode, { nodeId: store.model.root.id });
    expect(ok).to.equal(false);
    expect(seen.toast.at(-1).variant).to.equal('negative');
  });

  it('lists the SDK\'s issues live and blocks saving on them', async () => {
    const { store, saves } = setup();
    await store.load();
    const a = store.model.root.children[0];
    store.dispatch(updateNode, { nodeId: a.id, patch: { pattern: '(' } });
    expect(store.issues.find((i) => i.code === 'sdk-invalid-pattern'))
      .to.include({ nodeId: a.id, field: 'pattern' });
    const result = await store.save();
    expect(result.ok).to.equal(false);
    expect(result.error).to.contain('1 issue');
    expect(saves).to.have.length(0);
  });

  it('saves, locks keys and resets dirty', async () => {
    const { store, saves, seen } = setup();
    await store.load();
    const node = createNode('text', { title: 'New', siblingKeys: [] });
    const { result } = store.dispatch(insertNode, { parentId: store.model.root.id, node });
    expect((await store.save()).ok).to.equal(true);
    expect(saves[0]).to.include({ org: 'o', site: 's', name: 'page' });
    expect(saves[0].json.properties.new.title).to.equal('New');
    expect(store.dirty).to.equal(false);
    expect(seen.save.map((s) => s.state)).to.include.members(['saving', 'saved']);
    store.dispatch(updateNode, { nodeId: result.nodeId, patch: { title: 'Renamed' } });
    expect(store.model.root.children[1].key).to.equal('new');
  });

  it('serializes concurrent saves', async () => {
    let release;
    const calls = [];
    const { store } = setup({
      save: (args) => {
        calls.push(args);
        return new Promise((resolve) => { release = () => resolve({ ok: true }); });
      },
    });
    await store.load();
    store.dispatch(updateNode, { nodeId: store.model.root.id, patch: { title: 'One' } });
    const first = store.save();
    store.dispatch(updateNode, { nodeId: store.model.root.id, patch: { title: 'Two' } });
    const second = store.save();
    expect(calls).to.have.length(1);
    release();
    await new Promise((r) => { setTimeout(r, 0); });
    release();
    await Promise.all([first, second]);
    expect(calls).to.have.length(2);
    expect(calls[1].json.title).to.equal('Two');
    expect(store.dirty).to.equal(false);
  });

  it('can save again after a save throws', async () => {
    let fail = true;
    const { store, saves } = setup({
      save: async (args) => {
        if (fail) throw new Error('offline');
        saves.push(args);
        return { ok: true };
      },
    });
    await store.load();
    store.dispatch(updateNode, { nodeId: store.model.root.id, patch: { title: 'One' } });
    await assert.rejects(store.save(), /offline/);
    fail = false;
    expect(await store.save()).to.deep.equal({ ok: true });
    expect(saves).to.have.length(1);
  });

  it('locks only the keys a save stored, not those of fields added meanwhile', async () => {
    let release;
    const { store } = setup({
      save: () => new Promise((resolve) => { release = () => resolve({ ok: true }); }),
    });
    await store.load();
    const saved = createNode('text', { title: 'Saved', siblingKeys: ['a'] });
    store.dispatch(insertNode, { parentId: store.model.root.id, node: saved });
    const saving = store.save();
    const later = createNode('text', { title: 'Later', siblingKeys: ['a', 'saved'] });
    const { result } = store.dispatch(insertNode, { parentId: store.model.root.id, node: later });
    release();
    await saving;
    const byId = (id) => store.model.root.children.find((node) => node.id === id);
    expect(byId(saved.id).keyLocked).to.equal(true);
    expect(byId(result.nodeId).keyLocked).to.not.equal(true);
    store.dispatch(updateNode, { nodeId: result.nodeId, patch: { title: 'Renamed' } });
    expect(byId(result.nodeId).key).to.equal('renamed');
  });

  it('warns about breaking changes against the last saved schema until saved', async () => {
    const { store } = setup();
    await store.load();
    const nodeId = store.model.root.children[0].id;
    store.dispatch(updateNode, { nodeId, patch: { required: true } });
    expect(store.breaking.map((i) => i.code)).to.deep.equal(['breaking-required']);
    await store.save();
    expect(store.breaking).to.deep.equal([]);
  });

  it('ignores unknown modes', async () => {
    const { store } = setup();
    await store.load();
    store.setMode('components');
    expect(store.mode).to.equal('components');
    store.setMode('json');
    expect(store.mode).to.equal('components');
    store.setMode('build');
    expect(store.mode).to.equal('build');
  });
});

describe('SchemaStore pages', () => {
  async function opened() {
    const env = setup({ read: async () => ({ json: structuredClone(PERSON) }) });
    await env.store.load();
    const pages = [];
    const reveals = [];
    env.bus.pageState.subscribe((page) => pages.push(page));
    env.bus.revealRequest.subscribe(({ nodeId }) => reveals.push(nodeId));
    const { model } = env.store;
    return {
      ...env, pages, reveals, model, def: model.defs[0],
    };
  }

  it('reveals a component on its Components page and the schema in Build', async () => {
    const {
      store, pages, reveals, model, def,
    } = await opened();
    store.revealDef(def.id);
    expect(store.page).to.deep.equal({ mode: 'components', componentId: def.id });
    expect(store.selection).to.equal(def.node.id);
    expect(store.editingDefId).to.equal(def.id);
    store.select(model.root.id, { reveal: true });
    expect(store.page).to.deep.equal({ mode: 'build', componentId: def.id });
    expect(pages.slice(1).map((page) => page.mode)).to.deep.equal(['components', 'build']);
    expect(reveals).to.deep.equal([def.node.id, model.root.id]);
  });

  it('reveals a used component field on its component\'s page, where it is edited', async () => {
    const { store, def } = await opened();
    store.select(def.node.children[0].id, { reveal: true });
    expect(store.page).to.deep.equal({ mode: 'components', componentId: def.id });
  });

  it('reveals without focusing the card when asked', async () => {
    const { store, bus, model } = await opened();
    const requests = [];
    bus.revealRequest.subscribe((r) => requests.push(r));
    store.select(model.root.id, { reveal: true });
    store.select(model.root.id, { reveal: true, focus: false });
    expect(requests.map((r) => r.focus)).to.deep.equal([true, false]);
  });

  it('opens Components on the component of the selected use, else the first', async () => {
    const { store, model, def } = await opened();
    store.setMode('components');
    expect(store.componentId).to.equal(def.id);
    store.setMode('build');
    store.dispatch(addDef, {});
    const added = store.model.defs[1];
    store.revealDef(added.id);
    store.setMode('build');
    const use = model.root.children.find((node) => node.kind === 'ref');
    store.select(use.id);
    store.setMode('components');
    expect(store.componentId).to.equal(def.id);
    expect(store.selection).to.equal(def.node.id);
  });

  it('clears the selection a new page does not show', async () => {
    const { store, model } = await opened();
    store.select(model.root.children[0].id);
    store.setMode('components');
    expect(store.selection).to.equal(null);
    store.setMode('build');
    expect(store.selection).to.equal(null);
  });

  it('shows another component once the shown one is deleted, and none when all are', async () => {
    const { store, def } = await opened();
    store.dispatch(addDef, {});
    const added = store.model.defs[1];
    store.revealDef(added.id);
    store.dispatch(deleteDef, { defId: added.id });
    expect(store.page).to.deep.equal({ mode: 'components', componentId: def.id });
    store.dispatch(deleteDef, { defId: def.id });
    expect(store.page).to.deep.equal({ mode: 'components', componentId: null });
    store.undo();
    expect(store.componentId).to.equal(def.id);
  });

  it('forgets a deleted component while in Build', async () => {
    const { store, def } = await opened();
    store.revealDef(def.id);
    store.setMode('build');
    store.dispatch(deleteDef, { defId: def.id });
    expect(store.page).to.deep.equal({ mode: 'build', componentId: null });
  });
});

describe('SchemaStore Code page text', () => {
  const PROBLEM = { error: 'Not valid JSON: Expected \',\'', line: 2, column: 5 };

  async function loaded() {
    const context = setup();
    await context.store.load();
    return context;
  }

  it('reports text that is not valid as an error, and blocks saving', async () => {
    const { store, saves, seen } = await loaded();
    store.dispatch(updateNode, { nodeId: store.model.root.id, patch: { title: 'Edited' } });
    store.setJsonDraft({ text: '{\n  "a" 1\n}', problem: PROBLEM });
    expect(store.issues[0]).to.deep.include({
      code: 'invalid-json', severity: 'error', text: { line: 2, column: 5 },
    });
    expect(seen.model.at(-1).counts.error).to.equal(1);
    const result = await store.save();
    expect(result).to.deep.equal({ ok: false, error: 'Fix 1 issue to save.' });
    expect(saves).to.have.length(0);
  });

  it('clears a failed save once the schema changes', async () => {
    const { store } = await loaded();
    store.setJsonDraft({ text: '{', problem: PROBLEM });
    await store.save();
    expect(store.saveState.state).to.equal('error');
    store.dispatch(updateNode, { nodeId: store.model.root.id, patch: { title: 'Edited' } });
    expect(store.saveState).to.deep.equal({ state: 'idle' });
  });

  it('keeps the text while the schema is unchanged, and broadcasts only a new problem', async () => {
    const { store, seen } = await loaded();
    const emitted = seen.model.length;
    store.setJsonDraft({ text: '{', problem: PROBLEM });
    store.setJsonDraft({ text: '{ ', problem: { ...PROBLEM } });
    expect(store.jsonDraft.text).to.equal('{ ');
    expect(seen.model).to.have.length(emitted + 1);
    store.setJsonDraft({ text: '{ ' });
    expect(store.issues.some((i) => i.text)).to.equal(false);
    store.setJsonDraft({ text: stringifySchema(store.model) });
    expect(store.jsonDraft).to.equal(null);
  });

  it('drops the text once the schema changes, e.g. on undo', async () => {
    const { store } = await loaded();
    store.dispatch(updateNode, { nodeId: store.model.root.id, patch: { title: 'Edited' } });
    store.setJsonDraft({ text: '{', problem: PROBLEM });
    store.undo();
    expect(store.jsonDraft).to.equal(null);
    expect(store.issues.some((i) => i.text)).to.equal(false);
  });

  it('reveals a place in the text on the Code page', async () => {
    const { store, bus } = await loaded();
    const reveals = [];
    bus.revealRequest.subscribe((r) => reveals.push(r));
    store.revealText({ line: 2, column: 5 });
    expect(store.mode).to.equal('schema');
    expect(reveals).to.deep.equal([{ text: { line: 2, column: 5 } }]);
  });

  it('locates pointers in the text while it is valid, broadcasting when its lines move', async () => {
    const { store, seen } = await loaded();
    expect(store.textAt('/properties/a')).to.deep.equal({ line: 5, column: 5 });
    const emitted = seen.model.length;
    store.setJsonDraft({ text: `\n\n${stringifySchema(store.model)}` });
    expect(seen.model).to.have.length(emitted + 1);
    expect(store.textAt('/properties/a')).to.deep.equal({ line: 7, column: 5 });
    store.setJsonDraft({ text: '{', problem: PROBLEM });
    expect(store.textAt('/properties/a')).to.equal(null);
  });
});
