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
import { upgradeOutline } from '../../../../../../tools/apps/schema-editor/core/model/document.js';
import { findNode } from '../../../../../../tools/apps/schema-editor/core/model/query.js';
import { PERSON } from '../../fixtures.js';
import { toDocumentSchema, validateSchema } from '../../../../../../tools/deps/da-sc-sdk/dist/index.js';

const SCHEMA = {
  type: 'object',
  title: 'Root',
  properties: { a: { type: 'string', title: 'A' } },
};

function setup({ read, save } = {}) {
  const bus = createSchemaBus();
  const saves = [];
  const rum = [];
  const repository = {
    read: read ?? (async () => ({ json: structuredClone(SCHEMA) })),
    save: save ?? (async (args) => {
      saves.push(args);
      return { ok: true };
    }),
  };
  const store = new SchemaStore({
    org: 'o', site: 's', name: 'page', bus, repository, rum: (...args) => rum.push(args),
  });
  const seen = {
    model: [], selection: [], save: [], toast: [],
  };
  bus.modelState.subscribe((s) => seen.model.push(s));
  bus.selectionState.subscribe((s) => seen.selection.push(s));
  bus.saveState.subscribe((s) => seen.save.push(s));
  bus.toastRequest.subscribe((s) => seen.toast.push(s));
  return {
    store, bus, saves, seen, rum,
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
    const { store } = setup({ read: async () => ({ error: 'nope', missing: true }) });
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
    const copied = toDocumentSchema({ schema: { ...SCHEMA, title: 'Data' } });
    copied.title = 'Old';
    copied.properties.metadata.title = 'Meta';
    const { store, saves, seen } = setup({ read: async () => ({ json: copied, document: true }) });
    expect(await store.load()).to.equal(true);
    expect(store.status).to.equal('ready');
    expect(store.counts.error).to.equal(0);
    expect(store.dirty).to.equal(true);
    expect(seen.toast.map(({ message }) => message)).to.deep.equal([
      'This schema file was updated to match the specification. Save to keep the change.',
    ]);
    expect(await store.save()).to.deep.equal({ ok: true });
    const [{ json }] = saves;
    const fixed = toDocumentSchema({ schema: { ...SCHEMA, title: 'Data' } });
    fixed.title = 'Old';
    expect(json).to.deep.equal(fixed);
    expect(store.dirty).to.equal(false);
  });

  it('opens a document schema with an open root repaired, unsaved, and saves the fix', async () => {
    const { required, ...open } = toDocumentSchema({ schema: { ...SCHEMA, title: 'Data' } });
    open.additionalProperties = true;
    const { store, saves } = setup({ read: async () => ({ json: open, document: true }) });
    expect(await store.load()).to.equal(true);
    expect(store.counts.error).to.equal(0);
    expect(store.dirty).to.equal(true);
    await store.save();
    const [{ json }] = saves;
    expect(json.required).to.deep.equal(required);
    expect(json.additionalProperties).to.equal(false);
    expect(validateSchema({ schema: json }).schemaIssues).to.deep.equal([]);
  });

  it('opens an older data schema of a document site upgraded, unsaved, and saves it', async () => {
    const { store, saves, seen } = setup({ read: async () => ({ json: SCHEMA, document: true }) });
    expect(await store.load()).to.equal(true);
    expect(store.upgraded).to.equal('data');
    expect(store.model.document).to.equal(true);
    expect(store.counts.error).to.equal(0);
    expect(store.dirty).to.equal(true);
    expect(seen.toast).to.have.length(0);
    expect(upgradeOutline(store.model)).to.deep.equal({
      root: SCHEMA.title,
      metadata: { label: 'Metadata', fields: ['Schema name', 'Title'] },
      data: { label: 'Data', fields: ['A'] },
    });
    await store.save();
    const [{ json }] = saves;
    expect(json.properties.data.properties).to.deep.equal(SCHEMA.properties);
    expect(json.properties.metadata.$ref).to.contain('/shared/metadata/');
    expect(store.dirty).to.equal(false);
  });

  it('opens an older schema with a List root upgraded, with a List data', async () => {
    const list = {
      type: 'array',
      title: 'Colors',
      items: { type: 'object', title: 'Color', properties: { name: { type: 'string', title: 'Name' } } },
    };
    const { store, saves } = setup({ read: async () => ({ json: list, document: true }) });
    await store.load();
    expect(store.upgraded).to.equal('data');
    expect(store.dirty).to.equal(true);
    expect(upgradeOutline(store.model).data).to.deep.equal({ label: 'Colors', fields: ['Color'] });
    await store.save();
    const [{ json }] = saves;
    expect(json.properties.data).to.deep.equal({ title: 'Colors', type: 'array', items: list.items });
    expect(validateSchema({ schema: json }).schemaIssues).to.deep.equal([]);
  });

  it('opens an older schema whose root only references a component upgraded, keeping it', async () => {
    const page = {
      title: 'Page',
      $ref: '#/$defs/Page',
      type: 'object',
      $defs: {
        Page: { type: 'object', title: 'Page', properties: { name: { type: 'string', title: 'Name' } } },
      },
    };
    const { store, saves } = setup({ read: async () => ({ json: page, document: true }) });
    await store.load();
    expect(store.upgraded).to.equal('data');
    expect(store.counts.error).to.equal(0);
    expect(store.counts.warning).to.equal(0);
    expect(upgradeOutline(store.model).data).to.deep.equal({ label: 'Data', fields: ['Name'] });
    await store.save();
    const [{ json }] = saves;
    expect(json.properties.data).to.deep.equal({ title: 'Data', $ref: '#/$defs/Page' });
    expect(json.$defs).to.deep.equal(page.$defs);
    expect(validateSchema({ schema: json }).schemaIssues).to.deep.equal([]);
  });

  it('opens an older schema with draft-07 definitions upgraded, keeping them at the root', async () => {
    const definitions = {
      Offer: { type: 'object', title: 'Offer', properties: { id: { type: 'string', title: 'Id' } } },
    };
    const offers = {
      type: 'object',
      title: 'Offers',
      properties: {
        main: { $ref: '#/definitions/Offer', description: 'The main offer' },
        more: { type: 'array', title: 'More', items: { $ref: '#/definitions/Offer' } },
      },
      definitions,
    };
    const { store, saves } = setup({ read: async () => ({ json: offers, document: true }) });
    await store.load();
    expect(store.upgraded).to.equal('data');
    expect(store.counts.error).to.equal(0);
    await store.save();
    const [{ json }] = saves;
    expect(json.definitions).to.deep.equal(definitions);
    expect(json.properties.data.properties).to.deep.equal(offers.properties);
    expect(json.properties.data).to.not.have.property('definitions');
    expect(validateSchema({ schema: json }).schemaIssues.filter((i) => i.severity === 'error'))
      .to.deep.equal([]);
  });

  it('opens a schema with other metadata upgraded to the shared metadata, keeping its data', async () => {
    const data = { type: 'object', title: 'Data', properties: { title: { type: 'string', title: 'Title' } } };
    const broken = {
      type: 'object',
      title: 'Article',
      required: ['metadata', 'data'],
      properties: {
        metadata: { type: 'object', title: 'Metadata', properties: { author: { type: 'string' } } },
        data,
      },
    };
    const { store, saves } = setup({ read: async () => ({ json: broken, document: true }) });
    expect(await store.load()).to.equal(true);
    expect(store.upgraded).to.equal('broken');
    expect(store.dirty).to.equal(true);
    await store.save();
    const [{ json }] = saves;
    expect(json.properties.metadata.$ref).to.contain('/shared/metadata/');
    expect(json.properties.data.properties).to.deep.equal(data.properties);
    expect(validateSchema({ schema: json }).schemaIssues).to.deep.equal([]);
  });

  it('opens an older schema whose root is neither a Group nor a List as is', async () => {
    const text = { type: 'string', title: 'Text' };
    const { store } = setup({ read: async () => ({ json: text, document: true }) });
    await store.load();
    expect(store.upgraded).to.equal(false);
    expect(store.model.document).to.equal(undefined);
    expect(store.dirty).to.equal(false);
  });

  it('opens a document schema with the SDK\'s fixed parts as is', async () => {
    const stored = toDocumentSchema({ schema: SCHEMA });
    const { store, seen } = setup({ read: async () => ({ json: stored, document: true }) });
    await store.load();
    expect(store.upgraded).to.equal(false);
    expect(store.dirty).to.equal(false);
    expect(seen.toast).to.have.length(0);
  });

  it('dispatches commands with undo/redo and dirty tracking', async () => {
    const { store, seen } = setup();
    await store.load();
    const node = createNode('text', { title: 'B', siblingKeys: [] });
    const { ok, nodeId } = store.dispatch(insertNode, { parentId: store.model.root.id, node });
    expect(ok).to.equal(true);
    expect(store.dirty).to.equal(true);
    expect(seen.model.at(-1)).to.include({ dirty: true, canUndo: true });
    store.select(nodeId);
    expect(store.selection).to.equal(nodeId);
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
    const { store, saves, seen } = setup();
    await store.load();
    const a = store.model.root.children[0];
    store.dispatch(updateNode, { nodeId: a.id, patch: { pattern: '(' } });
    expect(store.issues.find((i) => i.code === 'sdk-invalid-pattern'))
      .to.include({ nodeId: a.id, field: 'pattern' });
    const result = await store.save();
    expect(result.ok).to.equal(false);
    expect(result.error).to.contain('1 issue');
    expect(saves).to.have.length(0);
    // Blocked, not failed: no Retry until the issue is fixed.
    expect(seen.save.at(-1)).to.deep.equal({ state: 'blocked', error: result.error });
    store.dispatch(updateNode, { nodeId: a.id, patch: { pattern: undefined } });
    expect(seen.save.at(-1)).to.deep.equal({ state: 'idle' });
  });

  it('saves, locks keys and resets dirty', async () => {
    const { store, saves, seen } = setup();
    await store.load();
    const node = createNode('text', { title: 'New', siblingKeys: [] });
    const { nodeId } = store.dispatch(insertNode, { parentId: store.model.root.id, node });
    expect((await store.save()).ok).to.equal(true);
    expect(saves[0]).to.include({ org: 'o', site: 's', name: 'page' });
    expect(saves[0].json.properties.new.title).to.equal('New');
    expect(store.dirty).to.equal(false);
    expect(seen.save.map((s) => s.state)).to.include.members(['saving', 'saved']);
    store.dispatch(updateNode, { nodeId, patch: { title: 'Renamed' } });
    expect(store.model.root.children[1].key).to.equal('new');
  });

  it('sends sc-schema-save after the first successful save only', async () => {
    let ok = false;
    const { store, rum } = setup({ save: async () => ({ ok, error: 'nope' }) });
    await store.load();
    const node = createNode('text', { title: 'New', siblingKeys: [] });
    store.dispatch(insertNode, { parentId: store.model.root.id, node });
    await store.save();
    expect(rum).to.deep.equal([]);
    ok = true;
    await store.save();
    store.dispatch(updateNode, { nodeId: store.model.root.children[1].id, patch: { title: 'B' } });
    await store.save();
    expect(rum).to.deep.equal([['sc-schema-save', '/o/s', { once: false }]]);
  });

  it('keeps saved keys locked through undo and redo', async () => {
    const { store } = setup();
    await store.load();
    const node = createNode('text', { title: 'Headline', siblingKeys: ['a'] });
    store.dispatch(insertNode, { parentId: store.model.root.id, node });
    store.dispatch(updateNode, { nodeId: store.model.root.id, patch: { title: 'Page' } });
    await store.save();
    const headline = () => findNode(store.model, node.id).node;
    store.undo();
    expect(headline()).to.include({ key: 'headline', keyLocked: true, savedKey: 'headline' });
    store.undo();
    store.redo();
    expect(headline().keyLocked).to.equal(true);
    store.dispatch(updateNode, { nodeId: node.id, patch: { title: 'Title' } });
    expect(headline().key).to.equal('headline');
  });

  it('starts a new undo step when typing goes on after a save', async () => {
    const { store } = setup();
    await store.load();
    const { id } = store.model.root;
    store.dispatch(updateNode, { nodeId: id, patch: { title: 'One' } });
    await store.save();
    store.dispatch(updateNode, { nodeId: id, patch: { title: 'Two' } });
    store.undo();
    expect(store.model.root.title).to.equal('One');
    expect(store.dirty).to.equal(false);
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
    const { nodeId } = store.dispatch(insertNode, { parentId: store.model.root.id, node: later });
    release();
    await saving;
    const byId = (id) => store.model.root.children.find((node) => node.id === id);
    expect(byId(saved.id).keyLocked).to.equal(true);
    expect(byId(nodeId).keyLocked).to.not.equal(true);
    store.dispatch(updateNode, { nodeId, patch: { title: 'Renamed' } });
    expect(byId(nodeId).key).to.equal('renamed');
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
