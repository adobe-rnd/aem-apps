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
import { breakingChanges } from '../../../../../../tools/apps/schema-editor/core/model/compat.js';
import { createModel, createNode } from '../../../../../../tools/apps/schema-editor/core/model/elements.js';
import { insertNode, updateNode } from '../../../../../../tools/apps/schema-editor/core/model/commands.js';
import { createSchemaModel } from '../../../../../../tools/apps/schema-editor/core/model/document.js';

const load = (json) => parseSchema(json, { name: 't' });
const wrap = (props, extra = {}) => ({
  type: 'object', title: 'R', properties: props, ...extra,
});
const text = (extra = {}) => ({ type: 'string', title: 'T', ...extra });
const compare = (before, after) => breakingChanges(load(wrap(before)), load(wrap(after)))
  .map(({ code, field, where }) => ({ code, field, where }));

describe('schema model breaking changes', () => {
  it('has nothing to compare for a schema never saved', () => {
    expect(breakingChanges(null, load(wrap({ a: text() })))).to.deep.equal([]);
  });

  it('has nothing to compare for a saved schema without fields, such as a new Blank schema', () => {
    const after = load(wrap({ a: text() }, { required: ['a'] }));
    expect(breakingChanges(load(wrap({})), after)).to.deep.equal([]);
    const blank = createSchemaModel({ name: 't', title: 'T', document: true });
    const data = blank.root.children.find((child) => child.key === 'data');
    const field = createNode('text', { title: 'A', siblingKeys: [] });
    const { model } = insertNode(blank, { parentId: data.id, node: { ...field, required: true } });
    expect(breakingChanges(blank, model)).to.deep.equal([]);
  });

  it('allows safe changes', () => {
    const before = {
      a: text({ maxLength: 10 }),
      n: { type: 'integer', title: 'N', minimum: 2 },
      c: text({ enum: ['x'] }),
      d: text({ format: 'date' }),
    };
    const after = {
      a: text({ title: 'Renamed title', maxLength: 20 }),
      n: { type: 'number', title: 'N' },
      c: text({ enum: ['x', 'y'] }),
      d: text(),
      added: text(),
    };
    expect(compare(before, after)).to.deep.equal([]);
  });

  it('flags a field re-added under the same key with another type', () => {
    expect(compare({ a: text() }, { a: { type: 'boolean', title: 'A' } }))
      .to.deep.equal([{ code: 'breaking-type', field: undefined, where: 'A' }]);
  });

  it('flags removed and moved fields once, at the top-most path, one issue per parent', () => {
    const before = {
      a: text({ title: 'Alpha' }),
      g: { type: 'object', title: 'G', properties: { x: text(), y: text() } },
    };
    const after = { g2: { type: 'object', title: 'G', properties: { a: text() } } };
    expect(breakingChanges(load(wrap(before)), load(wrap(after)))
      .map(({ code, where, message }) => [code, where, message])).to.deep.equal([[
      'breaking-removed', 'Top level',
      '"Alpha" and "G" were removed, renamed or moved: content saved in them is left behind.',
    ]]);
    expect(compare({ a: text({ title: 'Alpha' }) }, {})[0].where).to.equal('Alpha');
  });

  it('flags a component swapped for another once, naming both components', () => {
    const def = (keys) => ({
      type: 'object', title: 'D', properties: Object.fromEntries(keys.map((k) => [k, text({ title: k })])),
    });
    const saved = load(wrap({ use: { $ref: '#/$defs/Old', title: 'Use' } }, {
      $defs: { Old: def(['a', 'b', 'c', 'd', 'e']), New: def(['a', 'z']) },
    }));
    const use = saved.root.children[0];
    const { id } = saved.defs.find((d) => d.name === 'New');
    const { model } = updateNode(saved, { nodeId: use.id, patch: { refDefId: id } });
    expect(breakingChanges(saved, model).map(({ code, where, message }) => [code, where, message]))
      .to.deep.equal([[
        'breaking-removed', 'Use',
        'Switched from the "Old" component to "New", which doesn\'t have "b", "c", "d" and 1 more: '
          + 'content saved in them is left behind.',
      ]]);
  });

  it('flags text made a choice and removed choices', () => {
    expect(compare({ a: text(), b: text({ enum: ['x', 'y'] }) }, {
      a: text({ enum: ['x'] }), b: text({ enum: ['x'] }),
    })).to.deep.equal([
      { code: 'breaking-choice', field: 'enum', where: 'T' },
      { code: 'breaking-choice', field: 'enum', where: 'T' },
    ]);
  });

  it('flags format changes, decimals made whole and lost rich text', () => {
    expect(compare({
      d: text({ format: 'date' }),
      n: { type: 'number', title: 'N' },
      r: text({ 'x-semantic-type': 'rich-text' }),
    }, {
      d: text({ format: 'date-time' }),
      n: { type: 'integer', title: 'N' },
      r: text(),
    }).map((i) => i.code)).to.deep.equal(['breaking-format', 'breaking-type', 'breaking-format']);
  });

  it('flags tighter limits', () => {
    expect(compare({
      a: text({ maxLength: 10 }),
      n: { type: 'number', title: 'N', minimum: 0 },
      l: { type: 'array', title: 'L', items: text() },
    }, {
      a: text({ maxLength: 5, pattern: '^x' }),
      n: { type: 'number', title: 'N', minimum: 1 },
      l: {
        type: 'array', title: 'L', items: text(), minItems: 1,
      },
    }).map((i) => i.field)).to.deep.equal(['maxLength', 'pattern', 'minimum', 'minItems']);
  });

  it('names the old and new limit in the message', () => {
    const messages = breakingChanges(
      load(wrap({ a: text({ maxLength: 200 }) })),
      load(wrap({ a: text({ minLength: 1, maxLength: 8 }) })),
    ).map((i) => i.message);
    expect(messages).to.deep.equal([
      'Minimum length set to 1 character: saved documents with shorter text become invalid.',
      'Maximum length lowered from 200 to 8 characters: saved documents with longer text become invalid.',
    ]);
  });

  it('flags fields made required and new required fields, not those of new groups', () => {
    const before = { a: text({ title: 'A' }) };
    const after = {
      a: text({ title: 'A' }),
      b: text({ title: 'B' }),
      g: {
        type: 'object', title: 'G', properties: { x: text() }, required: ['x'],
      },
    };
    expect(breakingChanges(load(wrap(before)), load(wrap(after, { required: ['a', 'b'] })))
      .map((i) => [i.code, i.where])).to.deep.equal([
      ['breaking-required', 'A'],
      ['breaking-required', 'B'],
    ]);
  });

  it('flags a change inside a component once, wherever it is used', () => {
    const defs = (title) => ({ C: { type: 'object', title: 'C', properties: { x: text({ title }) } } });
    const props = { one: { $ref: '#/$defs/C' }, many: { type: 'array', title: 'M', items: { $ref: '#/$defs/C' } } };
    const before = load(wrap(props, { $defs: defs('X') }));
    const after = load(wrap(props, {
      $defs: { C: { type: 'object', title: 'C', properties: { x: { type: 'boolean', title: 'X' } } } },
    }));
    expect(breakingChanges(before, after).map((i) => [i.code, i.where]))
      .to.deep.equal([['breaking-type', 'C › X']]);
  });

  it('flags image properties made required', () => {
    const empty = createModel({ name: 't', title: 'R' });
    const before = insertNode(empty, {
      parentId: empty.root.id, node: createNode('image', { title: 'I', siblingKeys: [] }),
    }).model;
    const after = structuredClone(before);
    after.root.children[0].requiredProperties = ['alt'];
    expect(breakingChanges(before, after).map((i) => i.code)).to.deep.equal(['breaking-required']);
  });
});
