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
import { expect } from '../../expect.js';
import { parseSchema } from '../../../../../../tools/apps/schema-editor/core/model/parse.js';
import { serializeSchema } from '../../../../../../tools/apps/schema-editor/core/model/serialize.js';
import { createNode, createRefNode } from '../../../../../../tools/apps/schema-editor/core/model/elements.js';
import {
  CommandError,
  insertNode,
  moveNode,
  removeNode,
  duplicateNode,
  updateNode,
  changeElement,
  addDef,
  renameDef,
  deleteDef,
  detachRef,
  makeComponent,
  lockKeys,
  replaceSchema,
  changeDataKind,
} from '../../../../../../tools/apps/schema-editor/core/model/commands.js';
import { createSchemaModel } from '../../../../../../tools/apps/schema-editor/core/model/document.js';
import { findNode } from '../../../../../../tools/apps/schema-editor/core/model/query.js';
import { COMPLETE_EXAMPLE } from './fixtures.js';

const load = (json) => parseSchema(json, { name: 'test' });
const child = (model, key, parent = model.root) => parent.children.find((c) => c.key === key);

const BASE = {
  type: 'object',
  title: 'Root',
  required: ['a'],
  properties: {
    a: {
      type: 'string', title: 'A', maxLength: 5, default: 'hi',
    },
    b: { type: 'integer', title: 'B', minimum: 1 },
    g: { type: 'object', title: 'G', properties: { x: { type: 'string', title: 'X' } } },
    l: { type: 'array', title: 'L', items: { type: 'string', title: 'Item' } },
  },
};

describe('schema model commands', () => {
  it('inserts with unique keys and never mutates the input', () => {
    const model = load(BASE);
    const before = JSON.stringify(model);
    const { model: next, nodeId } = insertNode(model, { parentId: model.root.id, index: 1, node: createNode('text', { title: 'A' }) });
    expect(JSON.stringify(model)).to.equal(before);
    expect(next.root.children.map((c) => c.key)).to.deep.equal(['a', 'a2', 'b', 'g', 'l']);
    expect(findNode(next, nodeId).node.key).to.equal('a2');
    expect(next.defs).to.equal(model.defs);
    expect(next.root.children[3]).to.equal(model.root.children[2]);
  });

  it('fills an empty list slot and refuses a filled one', () => {
    let model = load(BASE);
    const l = child(model, 'l');
    expect(() => insertNode(model, { parentId: l.id, node: createNode('text') }))
      .to.throw(CommandError);
    model = removeNode(model, { nodeId: l.item.id }).model;
    model = insertNode(model, { parentId: l.id, node: { ...createNode('text', { siblingKeys: [] }), required: true } }).model;
    const { item } = child(model, 'l');
    expect(item).to.not.have.any.keys('key', 'required');

    const date = createNode('date');
    model = insertNode(model, { parentId: l.id, node: date, replace: true }).model;
    expect(child(model, 'l').item.id).to.equal(date.id);
  });

  it('moves within and across parents', () => {
    let model = load(BASE);
    const a = child(model, 'a');
    model = moveNode(model, { nodeId: a.id, parentId: model.root.id, index: 3 }).model;
    expect(model.root.children.map((c) => c.key)).to.deep.equal(['b', 'g', 'a', 'l']);
    const g = child(model, 'g');
    model = moveNode(model, { nodeId: a.id, parentId: g.id, index: 0 }).model;
    expect(child(model, 'g').children.map((c) => c.key)).to.deep.equal(['a', 'x']);
    expect(serializeSchema(model).properties.g.required).to.deep.equal(['a']);
    expect(() => moveNode(model, { nodeId: g.id, parentId: g.id, index: 0 }))
      .to.throw(CommandError);
  });

  it('re-keys moved nodes that collide', () => {
    let model = load(BASE);
    const g = child(model, 'g');
    model = insertNode(model, { parentId: g.id, node: createNode('text', { title: 'A', siblingKeys: ['x'] }) }).model;
    const inner = child(model, 'a', child(model, 'g'));
    model = moveNode(model, { nodeId: inner.id, parentId: model.root.id, index: 0 }).model;
    expect(model.root.children[0].key).to.equal('a2');
  });

  it('never moves fields into or out of a component', () => {
    const model = load(COMPLETE_EXAMPLE);
    const [address] = model.defs;
    const street = address.node.children[0];
    expect(() => moveNode(model, { nodeId: street.id, parentId: model.root.id, index: 0 }))
      .to.throw(CommandError);
    const title = model.root.children[0];
    expect(() => moveNode(model, { nodeId: title.id, parentId: address.node.id, index: 0 }))
      .to.throw(CommandError);
    const moved = moveNode(model, { nodeId: street.id, parentId: address.node.id, index: 9 }).model;
    expect(moved.defs[0].node.children.at(-1).id).to.equal(street.id);
  });

  it('duplicates with new ids and keys', () => {
    const model = load(BASE);
    const g = child(model, 'g');
    const { model: next, nodeId } = duplicateNode(model, { nodeId: g.id });
    const copy = findNode(next, nodeId).node;
    expect(copy.key).to.equal('g2');
    expect(copy.children[0].id).to.not.equal(g.children[0].id);
    expect(next.root.children[3].id).to.equal(nodeId);
  });

  it('syncs keys with titles until locked or edited', () => {
    const base = load(BASE);
    let { model } = insertNode(base, { parentId: base.root.id, node: createNode('text', { siblingKeys: [] }) });
    const { id } = model.root.children.at(-1);
    model = updateNode(model, { nodeId: id, patch: { title: 'Publish date' } }).model;
    expect(findNode(model, id).node.key).to.equal('publishDate');
    model = updateNode(model, { nodeId: id, patch: { key: 'pub' } }).model;
    model = updateNode(model, { nodeId: id, patch: { title: 'Other' } }).model;
    expect(findNode(model, id).node).to.include({ key: 'pub', keyManual: true });
    const a = child(model, 'a');
    model = updateNode(model, { nodeId: a.id, patch: { title: 'Alpha', description: undefined } }).model;
    expect(child(model, 'a').title).to.equal('Alpha');
  });

  it('refuses a key a sibling already uses', () => {
    const model = load(BASE);
    const b = child(model, 'b');
    expect(() => updateNode(model, { nodeId: b.id, patch: { key: 'a' } }))
      .to.throw(CommandError, 'Another field already uses "a".');
    expect(updateNode(model, { nodeId: b.id, patch: { key: 'b' } }).model.root.children[1].key).to.equal('b');
  });

  it('clears a default that is no longer a choice', () => {
    let model = load({
      type: 'object',
      title: 'R',
      properties: {
        s: {
          type: 'string', title: 'S', enum: ['x', 'y'], default: 'y',
        },
      },
    });
    const s = child(model, 's');
    model = updateNode(model, { nodeId: s.id, patch: { enum: ['x'] } }).model;
    expect(child(model, 's')).to.not.have.property('default');
  });

  it('switches between the text elements only', () => {
    let model = load(BASE);
    const a = child(model, 'a');
    model = changeElement(model, { nodeId: a.id, element: 'longText' }).model;
    expect(child(model, 'a')).to.include({
      variant: 'long-text', maxLength: 5, default: 'hi', required: true,
    });
    model = changeElement(model, { nodeId: a.id, element: 'richText' }).model;
    expect(child(model, 'a')).to.include({
      variant: 'rich-text', maxLength: 5, default: 'hi', required: true,
    });
    expect(() => changeElement(model, { nodeId: a.id, element: 'date' })).to.throw(CommandError);
    expect(() => changeElement(model, { nodeId: a.id, element: 'choice' })).to.throw(CommandError);
    const b = child(model, 'b');
    expect(() => changeElement(model, { nodeId: b.id, element: 'text' })).to.throw(CommandError);
    expect(() => changeElement(model, { nodeId: model.root.id, element: 'text' }))
      .to.throw(CommandError);
  });

  it('makes, detaches, renames and deletes components', () => {
    let model = load(BASE);
    const g = child(model, 'g');
    const made = makeComponent(model, { nodeId: g.id });
    model = made.model;
    expect(child(model, 'g')).to.include({ kind: 'ref', key: 'g', refDefId: made.defId });
    expect(serializeSchema(model).properties.g).to.deep.equal({ $ref: '#/$defs/G' });
    expect(serializeSchema(model).$defs.G.properties.x.title).to.equal('X');

    model = renameDef(model, { defId: made.defId, name: 'Thing' }).model;
    expect(serializeSchema(model).properties.g.$ref).to.equal('#/$defs/Thing');
    expect(() => renameDef(model, { defId: made.defId, name: '' })).to.throw(CommandError);

    model = updateNode(model, { nodeId: g.id, patch: { title: 'Override' } }).model;
    const detached = detachRef(model, { nodeId: g.id }).model;
    expect(child(detached, 'g')).to.include({ kind: 'object', title: 'Override', key: 'g' });

    model = deleteDef(model, { defId: made.defId }).model;
    expect(model.defs).to.have.length(0);
    expect(child(model, 'g').kind).to.equal('object');
  });

  it('adds components and rejects cycles', () => {
    let model = load(BASE);
    const added = addDef(model, { name: 'Card' });
    model = added.model;
    const def = model.defs[0];
    const ref = createRefNode(def, { siblingKeys: [] });
    expect(() => insertNode(model, { parentId: def.node.id, node: ref })).to.throw(CommandError);
    expect(() => addDef(model, { name: 'Card' })).to.throw(CommandError);
  });
});

describe('lockKeys', () => {
  it('locks every key and shares untouched nodes', () => {
    const model = parseSchema({ type: 'object', title: 'R', properties: {} });
    const node = createNode('text', { title: 'A', siblingKeys: [] });
    const { model: m1 } = insertNode(model, { parentId: model.root.id, node });
    expect(m1.root.children[0].keyLocked).to.not.equal(true);
    const locked = lockKeys(m1);
    expect(locked.root.children[0].keyLocked).to.equal(true);
    expect(lockKeys(locked).root).to.equal(locked.root);
  });
});

describe('replaceSchema', () => {
  const SOURCE = {
    type: 'object',
    title: 'Person',
    properties: {
      name: { type: 'string', title: 'Name' },
      home: { $ref: '#/$defs/Address' },
      tags: { type: 'array', title: 'Tags', items: { type: 'string', title: 'Tag' } },
    },
    $defs: {
      Address: { type: 'object', title: 'Address', properties: { city: { type: 'string', title: 'City' } } },
    },
  };
  const edited = (change) => {
    const json = structuredClone(SOURCE);
    change(json);
    return json;
  };
  const open = () => {
    const model = parseSchema(SOURCE);
    const node = createNode('text', { title: 'Draft', siblingKeys: ['name', 'home', 'tags'] });
    return insertNode(model, { parentId: model.root.id, node }).model;
  };
  const byKey = (model, key) => model.root.children.find((node) => node.key === key);

  it('keeps the identity and key locks of what stays, so selections survive', () => {
    const model = open();
    const draftKey = model.root.children[3].key;
    const { model: next, label, coalesceKey } = replaceSchema(model, {
      json: edited((json) => {
        json.properties.name.title = 'Full name';
        json.properties[draftKey] = { type: 'string', title: 'Draft' };
        json.properties.born = { type: 'string', format: 'date', title: 'Born' };
        json.$defs.Address.properties.zip = { type: 'string', title: 'Zip' };
      }),
    });
    expect([label, coalesceKey]).to.deep.equal(['Edit JSON', 'schema-json']);
    expect(next.root.id).to.equal(model.root.id);
    expect(byKey(next, 'name')).to.include({ id: byKey(model, 'name').id, title: 'Full name', keyLocked: true });
    expect(byKey(next, 'tags').item.id).to.equal(byKey(model, 'tags').item.id);
    expect(byKey(next, draftKey)).to.include({ id: byKey(model, draftKey).id, keyLocked: false });
    expect(byKey(next, 'born')).to.include({ keyLocked: false, keyManual: true });
    const [address] = next.defs;
    expect(address.id).to.equal(model.defs[0].id);
    expect(address.node.children[0].id).to.equal(model.defs[0].node.children[0].id);
    expect(byKey(next, 'home').refDefId).to.equal(address.id);
  });

  it('gives a renamed field or component a new identity', () => {
    const model = open();
    const { model: next } = replaceSchema(model, {
      json: edited((json) => {
        json.properties.fullName = json.properties.name;
        delete json.properties.name;
        json.$defs.Place = json.$defs.Address;
        delete json.$defs.Address;
        json.properties.home.$ref = '#/$defs/Place';
      }),
    });
    expect(byKey(next, 'fullName')).to.include({ keyLocked: false });
    expect(byKey(next, 'fullName').id).to.not.equal(byKey(model, 'name').id);
    expect(next.defs[0].id).to.not.equal(model.defs[0].id);
    expect(byKey(next, 'home').refDefId).to.equal(next.defs[0].id);
  });

  it('keeps a field that changes kind, but none of its old contents', () => {
    const model = open();
    const { model: next } = replaceSchema(model, {
      json: edited((json) => {
        json.properties.tags = { type: 'object', title: 'Tags', properties: { Tag: { type: 'string' } } };
      }),
    });
    const before = byKey(model, 'tags');
    const after = byKey(next, 'tags');
    expect(after).to.include({ id: before.id, kind: 'object', keyLocked: true });
    expect(after.children[0].id).to.not.equal(before.item.id);
  });

  it('is no edit when the JSON says the same', () => {
    const model = parseSchema(SOURCE);
    expect(replaceSchema(model, { json: structuredClone(SOURCE) }).model).to.equal(model);
  });
});

describe('document schema commands (Helix 6)', () => {
  const blank = () => createSchemaModel({ name: 'article', title: 'Article', document: true });
  const parts = (model) => ({
    metadata: child(model, 'metadata'),
    data: child(model, 'data'),
  });
  const refuses = (fn, message) => expect(fn).to.throw(CommandError, message);

  it('starts a new schema with the metadata and an empty data', () => {
    const model = blank();
    expect(model.document).to.equal(true);
    expect(model.root.children.map((c) => c.key)).to.deep.equal(['metadata', 'data']);
    const { metadata, data } = parts(model);
    expect(metadata.children.map((c) => c.key)).to.deep.equal(['schemaName', 'title']);
    expect(serializeSchema(model).properties.metadata.properties.schemaName.enum)
      .to.deep.equal(['article']);
    expect(data).to.include({ kind: 'object', title: 'Article' });
    expect(data.children).to.deep.equal([]);
  });

  it('keeps the metadata as Adobe defines it', () => {
    const model = blank();
    const { metadata, data } = parts(model);
    const [schemaName] = metadata.children;
    const text = () => createNode('text', { title: 'X', siblingKeys: [] });
    refuses(() => removeNode(model, { nodeId: metadata.id }), /can't be removed/);
    refuses(() => removeNode(model, { nodeId: schemaName.id }), /defined by Adobe/);
    refuses(() => updateNode(model, { nodeId: metadata.id, patch: { title: 'Meta' } }), /defined by Adobe/);
    refuses(() => updateNode(model, { nodeId: schemaName.id, patch: { key: 'name' } }), /defined by Adobe/);
    refuses(() => changeElement(model, { nodeId: metadata.children[1].id, element: 'longtext' }), /defined by Adobe/);
    refuses(() => insertNode(model, { parentId: metadata.id, node: text() }), /defined by Adobe/);
    refuses(() => moveNode(model, { nodeId: schemaName.id, parentId: data.id, index: 0 }), /defined by Adobe/);
    refuses(() => moveNode(model, { nodeId: metadata.id, parentId: model.root.id, index: 2 }), /can't be moved/);
    refuses(() => duplicateNode(model, { nodeId: schemaName.id }), /defined by Adobe/);
  });

  it('keeps data and the top fixed, but its fields editable', () => {
    const model = blank();
    const { data } = parts(model);
    const text = () => createNode('text', { title: 'Lead', siblingKeys: [] });
    refuses(() => insertNode(model, { parentId: model.root.id, node: text() }), /inside "data"/);
    refuses(() => removeNode(model, { nodeId: data.id }), /can't be removed/);
    refuses(() => moveNode(model, { nodeId: data.id, parentId: model.root.id, index: 0 }), /can't be moved/);
    refuses(() => duplicateNode(model, { nodeId: data.id }), /can't be duplicated/);
    refuses(() => makeComponent(model, { nodeId: data.id, name: 'Data' }), /can't be made reusable/);
    refuses(() => updateNode(model, { nodeId: data.id, patch: { key: 'content' } }), /key is fixed/);

    const titled = updateNode(model, { nodeId: data.id, patch: { title: 'Story' } }).model;
    expect(child(titled, 'data').title).to.equal('Story');
    const { model: next, nodeId } = insertNode(model, { parentId: data.id, node: text() });
    expect(child(next, 'lead', child(next, 'data')).id).to.equal(nodeId);
    expect(removeNode(next, { nodeId }).model.root.children.map((c) => c.key))
      .to.deep.equal(['metadata', 'data']);
  });

  it('keeps the schema title and the data title the same, in one undo step', () => {
    const titles = (model) => [model.root.title, child(model, 'data').title];
    const model = blank();
    const renamed = updateNode(model, { nodeId: model.root.id, patch: { title: 'Renamed' } });
    expect(titles(renamed.model)).to.deep.equal(['Renamed', 'Renamed']);
    const data = child(model, 'data');
    const products = updateNode(model, { nodeId: data.id, patch: { title: 'Products' } }).model;
    expect(titles(products)).to.deep.equal(['Products', 'Products']);
    expect(child(products, 'data').key).to.equal('data');
    const untitled = updateNode(products, { nodeId: data.id, patch: { title: undefined } }).model;
    expect(serializeSchema(untitled)).to.not.have.property('title');
    expect(serializeSchema(untitled).properties.data).to.not.have.property('title');
  });

  it('switches data between a Group and a List of entries, keeping its fields', () => {
    const model = blank();
    const lead = createNode('text', { title: 'Lead', siblingKeys: [] });
    const filled = insertNode(model, { parentId: child(model, 'data').id, node: lead }).model;
    const list = changeDataKind(filled, { kind: 'array' }).model;
    const data = child(list, 'data');
    expect(data).to.include({ kind: 'array', key: 'data', id: child(filled, 'data').id });
    expect(data.item.children.map((c) => c.key)).to.deep.equal(['lead']);
    expect(serializeSchema(list).properties.data.items.properties.lead).to.deep.include({ type: 'string' });

    const group = changeDataKind(list, { kind: 'object' }).model;
    expect(child(group, 'data').children.map((c) => c.key)).to.deep.equal(['lead']);
    expect(serializeSchema(group)).to.deep.equal(serializeSchema(filled));
    expect(() => changeDataKind(load(BASE), { kind: 'array' })).to.throw(CommandError);
  });

  it('keeps the document flag through a Code page edit', () => {
    const model = blank();
    const json = serializeSchema(model);
    json.properties.data.properties.lead = { type: 'string', title: 'Lead' };
    const { model: next } = replaceSchema(model, { json });
    expect(next.document).to.equal(true);
    expect(() => removeNode(next, { nodeId: child(next, 'data').id })).to.throw(CommandError);
  });
});
