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
import { expect } from '../expect.js';
import { SITE, memoryRepository } from '../fixtures.js';
import {
  SchemaCatalog, summarize, filterItems, sortItems, toggleSort, parseImport, importNotice,
} from '../../../../../tools/apps/schema-editor/core/catalog.js';
import { toDocumentSchema } from '../../../../../tools/deps/da-sc-sdk/dist/index.js';

const PERSON = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Person',
  type: 'object',
  properties: {
    name: { type: 'string', title: 'Name' },
    address: { $ref: '#/$defs/Address' },
    tags: { type: 'array', title: 'Tags', items: { type: 'string', title: 'Tag' } },
  },
  $defs: {
    Address: {
      type: 'object',
      title: 'Address',
      properties: { city: { type: 'string', title: 'City' } },
    },
  },
};

describe('schema catalog', () => {
  it('summarizes fields (not components or array items) and components', () => {
    const summary = summarize(PERSON, 'person');
    expect(summary).to.include({
      title: 'Person', fields: 3, components: 1, errors: 0,
    });
  });

  it('summarizes a document schema by the fields of its data', () => {
    const document = toDocumentSchema({ schema: PERSON });
    expect(summarize(document, 'person', { document: true })).to.include({
      title: 'Person', fields: 3, components: 1, errors: 0, upgrade: false,
    });
  });

  it('summarizes an older data schema of a document site as needing an upgrade', () => {
    expect(summarize(PERSON, 'person', { document: true })).to.include({
      title: 'Person', fields: 3, errors: 0, upgrade: true,
    });
    expect(summarize(PERSON, 'person')).to.include({ upgrade: false });
  });

  it('offers no upgrade for a schema whose fields have no Group or List root', () => {
    const text = { type: 'string', title: 'Text' };
    expect(summarize(text, 'text', { document: true })).to.include({ upgrade: false });
  });

  it('summarizes a copied document schema without the errors of its old metadata', () => {
    const document = toDocumentSchema({ schema: PERSON });
    expect(summarize(document, 'people', { document: true })).to.include({ errors: 0 });
  });

  it('imports a document schema without the root rules with them', async () => {
    const repository = memoryRepository({}, { document: true });
    const catalog = new SchemaCatalog({ ...SITE, repository });
    const { required, ...open } = toDocumentSchema({ schema: PERSON });
    await catalog.create({ name: 'people', json: { ...open, additionalProperties: true } });
    expect(repository.store.people.required).to.deep.equal(required);
    expect(repository.store.people.additionalProperties).to.equal(false);
  });

  it('keeps an imported document schema as it is where upgrades are turned off', async () => {
    const repository = memoryRepository();
    const catalog = new SchemaCatalog({ ...SITE, repository });
    const document = toDocumentSchema({ schema: PERSON });
    document.properties.data.title = 'Data';
    await catalog.create({ name: 'people', json: parseImport(JSON.stringify(document)).json });
    expect(repository.store.people).to.deep.equal(document);
  });

  it('falls back to the name when the schema has no title', () => {
    expect(summarize({ type: 'object', properties: {} }, 'empty').title).to.equal('empty');
  });

  it('filters on name and title', () => {
    const items = [{ name: 'person' }, { name: 'event' }];
    const summaries = new Map([['event', { title: 'Conference' }]]);
    expect(filterItems(items, 'conf', summaries).map((i) => i.name)).to.deep.equal(['event']);
    expect(filterItems(items, 'PERS', summaries).map((i) => i.name)).to.deep.equal(['person']);
    expect(filterItems(items, '  ', summaries)).to.have.length(2);
  });

  it('sorts by last modified, title and name, either way', () => {
    const items = [
      { name: 'b', lastModified: 1 },
      { name: 'a', lastModified: 3 },
      { name: 'c', lastModified: 2 },
    ];
    const summaries = new Map([['a', { title: 'Zeta' }], ['b', { title: 'alpha' }]]);
    const names = (property, direction) => sortItems(items, { property, direction }, summaries)
      .map((i) => i.name);
    expect(sortItems(items).map((i) => i.name)).to.deep.equal(['a', 'c', 'b']);
    expect(names('modified', 'ascending')).to.deep.equal(['b', 'c', 'a']);
    expect(names('name', 'ascending')).to.deep.equal(['a', 'b', 'c']);
    expect(names('name', 'descending')).to.deep.equal(['c', 'b', 'a']);
    expect(names('title', 'ascending')).to.deep.equal(['b', 'c', 'a']);
    expect(names('title', 'descending')).to.deep.equal(['a', 'c', 'b']);
    expect(items[0].name).to.equal('b');
  });

  it('sorts names numerically and breaks ties by name', () => {
    const items = [{ name: 'item10' }, { name: 'item9' }, { name: 'b', lastModified: 5 },
      { name: 'a', lastModified: 5 }];
    expect(sortItems(items, { property: 'name', direction: 'ascending' }).map((i) => i.name))
      .to.deep.equal(['a', 'b', 'item9', 'item10']);
    expect(sortItems(items, { property: 'modified', direction: 'descending' }).map((i) => i.name))
      .to.deep.equal(['a', 'b', 'item9', 'item10']);
  });

  it('toggles a column sort descending first, then flips it', () => {
    const sort = toggleSort({ property: 'modified', direction: 'descending' }, 'name');
    expect(sort).to.deep.equal({ property: 'name', direction: 'descending' });
    expect(toggleSort(sort, 'name')).to.deep.equal({ property: 'name', direction: 'ascending' });
    expect(toggleSort({ property: 'name', direction: 'ascending' }, 'name').direction)
      .to.equal('descending');
  });

  it('parses imported JSON', () => {
    expect(parseImport('{"type":"object"}').json).to.deep.equal({ type: 'object' });
    expect(parseImport('[1]').error).to.match(/JSON object/);
    expect(parseImport('{').error).to.match(/Not valid JSON/);
  });

  it('keeps an imported document schema whole, for `create` to fit it to the site', () => {
    const data = {
      type: 'object', title: 'Book', properties: { a: { type: 'string', title: 'A' } },
    };
    const document = {
      type: 'object',
      title: 'Book',
      required: ['metadata', 'data'],
      properties: {
        metadata: {
          title: 'Metadata', $ref: 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0',
        },
        data,
      },
    };
    expect(parseImport(JSON.stringify(document)).json).to.deep.equal(document);
  });

  it('imports a file with a broken document root from its data, and rejects it without one', async () => {
    const data = { title: 'Book', type: 'object', properties: { a: { type: 'string', title: 'A' } } };
    const broken = {
      type: 'object',
      required: ['data'],
      properties: { metadata: { type: 'object' }, data },
      $defs: { Tag: { type: 'string', title: 'Tag' } },
    };
    const { json } = parseImport(JSON.stringify(broken));
    const repository = memoryRepository({}, { document: true });
    const catalog = new SchemaCatalog({ ...SITE, repository });
    expect(await catalog.create({ name: 'book', json })).to.deep.equal({ ok: true });
    const stored = toDocumentSchema({ schema: { ...data, $defs: broken.$defs } });
    stored.properties.data.title = 'Data';
    expect(repository.store.book).to.deep.equal(stored);
    const legacy = memoryRepository();
    await new SchemaCatalog({ ...SITE, repository: legacy }).create({ name: 'book', json });
    expect(legacy.store.book.properties.data).to.deep.equal(data);
    expect(legacy.store.book.properties.metadata).to.deep.equal({ type: 'object', properties: {} });

    const message = /Data doesn.t describe any fields/;
    expect(parseImport(JSON.stringify({ properties: { metadata: {} } })).error).to.match(message);
    expect(parseImport(JSON.stringify({ properties: { metadata: {}, data: 'x' } })).error)
      .to.match(message);
    expect(parseImport(JSON.stringify({ properties: { data: { name: 'x' } }, required: ['data'] }))
      .error).to.match(message);
  });

  it('parseImport tells a JSON Schema from content', () => {
    const schema = (value) => parseImport(JSON.stringify(value));
    expect(schema({ properties: { a: { type: 'string' } } }).error).to.equal(undefined);
    expect(schema({ type: ['object', 'null'] }).error).to.equal(undefined);
    expect(schema({ $defs: {} }).error).to.equal(undefined);
    expect(schema({ title: 'Event', date: '2026-01-01' }).error).to.match(/looks like content/);
    expect(schema({ type: 'event', name: 'Launch' }).error).to.match(/looks like content/);
    expect(schema({ properties: { size: 3 } }).error).to.match(/looks like content/);
  });

  it('parseImport needs an object or array root for a document site', () => {
    const schema = (value) => parseImport(JSON.stringify(value), { document: true });
    expect(schema({ type: 'array', items: { type: 'string' } }).error).to.equal(undefined);
    expect(schema({ properties: { a: { type: 'string' } } }).error).to.match(/isn.t a Group or a List/);
    expect(parseImport(JSON.stringify({ type: 'array', items: {} })).error).to.equal(undefined);
  });

  it('tells how an import fits the site: always upgraded where upgrades are on', () => {
    const document = toDocumentSchema({ schema: PERSON });
    const broken = { type: 'object', properties: { metadata: { type: 'object' }, data: PERSON } };
    const upgrade = importNotice(PERSON, { document: true });
    expect(upgrade).to.deep.include({
      variant: 'info', title: 'This schema will be upgraded to the latest specification',
    });
    expect(upgrade.outline.data.fields).to.deep.equal(['Name', 'Address', 'Tags']);
    expect(importNotice(broken, { document: true })).to.deep.include({ outline: null });
    expect(importNotice(document, { document: false })).to.deep.include({
      variant: 'warning', title: 'Schema upgrades are turned off for this site',
    });
    expect(importNotice(document, { document: false }).done).to.equal(undefined);
    expect(importNotice(document, { document: true })).to.equal(null);
    expect(importNotice(PERSON, { document: false })).to.equal(null);
  });

  it('keeps same-document refs to the root pointing at the fields across layouts', async () => {
    const tree = {
      type: 'object',
      title: 'Node',
      properties: {
        name: { type: 'string', title: 'Name' },
        alias: { $ref: '#/properties/name' },
        children: { type: 'array', title: 'Children', items: { $ref: '#' } },
        address: { $ref: '#/$defs/Address' },
      },
      $defs: PERSON.$defs,
    };
    const repository = memoryRepository({}, { document: true });
    const catalog = new SchemaCatalog({ ...SITE, repository });
    await catalog.create({ name: 'tree', json: tree });
    const { properties } = repository.store.tree.properties.data;
    expect(properties.alias.$ref).to.equal('#/properties/data/properties/name');
    expect(properties.children.items.$ref).to.equal('#/properties/data');
    expect(properties.address.$ref).to.equal('#/$defs/Address');

    const legacy = memoryRepository();
    await new SchemaCatalog({ ...SITE, repository: legacy })
      .create({ name: 'tree', json: repository.store.tree });
    expect(legacy.store.tree).to.deep.equal(repository.store.tree);
  });

  it('creates a blank schema with the given title', async () => {
    const repository = memoryRepository();
    const catalog = new SchemaCatalog({ ...SITE, repository });
    expect(await catalog.create({ name: 'faq', title: 'FAQ' })).to.deep.equal({ ok: true });
    expect(repository.store.faq).to.include({ title: 'FAQ', type: 'object' });
    expect(repository.store.faq.$schema).to.match(/2020-12/);
  });

  it('creates a schema from imported JSON', async () => {
    const repository = memoryRepository();
    const catalog = new SchemaCatalog({ ...SITE, repository });
    await catalog.create({ name: 'person', json: PERSON });
    expect(repository.store.person.properties.name).to.deep.include({ type: 'string', title: 'Name' });
    expect(repository.store.person.$defs.Address).to.not.equal(undefined);
  });

  it('duplicates, summarizes and deletes', async () => {
    const repository = memoryRepository({ person: PERSON });
    const catalog = new SchemaCatalog({ ...SITE, repository });
    expect(await catalog.duplicate({ from: 'person', name: 'person-copy' })).to.deep.equal({ ok: true });
    expect(repository.store['person-copy']).to.deep.equal(PERSON);

    const { summary } = await catalog.summary({ name: 'person' });
    expect(summary.fields).to.equal(3);

    await catalog.remove({ name: 'person' });
    expect(repository.store.person).to.equal(undefined);
    expect((await catalog.summary({ name: 'person' })).error).to.equal('Not found');
  });

  it('remembers the title of each schema version it summarizes', async () => {
    const remembered = new Map();
    const keyOf = ({
      org, site, name, lastModified,
    }) => `${org}/${site}/${name}@${lastModified}`;
    const titles = {
      get: (item) => remembered.get(keyOf(item)),
      set: (item, title) => remembered.set(keyOf(item), title),
      keepOnly: (site, names) => { titles.kept = [site, names]; },
    };
    const catalog = new SchemaCatalog({
      ...SITE, repository: memoryRepository({ person: PERSON }), titles,
    });
    expect(catalog.cachedTitle({ name: 'person', lastModified: 1 })).to.equal(undefined);
    await catalog.summary({ name: 'person', lastModified: 1 });
    expect(catalog.cachedTitle({ name: 'person', lastModified: 1 })).to.equal('Person');
    expect(catalog.cachedTitle({ name: 'person', lastModified: 2 })).to.equal(undefined);
    await catalog.summary({ name: 'missing', lastModified: 1 });
    expect(catalog.cachedTitle({ name: 'missing', lastModified: 1 })).to.equal(undefined);
    catalog.forgetTitlesExcept([{ name: 'person' }]);
    expect(titles.kept).to.deep.equal([SITE, ['person']]);
  });

  it('creates or duplicates no schema over a stored one, even one not listed yet', async () => {
    const repository = memoryRepository({ person: PERSON, faq: PERSON });
    const catalog = new SchemaCatalog({ ...SITE, repository });
    const taken = (name) => ({ ok: false, nameTaken: true, error: `A schema named "${name}" already exists.` });
    expect(await catalog.create({ name: 'faq', title: 'FAQ' })).to.deep.equal(taken('faq'));
    expect(await catalog.duplicate({ from: 'person', name: 'faq' })).to.deep.equal(taken('faq'));
    expect(repository.store.faq).to.deep.equal(PERSON);
  });

  it('creates no schema when the stored-name check fails', async () => {
    const repository = memoryRepository();
    repository.exists = async () => ({ error: 'The site is busy. Try again in a minute.' });
    const catalog = new SchemaCatalog({ ...SITE, repository });
    expect(await catalog.create({ name: 'new', title: 'New' }))
      .to.deep.equal({ ok: false, error: 'The site is busy. Try again in a minute.' });
    expect(repository.store.new).to.equal(undefined);
  });

  it('duplicates no schema when the stored-name check fails', async () => {
    const repository = memoryRepository({ person: PERSON });
    repository.exists = async () => ({ error: 'The site is busy. Try again in a minute.' });
    const catalog = new SchemaCatalog({ ...SITE, repository });
    expect(await catalog.duplicate({ from: 'person', name: 'new' }))
      .to.deep.equal({ ok: false, error: 'The site is busy. Try again in a minute.' });
    expect(repository.store.new).to.equal(undefined);
  });

  it('duplicates on a document site as a document schema, or as is when it can\'t be upgraded', async () => {
    const untyped = { title: 'Loose', properties: { name: { type: 'string' } } };
    const base = memoryRepository({ person: PERSON, loose: untyped });
    const repository = {
      ...base,
      read: async (args) => ({ ...(await base.read(args)), document: true }),
    };
    const catalog = new SchemaCatalog({ ...SITE, repository });
    await catalog.duplicate({ from: 'person', name: 'person-copy' });
    expect(repository.store['person-copy'].properties.data.properties.name).to.not.equal(undefined);
    await catalog.duplicate({ from: 'loose', name: 'loose-copy' });
    expect(repository.store['loose-copy']).to.deep.equal(untyped);
  });

  it('gives the ping message and writes nothing where the site\'s storage is unknown', async () => {
    const unknown = {
      error: 'The storage of this site is not known. Try again later. Your changes are not saved.',
      storageUnknown: true,
    };
    const calls = [];
    const failed = (name, result) => async () => { calls.push(name); return { ...result }; };
    const repository = {
      list: failed('list', unknown),
      read: failed('read', unknown),
      save: failed('save', { ok: false, ...unknown }),
      remove: failed('remove', { ok: false, ...unknown }),
      exists: failed('exists', unknown),
      layout: failed('layout', unknown),
    };
    const catalog = new SchemaCatalog({ ...SITE, repository });
    expect(await catalog.list()).to.deep.equal(unknown);
    const notSaved = { ok: false, error: unknown.error };
    expect(await catalog.create({ name: 'a', title: 'A' })).to.deep.equal(notSaved);
    expect(await catalog.duplicate({ from: 'person', name: 'b' })).to.deep.equal(notSaved);
    expect(await catalog.remove({ name: 'person' })).to.deep.equal(notSaved);
    expect(calls).to.deep.equal(['list', 'exists', 'exists', 'remove']);
  });
});
