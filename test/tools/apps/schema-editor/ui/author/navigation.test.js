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
import { beforeEach, describe, it } from 'node:test';
import { expect } from '../../expect.js';
import { parseSchema } from '../../../../../../tools/apps/schema-editor/core/model/parse.js';
import { sharedSchemaId } from '../../../../../../tools/apps/schema-editor/core/model/shared.js';
import {
  visibleRows, treeKey, cardKeyCommand, ancestorKeys, rowKey, lockedScope, outerOwner, innerOwner,
  NO_FOLDS, isFolded, withOpen, foldableKeys, allOpen,
} from '../../../../../../tools/apps/schema-editor/ui/author/navigation.js';

const SCHEMA = {
  type: 'object',
  title: 'Event',
  properties: {
    name: { type: 'string', title: 'Name' },
    venue: { $ref: '#/$defs/address' },
    host: { $ref: '#/$defs/person' },
  },
  $defs: {
    address: {
      type: 'object',
      title: 'Address',
      properties: { city: { type: 'string', title: 'City' } },
    },
    person: {
      type: 'object',
      title: 'Person',
      properties: {
        email: { type: 'string', title: 'Email' },
        home: { $ref: '#/$defs/address' },
      },
    },
    loop: {
      type: 'object',
      title: 'Loop',
      properties: { next: { $ref: '#/$defs/loop' } },
    },
  },
};

const byKey = (model, key) => model.root.children.find((c) => c.key === key);
const defNamed = (model, name) => model.defs.find((d) => d.name === name);

describe('canvas navigation', () => {
  let model;
  let city;

  beforeEach(() => {
    model = parseSchema(SCHEMA, { name: 'event' });
    [city] = defNamed(model, 'address').node.children;
  });

  it('shows a component\'s fields under every use, each with its own key', () => {
    const rows = visibleRows(model, model.root);
    const venue = byKey(model, 'venue');
    const host = byKey(model, 'host');
    const home = defNamed(model, 'person').node.children[1];
    const cityRows = rows.filter((row) => row.id === city.id);
    expect(cityRows.map((row) => row.key)).to.deep.equal([
      rowKey(venue.id, city.id),
      rowKey(rowKey(host.id, home.id), city.id),
    ]);
    expect(cityRows.map((row) => row.level)).to.deep.equal([3, 4]);
    expect(new Set(rows.map((row) => row.key)).size).to.equal(rows.length);
  });

  it('opens a component use like a container', () => {
    const venue = byKey(model, 'venue');
    const row = visibleRows(model, model.root).find((r) => r.id === venue.id);
    expect(row.container).to.equal(true);
    expect(row.expanded).to.equal(true);
  });

  it('folds component uses by default and keeps containers open', () => {
    const folds = (state) => (key, open) => isFolded(state, key, open);
    const venue = byKey(model, 'venue');
    const host = byKey(model, 'host');
    const keys = (state) => visibleRows(model, model.root, folds(state)).map((row) => row.key);
    expect(keys(NO_FOLDS)).to.deep.equal([model.root.id, byKey(model, 'name').id, venue.id, host.id]);

    const opened = withOpen(NO_FOLDS, [venue.id], true);
    expect(keys(opened)).to.include(rowKey(venue.id, city.id));
    expect(keys(opened)).to.not.include(rowKey(host.id, defNamed(model, 'person').node.children[0].id));

    const closed = withOpen(opened, [venue.id, model.root.id], false);
    expect(keys(closed)).to.deep.equal([model.root.id]);
    expect(keys(withOpen(closed, [model.root.id], true))).to.have.length(4);
  });

  it('folds every row that opens but the top with Collapse all', () => {
    const all = visibleRows(model, model.root);
    expect(foldableKeys(all)).to.include.members([byKey(model, 'venue').id, byKey(model, 'host').id]);
    expect(foldableKeys(all)).to.not.include(model.root.id);
  });

  it('tells when every row that folds is open, for the Expand all switch', () => {
    const rows = (state) => visibleRows(model, model.root, (k, open) => isFolded(state, k, open));
    const expanded = withOpen(NO_FOLDS, foldableKeys(visibleRows(model, model.root)), true);
    expect(allOpen(rows(NO_FOLDS))).to.equal(false);
    expect(allOpen(rows(expanded))).to.equal(true);
    expect(allOpen(rows(withOpen(expanded, [byKey(model, 'host').id], false)))).to.equal(false);
  });

  it('stops at a use of a component it already shows under', () => {
    const loop = defNamed(model, 'loop');
    const rows = visibleRows(model, loop.node, undefined, loop);
    expect(rows).to.have.length(2);
    expect(rows[1].container).to.equal(false);
  });

  it('opens a use of a single-field component, like a Choice, to that field', () => {
    const kinds = parseSchema({
      type: 'object',
      title: 'Dealer',
      properties: { kind: { $ref: '#/$defs/kind' } },
      $defs: { kind: { type: 'string', title: 'Kind', enum: ['retail', 'online'] } },
    }, { name: 'dealer' });
    const use = kinds.root.children[0];
    const field = defNamed(kinds, 'kind').node;
    const rows = visibleRows(kinds, kinds.root);
    const keys = [kinds.root.id, use.id, rowKey(use.id, field.id)];
    expect(rows.map((row) => row.key)).to.deep.equal(keys);
    expect(rows[2].container).to.equal(false);
  });

  it('moves between rows by key', () => {
    const rows = visibleRows(model, model.root);
    const venue = byKey(model, 'venue');
    const first = rowKey(venue.id, city.id);
    expect(treeKey(rows, venue.id, 'ArrowRight')).to.deep.equal({ focus: first });
    expect(treeKey(rows, first, 'ArrowLeft')).to.deep.equal({ focus: venue.id });
    expect(treeKey(rows, venue.id, 'ArrowLeft')).to.deep.equal({ collapse: venue.id });
  });

  it('steps over locked rows, and leaves one for its owner', () => {
    const rows = visibleRows(model, model.root);
    const skip = (row) => lockedScope(row.scope);
    const venue = byKey(model, 'venue');
    const first = rowKey(venue.id, city.id);
    const index = rows.findIndex((row) => row.key === venue.id);
    const after = rows.slice(index + 1).find((row) => !skip(row));
    expect(treeKey(rows, venue.id, 'ArrowRight', { skip })).to.equal(null);
    expect(treeKey(rows, venue.id, 'ArrowDown', { skip })).to.deep.equal({ focus: after.key });
    expect(treeKey(rows, after.key, 'ArrowUp', { skip })).to.deep.equal({ focus: venue.id });
    expect(treeKey(rows, first, 'ArrowLeft', { skip })).to.deep.equal({ focus: venue.id });
  });

  it('finds the rows to expand for a row', () => {
    const rows = visibleRows(model, model.root);
    const host = byKey(model, 'host');
    const home = defNamed(model, 'person').node.children[1];
    const nested = rowKey(rowKey(host.id, home.id), city.id);
    expect(ancestorKeys(rows, nested))
      .to.deep.equal([rowKey(host.id, home.id), host.id, model.root.id]);
  });

  it('previews component fields, owned by the outermost use', () => {
    const host = byKey(model, 'host');
    const home = defNamed(model, 'person').node.children[1];
    const homeScope = rowKey(host.id, home.id);
    expect(lockedScope('')).to.equal(false);
    expect(lockedScope(homeScope)).to.equal(true);
    expect(outerOwner(host.id)).to.equal(host.id);
    expect(outerOwner(homeScope)).to.equal(host.id);
    expect(innerOwner(homeScope)).to.equal(home.id);
  });

  it('opens an asset to its SDK fields, locked', () => {
    const withImage = parseSchema({
      type: 'object',
      properties: { hero: { $ref: sharedSchemaId('image', '1.0.0'), title: 'Hero' } },
    });
    const hero = byKey(withImage, 'hero');
    const rows = visibleRows(withImage, withImage.root);
    const fields = rows.filter((row) => row.parentKey === hero.id);
    expect(rows.find((row) => row.key === hero.id)).to.include({ container: true, expanded: true });
    expect(fields.map((row) => row.key))
      .to.deep.equal([rowKey(hero.id, `${hero.id}:src`), rowKey(hero.id, `${hero.id}:alt`)]);
    expect(fields.every((row) => lockedScope(row.scope) && outerOwner(row.scope) === hero.id))
      .to.equal(true);
  });
});

describe('card key commands', () => {
  const free = { locked: false, top: false, selected: false };
  const press = (key, mods = {}, card = {}) => (
    cardKeyCommand({ key, ...mods }, { ...free, ...card }));

  it('names the card actions a key asks for', () => {
    expect(press('Enter')).to.equal('select');
    expect(press('ArrowUp', { altKey: true })).to.equal('up');
    expect(press('ArrowDown', { altKey: true })).to.equal('down');
    expect(press('d', { metaKey: true })).to.equal('duplicate');
    expect(press('D', { ctrlKey: true })).to.equal('duplicate');
    expect(press('Delete')).to.equal('delete');
    expect(press('Backspace')).to.equal('delete');
  });

  it('leaves plain arrows and unbound keys to tree navigation', () => {
    expect(press('ArrowUp')).to.equal(null);
    expect(press('d')).to.equal(null);
    expect(press('Backspace', { metaKey: true })).to.equal(null);
  });

  it('never deletes the top card', () => {
    expect(press('Delete', {}, { top: true })).to.equal(null);
    expect(press('ArrowDown', { altKey: true }, { top: true })).to.equal('down');
  });

  it('only selects a fixed part of a document schema', () => {
    const fixed = { fixed: true };
    expect(press('Enter', {}, fixed)).to.equal('select');
    expect(press('Escape', {}, { ...fixed, selected: true })).to.equal('deselect');
    expect(press('Delete', {}, fixed)).to.equal(null);
    expect(press('d', { metaKey: true }, fixed)).to.equal(null);
    expect(press('ArrowUp', { altKey: true }, fixed)).to.equal(null);
  });

  it('only opens the component from a preview row', () => {
    const locked = { locked: true };
    expect(press('Enter', {}, locked)).to.equal('edit');
    expect(press('Delete', {}, locked)).to.equal(null);
    expect(press('d', { metaKey: true }, locked)).to.equal(null);
    expect(press('ArrowUp', { altKey: true }, locked)).to.equal(null);
  });

  it('clears a selection on Escape, even on a preview row', () => {
    expect(press('Escape')).to.equal(null);
    expect(press('Escape', {}, { selected: true })).to.equal('deselect');
    expect(press('Escape', {}, { selected: true, locked: true })).to.equal('deselect');
  });
});
