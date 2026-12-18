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
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '@adobe/da-sc-sdk';
import {
  entryLabel, humanize, outlineTree, rowFor, rowPointers,
} from '../../../../../../tools/apps/sc-studio/core/model/outline.js';

const section = {
  type: 'object',
  title: 'Section',
  properties: {
    type: { type: 'string', title: 'Type', enum: ['adventure', 'trail-alert', 'stats', 'quote'] },
    adventure: { type: 'string', title: 'Adventure' },
    alert: { type: 'string', title: 'Trail alert' },
    heading: { type: 'string', title: 'Heading' },
    quote: { type: 'string', title: 'Quote' },
  },
};
const schema = {
  type: 'object',
  title: 'Page',
  properties: {
    headline: { type: 'string', title: 'Headline' },
    tags: { type: 'array', title: 'Tags', items: { type: 'string', title: 'Tag' } },
    cta: { type: 'object', title: 'Call to action', properties: { label: { type: 'string', title: 'Label' } } },
    sections: { type: 'array', title: 'Sections', items: section },
  },
};
const data = {
  headline: 'Hi',
  tags: ['a', 'b'],
  cta: { label: 'Go' },
  sections: [
    { type: 'adventure', adventure: '/wknd-next/adventures/mont-blanc-ski-touring' },
    { type: 'trail-alert', alert: '/wknd-next/alerts/torres-del-paine', heading: 'Before you go' },
    { type: 'quote', quote: 'The wind decides.' },
    {},
  ],
};
const { model } = createEngine({ schema, document: { metadata: { schemaName: 'page' }, data } }).getState();

const flat = (node, depth = 0) => [`${'  '.repeat(depth)}${node.label}`, ...node.children.flatMap((c) => flat(c, depth + 1))];

test('outlineTree: the record\'s fields, and each section as one row named by what it holds', () => {
  assert.deepEqual(flat(outlineTree(model.root)), [
    'Page',
    '  Headline',
    '  Tags',
    '  Call to action',
    '  Sections',
    '    Adventure · Mont blanc ski touring',
    '    Trail alert · Before you go',
    '    Quote · The wind decides.',
    '    #4 Section',
  ]);
});

test('entryLabel: a referenced record by its name when known', () => {
  const [first] = model.root.children.find((c) => c.key === 'sections').items;
  const names = { '/wknd-next/adventures/mont-blanc-ski-touring': 'Skin up, ski down' };
  assert.equal(entryLabel(first, 1, { recordName: (p) => names[p] }), 'Adventure · Skin up, ski down');
  assert.equal(humanize('trail-alert'), 'Trail alert');
  assert.equal(humanize('FieldNotes'), 'Field notes');
  assert.equal(humanize(''), '');
});

test('rowFor: a pointer\'s own row, or its nearest ancestor\'s; none outside the record', () => {
  const rows = rowPointers(outlineTree(model.root));
  assert.equal(rowFor('/data/sections/1/heading', rows), '/data/sections/1', 'a section\'s field is its section');
  assert.equal(rowFor('/data/cta/label', rows), '/data/cta');
  assert.equal(rowFor('/data/tags/1', rows), '/data/tags', 'an entry of a text list is its list');
  assert.equal(rowFor('/metadata/title', rows), null);
  assert.equal(rowFor(undefined, rows), null);
});
