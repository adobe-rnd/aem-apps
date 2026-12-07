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
import {
  ELEMENTS,
  createNode,
  switchableElements,
  createRefNode,
  elementOf,
  paletteBySection,
} from '../../../../../../tools/apps/schema-editor/core/model/elements.js';

describe('schema model elements', () => {
  it('creates nodes per element', () => {
    const choice = createNode('choice', { siblingKeys: [] });
    expect(choice).to.include({
      kind: 'string', variant: 'choice', title: 'Choice', key: 'choice',
    });
    expect(choice.enum).to.deep.equal(['Option 1', 'Option 2']);
    expect(createNode('group').children).to.deep.equal([]);
    expect(createNode('list').item).to.equal(null);
    expect(createNode('text')).to.not.have.property('key');
    expect(createNode('text', { siblingKeys: ['text'] }).key).to.equal('text2');
  });

  it('maps nodes back to elements', () => {
    Object.keys(ELEMENTS).forEach((id) => {
      expect(elementOf(createNode(id))).to.equal(id);
    });
    const def = { id: 'd1', name: 'Contact', node: createNode('group', { title: 'Contact' }) };
    const ref = createRefNode(def, { siblingKeys: [] });
    expect(ref).to.include({ kind: 'ref', refDefId: 'd1', key: 'contact' });
    expect(elementOf(ref)).to.equal(null);
  });

  it('creates assets as shared schema fields', () => {
    const image = createNode('image', { siblingKeys: [] });
    expect(image).to.include({ kind: 'shared', variant: 'image', sharedVersion: '1.1.0' });
  });

  it('lets only the text elements switch, among themselves', () => {
    const ids = (id) => switchableElements(createNode(id)).map((el) => el.id);
    ['text', 'longText', 'richText'].forEach((id) => {
      expect(ids(id), id).to.deep.equal(['text', 'longText', 'richText']);
    });
    ['choice', 'date', 'integer', 'boolean', 'image', 'group'].forEach((id) => {
      expect(ids(id), id).to.deep.equal([]);
    });
    expect(switchableElements({ kind: 'ref', refDefId: 'x' })).to.deep.equal([]);
  });

  it('groups the palette by section', () => {
    const sections = paletteBySection();
    expect(sections.map((s) => s.id)).to.deep.equal(['basic', 'datetime', 'assets', 'structure']);
    const count = sections.reduce((n, s) => n + s.elements.length, 0);
    expect(count).to.equal(Object.keys(ELEMENTS).length - 1);
    expect(sections.flatMap((s) => s.elements.map((el) => el.id))).to.not.include('metadata');
  });

  it('creates unique ids', () => {
    const ids = new Set(Array.from({ length: 100 }, () => createNode('text').id));
    expect(ids.size).to.equal(100);
  });
});
