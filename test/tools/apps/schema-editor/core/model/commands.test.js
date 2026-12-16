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
  changeDataKind,
  updateDefsKeyword,
} from '../../../../../../tools/apps/schema-editor/core/model/commands.js';
import { createSchemaModel } from '../../../../../../tools/apps/schema-editor/core/model/document.js';
import { findNode } from '../../../../../../tools/apps/schema-editor/core/model/query.js';
import { lint } from '../../../../../../tools/apps/schema-editor/core/model/lint.js';
import { COMPLETE_EXAMPLE, LEGACY_DEFINITIONS } from './fixtures.js';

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

  it('keeps the key of a duplicated field without a label, with a number', () => {
    const model = load({
      type: 'object',
      $defs: { Img: { type: 'object', title: 'Img', properties: {} } },
      properties: { heroImage: { $ref: '#/$defs/Img' } },
    });
    const { model: next, nodeId } = duplicateNode(model, { nodeId: child(model, 'heroImage').id });
    expect(findNode(next, nodeId).node.key).to.equal('heroImage2');
  });

  it('duplicates saved fields as new ones, held to the rules for new fields', () => {
    const model = load({
      type: 'object',
      properties: { g: { type: 'object', title: 'G', properties: { display_value: { type: 'string' } } } },
    });
    const { model: next, nodeId } = duplicateNode(model, { nodeId: child(model, 'g').id });
    const copied = findNode(next, nodeId).node.children[0];
    expect(copied).to.not.have.any.keys('keyLocked', 'savedKey', 'savedUntitled');
    const severities = lint(next).filter((i) => i.nodeId === copied.id)
      .map((i) => `${i.code}:${i.severity}`);
    expect(severities).to.have.members(['R9-invalid-key:error', 'R4-missing-title:error']);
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

  it('saves the inferred type of a field without one on its first edit', () => {
    const model = load({ ...BASE, properties: { n: { title: 'N', properties: {} } } });
    const n = child(model, 'n');
    expect(serializeSchema(model).properties.n).to.not.have.property('type');
    const edited = updateNode(model, { nodeId: n.id, patch: { title: 'Name' } }).model;
    expect(serializeSchema(edited).properties.n.type).to.equal('object');
  });

  it('keeps a reference\'s readOnly and default when detached', () => {
    const model = load({
      ...BASE,
      $defs: { Text: { type: 'string', title: 'Text' } },
      properties: { a: { $ref: '#/$defs/Text', readOnly: true, default: 'set' } },
    });
    const detached = detachRef(model, { nodeId: child(model, 'a').id }).model;
    expect(serializeSchema(detached).properties.a).to.include({
      type: 'string', readOnly: true, default: 'set',
    });
  });

  it('saves a reference made read-only in the editor, and keeps it when detached', () => {
    const model = load({
      ...BASE,
      $defs: { Text: { type: 'string', title: 'Text' } },
      properties: { a: { $ref: '#/$defs/Text' } },
    });
    const nodeId = child(model, 'a').id;
    const edited = updateNode(model, { nodeId, patch: { readOnly: true } }).model;
    expect(serializeSchema(edited).properties.a).to.deep.equal({ $ref: '#/$defs/Text', readOnly: true });
    expect(serializeSchema(detachRef(edited, { nodeId }).model).properties.a)
      .to.include({ type: 'string', readOnly: true });
  });

  it('renames a component in references kept as-is, but not in values', () => {
    let model = load(BASE);
    const made = makeComponent(model, { nodeId: child(model, 'g').id });
    const ref = { $ref: '#/$defs/G' };
    model = load({
      ...serializeSchema(made.model),
      properties: {
        g: ref,
        sub: { $ref: '#/$defs/G/properties/x' },
        either: { title: 'Either', anyOf: [ref, { type: 'string' }] },
        map: {
          type: 'object', title: 'Map', additionalProperties: ref, default: ref,
        },
      },
    });
    const json = serializeSchema(renameDef(model, { defId: model.defs[0].id, name: 'Thing' }).model);
    expect(json.properties.either.anyOf[0]).to.deep.equal({ $ref: '#/$defs/Thing' });
    expect(json.properties.map.additionalProperties).to.deep.equal({ $ref: '#/$defs/Thing' });
    expect(json.properties.map.default).to.deep.equal(ref);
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
    expect(metadata).to.include({ kind: 'shared', variant: 'metadata' });
    expect(serializeSchema(model).properties.metadata).to.deep.equal({
      title: 'Metadata', $ref: 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0',
    });
    expect(model.root.title).to.equal('Article');
    expect(data).to.include({ kind: 'object', title: 'Data' });
    expect(data.children).to.deep.equal([]);
  });

  it('keeps the metadata as the specification defines it', () => {
    const model = blank();
    const { metadata, data } = parts(model);
    const text = () => createNode('text', { title: 'X', siblingKeys: [] });
    refuses(() => removeNode(model, { nodeId: metadata.id }), /can't be removed/);
    refuses(() => updateNode(model, { nodeId: metadata.id, patch: { title: 'Meta' } }), /defined by the specification/);
    refuses(() => changeElement(model, { nodeId: metadata.id, element: 'image' }), /defined by the specification/);
    refuses(() => insertNode(model, { parentId: metadata.id, node: text() }), /defined by the specification/);
    refuses(() => moveNode(model, { nodeId: metadata.id, parentId: data.id, index: 0 }), /can't be moved/);
    refuses(() => duplicateNode(model, { nodeId: metadata.id }), /can't be duplicated/);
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

  it('edits the schema title and the data title separately', () => {
    const titles = (model) => [model.root.title, child(model, 'data').title];
    const model = blank();
    const renamed = updateNode(model, { nodeId: model.root.id, patch: { title: 'Renamed' } });
    expect(titles(renamed.model)).to.deep.equal(['Renamed', 'Data']);
    const data = child(model, 'data');
    const products = updateNode(model, { nodeId: data.id, patch: { title: 'Products' } }).model;
    expect(titles(products)).to.deep.equal(['Article', 'Products']);
    expect(child(products, 'data').key).to.equal('data');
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

  it('updates "definitions" to "$defs" with every reference, which the SDK warning offers', () => {
    const legacy = load(LEGACY_DEFINITIONS);
    expect(lint(legacy).map((i) => [i.code, i.severity, i.nodeId, i.action])).to.deep.equal([
      ['sdk-deprecated-definitions', 'warning', legacy.root.id, 'update-defs-keyword'],
    ]);
    const { model } = updateDefsKeyword(legacy);
    const json = serializeSchema(model);
    expect(json.definitions).to.equal(undefined);
    expect(Object.keys(json.$defs)).to.deep.equal(['Address']);
    expect([json.properties.home.$ref, json.properties.work.$ref])
      .to.deep.equal(['#/$defs/Address', '#/$defs/Address']);
    expect(lint(model)).to.deep.equal([]);
    expect(updateDefsKeyword(model).model).to.equal(model);
  });

  it('updates "definitions" references in parts kept as-is, but not in values', () => {
    const ref = { $ref: '#/definitions/Address' };
    const legacy = load({
      ...LEGACY_DEFINITIONS,
      properties: {
        ...LEGACY_DEFINITIONS.properties,
        byName: {
          type: 'object', title: 'By name', additionalProperties: ref, default: ref,
        },
        either: { title: 'Either', anyOf: [ref, { type: 'string' }] },
        named: { title: 'Named', anyOf: [{ type: 'object', properties: { default: ref } }] },
      },
    });
    const json = serializeSchema(updateDefsKeyword(legacy).model);
    expect(json.properties.named.anyOf[0].properties.default).to.deep.equal({ $ref: '#/$defs/Address' });
    expect(json.properties.byName.additionalProperties).to.deep.equal({ $ref: '#/$defs/Address' });
    expect(json.properties.byName.default).to.deep.equal(ref);
    expect(json.properties.either.anyOf[0]).to.deep.equal({ $ref: '#/$defs/Address' });
    expect(JSON.stringify(json).match(/#\/definitions\//g)).to.have.length(1);
  });
});
