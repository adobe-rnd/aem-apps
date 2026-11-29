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
import { createRefNode } from '../../../../../../tools/apps/schema-editor/core/model/elements.js';
import {
  findNode, breadcrumb, cyclicDefs, wouldCreateCycle, refUsages, labelOf, crossesComponent,
} from '../../../../../../tools/apps/schema-editor/core/model/query.js';
import { COMPLETE_EXAMPLE } from './fixtures.js';

const load = (json) => parseSchema(json, { name: 'test' });
const child = (model, key, parent = model.root) => parent.children.find((c) => c.key === key);

const SCHEMA = {
  type: 'object',
  title: 'Event',
  properties: {
    name: { type: 'string', title: 'Name' },
    venue: { $ref: '#/$defs/address' },
  },
  $defs: {
    address: {
      type: 'object',
      title: 'Address',
      properties: {
        city: { type: 'string', title: 'City' },
        geo: { type: 'object', title: 'Geo', properties: { lat: { type: 'number', title: 'Lat' } } },
      },
    },
    person: {
      type: 'object',
      title: 'Person',
      properties: { email: { type: 'string', title: 'Email' } },
    },
  },
};

describe('schema model query', () => {
  it('finds nodes with pointers and breadcrumbs', () => {
    const model = load(COMPLETE_EXAMPLE);
    const links = child(model, 'links');
    const url = child(model, 'url', links.item);
    const entry = findNode(model, url.id);
    expect(entry.pointer).to.equal('/properties/links/items/properties/url');
    expect(entry.parent.id).to.equal(links.item.id);
    expect(breadcrumb(model, url.id)).to.deep.equal(['Project', 'Links', 'Link', 'URL']);
    const street = model.defs[0].node.children[0];
    expect(findNode(model, street.id).pointer).to.equal('/$defs/Address/properties/street');
    expect(breadcrumb(model, street.id)).to.deep.equal(['Address', 'Street']);
    expect(labelOf(model, child(model, 'owner'))).to.equal('Contact');
    const untitled = { name: 'article', root: { id: 'r', kind: 'object', title: '' } };
    expect(labelOf(untitled, untitled.root)).to.equal('article');
  });

  it('detects component cycles', () => {
    const model = load(COMPLETE_EXAMPLE);
    const [address, contact] = model.defs;
    expect(cyclicDefs(model)).to.have.length(0);
    expect(wouldCreateCycle(model, address.node.id, createRefNode(contact))).to.equal(true);
    expect(wouldCreateCycle(model, model.root.id, createRefNode(contact))).to.equal(false);
    expect(refUsages(model, contact.id)).to.have.length(3);
  });
});

describe('crossesComponent', () => {
  const model = parseSchema(SCHEMA, { name: 'event' });
  const def = (name) => model.defs.find((d) => d.name === name);
  const field = (name, key) => def(name).node.children.find((c) => c.key === key);
  const name = model.root.children.find((c) => c.key === 'name');

  it('is false within the schema or within one component', () => {
    expect(crossesComponent(model, name.id, model.root.id)).to.equal(false);
    const city = field('address', 'city');
    expect(crossesComponent(model, city.id, field('address', 'geo').id)).to.equal(false);
    expect(crossesComponent(model, city.id, def('address').node.id)).to.equal(false);
  });

  it('is true when a field leaves or joins a component, or moves between two', () => {
    const city = field('address', 'city');
    expect(crossesComponent(model, city.id, model.root.id)).to.equal(true);
    expect(crossesComponent(model, name.id, def('person').node.id)).to.equal(true);
    expect(crossesComponent(model, city.id, def('person').node.id)).to.equal(true);
  });
});
