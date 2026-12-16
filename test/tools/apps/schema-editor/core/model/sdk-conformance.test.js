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
// End to end: schemas built with the editor's commands must be exactly the JSON Schema we
// expect, pass the real SC SDK, and behave in it the way the editor says they do. The SDK is
// the only judge of what is valid; these tests never re-check its rules.

import { describe, it } from 'node:test';
import {
  validateSchema, validateData, createEngine, convertJsonToHtml, convertHtmlToJson, getSharedSchema,
} from '@adobe/da-sc-sdk';
import { expect } from '../../expect.js';
import { editor, sdkView, newDocumentErrors } from './conformance.js';
import { COMPLETE_EXAMPLE } from './fixtures.js';
import { ELEMENTS, createModel, createNode } from '../../../../../../tools/apps/schema-editor/core/model/elements.js';
import {
  CommandError, changeElement, deleteDef, detachRef, duplicateNode, insertNode, makeComponent,
  moveNode, removeNode, renameDef, updateNode,
} from '../../../../../../tools/apps/schema-editor/core/model/commands.js';
import {
  getNode, isDescendant, siblingKeys, walk,
} from '../../../../../../tools/apps/schema-editor/core/model/query.js';
import { parseSchema } from '../../../../../../tools/apps/schema-editor/core/model/parse.js';
import { serializeSchema } from '../../../../../../tools/apps/schema-editor/core/model/serialize.js';
import { lint } from '../../../../../../tools/apps/schema-editor/core/model/lint.js';
import { checkValue } from '../../../../../../tools/apps/schema-editor/core/model/sdk.js';
import { sharedSchemaId } from '../../../../../../tools/apps/schema-editor/core/model/shared.js';
import { SchemaStore } from '../../../../../../tools/apps/schema-editor/core/session/store.js';

const PATTERNS = {
  slug: '^[a-z0-9]+(-[a-z0-9]+)*$',
  url: '^https?://',
  email: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$',
  digits: '^[0-9]+$',
};
// A new document may only miss what the author has to fill in.
const NEW_DOCUMENT_KEYWORDS = ['required', 'minItems'];

const IMAGE = sharedSchemaId('image', '1.1.0');
const FILE = sharedSchemaId('file', '1.1.0');
const IMAGE_V1 = sharedSchemaId('image', '1.0.0');
const SHARED_BASE = 'https://headless.adobe.net/schemas/shared';

const errorsOf = (model) => lint(model).filter((i) => i.severity === 'error');

/**
 * The SDK's verdict without its warnings: these fixtures are data schemas, which the SDK only
 * warns about (missing-document-schema).
 */
const sdkErrors = ({ schemaIssues, ...result }) => ({
  ...result, schemaIssues: schemaIssues.filter(({ severity }) => severity === 'error'),
});

/** Asserts the model saves (no errors) and the SDK accepts its JSON; returns it. */
function expectConformant(model, label = 'schema') {
  expect(errorsOf(model).map((i) => `${i.schemaPath} ${i.code}`), `${label}: lint`).to.deep.equal([]);
  const schema = serializeSchema(model);
  expect(sdkErrors(validateSchema({ schema })), `${label}: SDK`)
    .to.deep.equal({ valid: true, schemaIssues: [] });
  const keywords = Object.values(newDocumentErrors(schema));
  expect(keywords.filter((k) => !NEW_DOCUMENT_KEYWORDS.includes(k)), `${label}: new document`)
    .to.deep.equal([]);
  return schema;
}

function buildEvent() {
  const e = editor({ name: 'event', title: 'Event' });
  const { root } = e;
  e.add(root, 'text', {
    title: 'Full name', description: 'As printed on the badge.', required: true, minLength: 2, maxLength: 80,
  });
  e.add(root, 'text', { title: 'Slug', pattern: PATTERNS.slug, default: 'my-event' });
  e.add(root, 'longText', { title: 'Abstract', maxLength: 500 });
  e.add(root, 'richText', { title: 'Body', maxLength: 2000, default: '<p>Welcome</p>' });
  e.add(root, 'choice', { title: 'Level', enum: ['Beginner', 'Expert'], default: 'Beginner' });
  e.add(root, 'integer', {
    title: 'Seats', minimum: 1, maximum: 500, default: 50,
  });
  e.add(root, 'number', { title: 'Price', minimum: 0 });
  e.add(root, 'boolean', { title: 'Published', readOnly: true });
  e.add(root, 'date', { title: 'Date', required: true });
  e.add(root, 'time', { title: 'Doors open', default: '09:30' });
  e.add(root, 'dateTime', { title: 'Starts at', default: '2026-03-01T09:00:00Z' });
  const venue = e.add(root, 'group', { title: 'Venue', description: 'Where it happens.' });
  e.add(venue, 'text', { title: 'City', required: true });
  e.add(venue, 'text', { title: 'Postal code', pattern: PATTERNS.digits });
  const tags = e.add(root, 'list', { title: 'Tags', minItems: 2, maxItems: 5 });
  e.add(tags, 'text', { title: 'Tag', maxLength: 20 });
  const speakers = e.add(root, 'list', { title: 'Speakers', required: true });
  const speaker = e.add(speakers, 'group', { title: 'Speaker' });
  e.add(speaker, 'text', { title: 'Name', required: true });
  e.add(speaker, 'text', { title: 'Email', pattern: PATTERNS.email });
  e.add(speaker, 'text', { title: 'Website', pattern: PATTERNS.url });
  const schedule = e.add(root, 'list', { title: 'Schedule' });
  const day = e.add(schedule, 'list', { title: 'Day', maxItems: 8 });
  e.add(day, 'time', { title: 'Slot' });
  return e;
}

const EVENT_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  title: 'Event',
  required: ['fullName', 'date', 'speakers'],
  properties: {
    fullName: {
      type: 'string', title: 'Full name', description: 'As printed on the badge.', minLength: 2, maxLength: 80,
    },
    slug: {
      type: 'string', title: 'Slug', pattern: PATTERNS.slug, default: 'my-event',
    },
    abstract: {
      type: 'string', title: 'Abstract', 'x-semantic-type': 'long-text', maxLength: 500,
    },
    body: {
      type: 'string', title: 'Body', 'x-semantic-type': 'rich-text', maxLength: 2000, default: '<p>Welcome</p>',
    },
    level: {
      type: 'string', title: 'Level', enum: ['Beginner', 'Expert'], default: 'Beginner',
    },
    seats: {
      type: 'integer', title: 'Seats', minimum: 1, maximum: 500, default: 50,
    },
    price: { type: 'number', title: 'Price', minimum: 0 },
    published: { type: 'boolean', title: 'Published', readOnly: true },
    date: { type: 'string', title: 'Date', format: 'date' },
    doorsOpen: {
      type: 'string', title: 'Doors open', format: 'time', default: '09:30',
    },
    startsAt: {
      type: 'string', title: 'Starts at', format: 'date-time', default: '2026-03-01T09:00:00Z',
    },
    venue: {
      type: 'object',
      title: 'Venue',
      description: 'Where it happens.',
      required: ['city'],
      properties: {
        city: { type: 'string', title: 'City' },
        postalCode: { type: 'string', title: 'Postal code', pattern: PATTERNS.digits },
      },
    },
    tags: {
      type: 'array',
      title: 'Tags',
      minItems: 2,
      maxItems: 5,
      items: { type: 'string', title: 'Tag', maxLength: 20 },
    },
    speakers: {
      type: 'array',
      title: 'Speakers',
      items: {
        type: 'object',
        title: 'Speaker',
        required: ['name'],
        properties: {
          name: { type: 'string', title: 'Name' },
          email: { type: 'string', title: 'Email', pattern: PATTERNS.email },
          website: { type: 'string', title: 'Website', pattern: PATTERNS.url },
        },
      },
    },
    schedule: {
      type: 'array',
      title: 'Schedule',
      items: {
        type: 'array',
        title: 'Day',
        maxItems: 8,
        items: { type: 'string', title: 'Slot', format: 'time' },
      },
    },
  },
};

const EVENT_DATA = {
  fullName: 'Ada Lovelace',
  slug: 'analytical-engines',
  abstract: 'Notes on the engine.',
  body: '<h2>Agenda</h2><ul><li><strong>Keynote</strong></li></ul><p>See <a href="https://example.com">details</a>.</p>',
  level: 'Expert',
  seats: 120,
  price: 9.5,
  published: false,
  date: '2026-03-01',
  doorsOpen: '08:45',
  startsAt: '2026-03-01T09:00:00Z',
  venue: { city: 'Basel', postalCode: '4051' },
  tags: ['ai', 'web'],
  speakers: [{ name: 'Grace Hopper', email: 'grace@example.com', website: 'https://example.com' }],
  schedule: [['09:00', '10:30'], ['11:00']],
};

describe('SC SDK conformance', () => {
  describe('a schema built with every element and setting', () => {
    const e = buildEvent();
    const schema = serializeSchema(e.model);

    it('is exactly the expected JSON Schema, in the expected key order', () => {
      expect(JSON.stringify(schema)).to.equal(JSON.stringify(EVENT_SCHEMA));
    });

    it('passes the SDK and the editor', () => {
      expectConformant(e.model);
    });

    it('reads in the SDK form engine as authored', () => {
      const { view, schemaIssues } = sdkView(schema);
      expect(schemaIssues).to.deep.equal([]);
      expect(view['/data/fullName']).to.deep.equal({
        kind: 'string',
        label: 'Full name',
        description: 'As printed on the badge.',
        required: true,
        readonly: false,
        validation: { minLength: 2, maxLength: 80 },
      });
      expect(view['/data/slug']).to.include({ defaultValue: 'my-event' });
      expect(view['/data/slug'].validation).to.deep.equal({ pattern: PATTERNS.slug });
      expect(view['/data/abstract']).to.include({ semanticType: 'long-text' });
      expect(view['/data/body']).to.include({ semanticType: 'rich-text', defaultValue: '<p>Welcome</p>' });
      expect(view['/data/level']).to.deep.include({ enumValues: ['Beginner', 'Expert'], defaultValue: 'Beginner' });
      expect(view['/data/seats']).to.deep.include({
        kind: 'integer', defaultValue: 50, validation: { minimum: 1, maximum: 500 },
      });
      expect(view['/data/price']).to.deep.include({ kind: 'number', validation: { minimum: 0 } });
      expect(view['/data/published']).to.include({ kind: 'boolean', readonly: true });
      expect(view['/data/date']).to.include({ format: 'date', required: true });
      expect(view['/data/doorsOpen']).to.include({ format: 'time', defaultValue: '09:30' });
      expect(view['/data/startsAt']).to.include({ format: 'date-time', defaultValue: '2026-03-01T09:00:00Z' });
      expect(view['/data/venue']).to.include({ kind: 'object', description: 'Where it happens.', required: false });
      expect(view['/data/venue/city']).to.include({ required: true });
      expect(view['/data/tags']).to.include({
        kind: 'array', minItems: 2, maxItems: 5, itemLabel: 'Tag',
      });
      expect(view['/data/tags/0'].validation).to.deep.equal({ maxLength: 20 });
      expect(view['/data/speakers']).to.include({ required: true, itemLabel: 'Speaker' });
      expect(view['/data/speakers/0/name']).to.include({ required: true });
      expect(view['/data/schedule/0']).to.include({ kind: 'array', maxItems: 8, itemLabel: 'Slot' });
      expect(view['/data/schedule/0/0']).to.include({ format: 'time' });
    });

    it('starts new documents with valid defaults and only the required fields missing', () => {
      expect(newDocumentErrors(schema)).to.deep.equal({
        '/data/fullName': 'required',
        '/data/date': 'required',
        '/data/speakers': 'required',
        '/data/venue/city': 'required',
      });
      const { document } = createEngine({ schema, document: { metadata: { schemaName: 'event' }, data: {} } })
        .getState();
      expect(document.data).to.deep.include({
        slug: 'my-event', body: '<p>Welcome</p>', level: 'Beginner', seats: 50, doorsOpen: '09:30', startsAt: '2026-03-01T09:00:00Z',
      });
    });

    it('accepts a complete document', () => {
      expect(sdkErrors(validateData({ schema, data: EVENT_DATA })))
        .to.deep.equal({ valid: true, errors: {}, schemaIssues: [] });
    });

    const violations = [
      ['fullName', 'A', '/data/fullName', 'minLength'],
      ['fullName', 'x'.repeat(81), '/data/fullName', 'maxLength'],
      ['fullName', undefined, '/data/fullName', 'required'],
      ['slug', 'My Event', '/data/slug', 'pattern'],
      ['abstract', 'x'.repeat(501), '/data/abstract', 'maxLength'],
      ['body', `<p>${'x'.repeat(1994)}</p>`, '/data/body', 'maxLength'],
      ['level', 'expert', '/data/level', 'enum'],
      ['seats', 0, '/data/seats', 'minimum'],
      ['seats', 501, '/data/seats', 'maximum'],
      ['seats', 1.5, '/data/seats', 'type'],
      ['price', -0.01, '/data/price', 'minimum'],
      ['published', 'yes', '/data/published', 'type'],
      ['date', '2026-02-30', '/data/date', 'format'],
      ['date', undefined, '/data/date', 'required'],
      ['doorsOpen', '9:30', '/data/doorsOpen', 'format'],
      ['startsAt', '2026-03-01T09:00:00+01:00', '/data/startsAt', 'format'],
      ['venue', { postalCode: '4051' }, '/data/venue/city', 'required'],
      ['venue', { city: 'Basel', postalCode: '40-51' }, '/data/venue/postalCode', 'pattern'],
      ['tags', ['ai'], '/data/tags', 'minItems'],
      ['tags', ['a', 'b', 'c', 'd', 'e', 'f'], '/data/tags', 'maxItems'],
      ['tags', ['ai', 'x'.repeat(21)], '/data/tags/1', 'maxLength'],
      ['speakers', [], '/data/speakers', 'required'],
      ['speakers', [{ email: 'grace@example.com' }], '/data/speakers/0/name', 'required'],
      ['speakers', [{ name: 'Grace', email: 'grace' }], '/data/speakers/0/email', 'pattern'],
      ['speakers', [{ name: 'Grace', website: 'example.com' }], '/data/speakers/0/website', 'pattern'],
      ['schedule', [Array(9).fill('09:00')], '/data/schedule/0', 'maxItems'],
      ['schedule', [['09:00'], ['25:00']], '/data/schedule/1/0', 'format'],
    ];

    it('makes the SDK enforce every constraint the editor wrote', () => {
      violations.forEach(([field, value, pointer, keyword]) => {
        const data = { ...EVENT_DATA, [field]: value };
        if (value === undefined) delete data[field];
        const { valid, errors } = validateData({ schema, data });
        const label = `${field} = ${JSON.stringify(value)}`;
        expect(valid, label).to.equal(false);
        expect(Object.keys(errors), label).to.deep.equal([pointer]);
        expect(errors[pointer].keyword, label).to.equal(keyword);
      });
    });

    it('keeps documents intact through DA storage (HTML) and the form engine', () => {
      const stored = createEngine({ schema, document: { metadata: { schemaName: 'event' }, data: EVENT_DATA } })
        .getState();
      const { html } = convertJsonToHtml({ json: stored.document, model: stored.model });
      // Rich text is stored as markup in a block of its own, not as escaped text.
      expect(html).to.include('self://rich-text#body-1');
      expect(html).to.include(EVENT_DATA.body);
      const { json } = convertHtmlToJson({ html });
      const { document, validation } = createEngine({ schema, document: json }).getState();
      expect(document.data).to.deep.equal(EVENT_DATA);
      expect(validation.errors).to.deep.equal({});
    });
  });

  describe('values the editor accepts are exactly the values the SDK accepts', () => {
    const cases = [
      ['text', { minLength: 2, maxLength: 3 }, { ok: ['ab', 'abc', '😀', 'e\u0301'], bad: ['a', 'abcd', '😀😀', '😀ab', '\u00e9'] }],
      ['text', { pattern: PATTERNS.slug }, { ok: ['my-event', 'a1'], bad: ['My Event', 'a--b', '-a'] }],
      ['text', { pattern: PATTERNS.url }, { ok: ['https://x', 'http://'], bad: ['ftp://x', 'example.com'] }],
      ['text', { pattern: PATTERNS.email }, { ok: ['a@b.co'], bad: ['a@b', 'a b@c.d'] }],
      ['text', { pattern: PATTERNS.digits }, { ok: ['123'], bad: ['12a', '1 2'] }],
      ['text', { pattern: '^\\d{3}\\-\\d{4}$' }, { ok: ['555-1234'], bad: ['5551234'] }],
      // Without the `u` flag `\p{L}` is the literal text "p{L}", as in the SDK.
      ['text', { pattern: '^\\p{L}+$' }, { ok: ['p{L}', 'p{L}}'], bad: ['héllo'] }],
      ['longText', { maxLength: 5 }, { ok: ['hello', 'a\nb'], bad: ['hello!'] }],
      // Length counts the stored markup, tags included.
      ['richText', { maxLength: 12 }, { ok: ['<p>Hello</p>', 'plain'], bad: ['<p>Hello!</p>'] }],
      ['choice', { enum: ['Beginner', 'Expert'] }, { ok: ['Beginner', 'Expert'], bad: ['beginner', 'Other'] }],
      ['choice', { enum: ['a', 'abc'], maxLength: 2 }, { ok: ['a'], bad: ['abc', 'b'] }],
      ['integer', { minimum: 1, maximum: 10 }, { ok: [1, 10, 5], bad: [0, 11, 5.5, '5'] }],
      ['number', { minimum: -1.5, maximum: 2.5 }, { ok: [-1.5, 2.5, 0.1], bad: [-2, 2.51, '1'] }],
      ['boolean', {}, { ok: [true, false], bad: ['true', 1] }],
      ['date', {}, {
        ok: ['2024-02-29', '2000-02-29', '0000-02-29', '2026-12-31'],
        bad: ['2023-02-29', '1900-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', '2026-1-01', '2026-02-28T00:00'],
      }],
      ['time', {}, {
        ok: ['00:00', '23:59', '09:30:59'],
        bad: ['24:00', '9:30', '09:60', '09:30:60', '09:30:5', '09:30Z'],
      }],
      ['dateTime', {}, {
        ok: ['2026-03-01T09:00:00Z', '2026-03-01T09:00:00.000Z', '2024-02-29T23:59:00Z'],
        bad: [
          '2026-03-01T09:00:30Z', '2026-03-01T09:00:00.5Z', '2026-03-01T09:00:00+01:00',
          '2026-02-30T09:00:00Z', '2026-03-01T24:00:00Z', '2026-03-01 09:00:00Z', '2026-03-01T09:00Z',
        ],
      }],
    ];

    cases.forEach(([element, settings, { ok, bad }]) => {
      it(`${element} ${JSON.stringify(settings)}`, () => {
        const e = editor();
        const id = e.add(e.root, element, { title: 'Value', ...settings });
        const node = getNode(e.model, id);
        const schema = serializeSchema(e.model);
        expect(validateSchema({ schema }).valid).to.equal(true);
        const samples = [...ok.map((v) => [v, true]), ...bad.map((v) => [v, false])];
        samples.forEach(([value, accepted]) => {
          const label = `${JSON.stringify(value)}`;
          const sdkError = validateData({ schema, data: { value } }).errors['/data/value'];
          expect(sdkError === undefined, `SDK ${label}`).to.equal(accepted);
          expect(checkValue(node, value) === null, `editor ${label}`).to.equal(accepted);
        });
      });
    });
  });

  describe('components', () => {
    it('keep the form identical when a field becomes, is renamed, detached or deleted', () => {
      const e = buildEvent();
      const viewOf = () => sdkView(serializeSchema(e.model)).view;
      const before = viewOf();
      const venue = [...walk(e.model)].find(({ node }) => node.key === 'venue').node.id;
      const speakers = [...walk(e.model)].find(({ node }) => node.key === 'speakers').node.id;

      const address = e.run(makeComponent, { nodeId: venue, name: 'Address' }).defId;
      const team = e.run(makeComponent, { nodeId: speakers, name: 'Team' }).defId;
      let schema = expectConformant(e.model, 'components');
      expect(schema.properties.venue).to.deep.equal({ $ref: '#/$defs/Address' });
      expect(schema.properties.speakers).to.deep.equal({ $ref: '#/$defs/Team' });
      expect(schema.required).to.deep.equal(['fullName', 'date', 'speakers']);
      expect(schema.$defs.Address).to.deep.equal(EVENT_SCHEMA.properties.venue);
      expect(schema.$defs.Team).to.deep.equal(EVENT_SCHEMA.properties.speakers);
      expect(viewOf()).to.deep.equal(before);

      const billing = e.use(e.root, address, { title: 'Billing address', description: 'For invoices.' });
      schema = expectConformant(e.model, 'second usage');
      expect(schema.properties.billingAddress).to.deep.equal({
        $ref: '#/$defs/Address', title: 'Billing address', description: 'For invoices.',
      });
      const withBilling = viewOf();
      expect(withBilling['/data/billingAddress']).to.include({ label: 'Billing address', description: 'For invoices.' });
      expect(withBilling['/data/billingAddress/city']).to.include({ required: true });

      e.run(renameDef, { defId: address, name: 'PostalAddress' });
      schema = expectConformant(e.model, 'renamed');
      expect(Object.keys(schema.$defs)).to.deep.equal(['PostalAddress', 'Team']);
      expect(schema.properties.billingAddress.$ref).to.equal('#/$defs/PostalAddress');
      expect(viewOf()).to.deep.equal(withBilling);

      // A component inside a component.
      const defNode = e.model.defs.find((d) => d.id === address).node.id;
      const geo = e.add(defNode, 'group', { title: 'Geo' });
      e.add(geo, 'number', { title: 'Latitude', minimum: -90, maximum: 90 });
      e.run(makeComponent, { nodeId: geo, name: 'Geo' });
      schema = expectConformant(e.model, 'nested');
      expect(schema.$defs.PostalAddress.properties.geo).to.deep.equal({ $ref: '#/$defs/Geo' });
      expect(viewOf()['/data/billingAddress/geo/latitude']).to.deep.include({ validation: { minimum: -90, maximum: 90 } });
      const nested = viewOf();

      e.run(detachRef, { nodeId: billing });
      expectConformant(e.model, 'detached');
      expect(viewOf()).to.deep.equal(nested);

      e.run(deleteDef, { defId: address });
      e.run(deleteDef, { defId: team });
      schema = expectConformant(e.model, 'deleted');
      expect(Object.keys(schema.$defs)).to.deep.equal(['Geo']);
      expect(viewOf()).to.deep.equal(nested);
    });

    it('can be a List entry and the root of a List schema', () => {
      const e = editor({ name: 'cards', title: 'Cards', rootElement: 'list' });
      const card = e.add(e.root, 'group', { title: 'Card' });
      e.add(card, 'text', { title: 'Heading', required: true });
      e.add(card, 'boolean', { title: 'Featured', default: false });
      let schema = expectConformant(e.model, 'list root');
      expect(schema).to.deep.include({ type: 'array', title: 'Cards' });
      expect(schema.items.required).to.deep.equal(['heading']);
      const before = sdkView(schema).view;

      e.run(makeComponent, { nodeId: card, name: 'Card' });
      schema = expectConformant(e.model, 'list root component');
      expect(schema.items).to.deep.equal({ $ref: '#/$defs/Card' });
      expect(sdkView(schema).view).to.deep.equal(before);
    });
  });

  describe('assets (shared schemas)', () => {
    it('are the SDK\'s shared schemas', () => {
      Object.values(ELEMENTS).filter((el) => el.kind === 'shared').forEach(({ variant, version }) => {
        const { schema } = getSharedSchema({ name: variant, version });
        expect(schema?.$id, variant).to.equal(sharedSchemaId(variant, version));
      });
    });

    it('are written as a $ref with the field\'s settings next to it', () => {
      const e = editor({ name: 'product', title: 'Product' });
      e.add(e.root, 'image', {
        title: 'Hero image', description: 'Shown on top.', required: true, requiredProperties: ['alt'],
      });
      e.add(e.root, 'file', {
        title: 'Datasheet', readOnly: true, default: { src: './media_sheet.pdf' },
      });
      const schema = expectConformant(e.model, 'assets');
      expect(schema.properties).to.deep.equal({
        heroImage: {
          $ref: IMAGE, title: 'Hero image', description: 'Shown on top.', required: ['alt'],
        },
        datasheet: {
          $ref: FILE, title: 'Datasheet', default: { src: './media_sheet.pdf' }, readOnly: true,
        },
      });
      expect(schema.required).to.deep.equal(['heroImage']);
      const { view } = sdkView(schema);
      expect(view['/data/heroImage']).to.deep.include({
        kind: 'object', sharedSchemaName: 'image', label: 'Hero image', required: true,
      });
      expect(view['/data/datasheet']).to.deep.include({
        sharedSchemaName: 'file', readonly: true, defaultValue: { src: './media_sheet.pdf' },
      });
      const reopened = parseSchema(structuredClone(schema), { name: 'product' });
      expect(serializeSchema(reopened)).to.deep.equal(schema);
      expect(lint(reopened)).to.deep.equal([]);
    });

    it('keep keywords the SDK rejects next to the reference, and report each to remove', () => {
      const json = {
        type: 'object',
        title: 'Root',
        properties: {
          p: {
            $ref: IMAGE, title: 'X', examples: [{ src: './a.png' }], 'x-ui': 'big', $comment: 'c',
          },
        },
      };
      const model = parseSchema(structuredClone(json), { name: 'r' });
      expect(lint(model).map((i) => [i.code, i.severity, i.keyword, i.message])).to.deep.equal([
        ['sdk-unsupported-adjacent-keywords', 'error', 'examples', '"examples" is not allowed on this element.'],
        ['sdk-unsupported-adjacent-keywords', 'error', 'x-ui', '"x-ui" is not allowed on this element.'],
        ['sdk-unsupported-adjacent-keywords', 'error', '$comment', '"$comment" is not allowed on this element.'],
      ]);
      expect(Object.keys(model.root.children[0].extras)).to.have.members(['examples', 'x-ui', '$comment']);
      expect(serializeSchema(model)).to.deep.equal(json);
      expect(validateSchema({ schema: json }).valid).to.equal(false);
    });

    const values = [
      ['image', {}, {
        ok: [{ src: './media_a.png' }, { src: 'https://x/a.png', alt: 'A' }, { src: 'a.png' }, {}, { src: '', alt: '' }],
        bad: [{ src: 5 }, { alt: 'A' }, { src: './media_a.png', caption: 'C' }, { src: './media_a.png', alt: 5 }, 'text', ['./media_a.png']],
      }],
      ['image', { requiredProperties: ['alt'] }, {
        ok: [{ src: './media_a.png', alt: 'A' }, {}],
        bad: [{ src: './media_a.png' }, { src: './media_a.png', alt: '' }],
      }],
      ['file', {}, {
        ok: [{ src: './media_a.pdf' }, { src: 'a.pdf' }, {}],
        bad: [{ src: 5 }, { src: './media_a.pdf', alt: 'A' }],
      }],
    ];
    values.forEach(([element, settings, { ok, bad }]) => {
      it(`${element} ${JSON.stringify(settings)} accepts exactly the values the SDK accepts`, () => {
        const e = editor();
        const id = e.add(e.root, element, { title: 'Value', ...settings });
        const node = getNode(e.model, id);
        const schema = serializeSchema(e.model);
        expect(validateSchema({ schema }).valid).to.equal(true);
        const cases = [...ok.map((v) => [v, true]), ...bad.map((v) => [v, false])];
        cases.forEach(([value, accepted]) => {
          const label = JSON.stringify(value);
          const { errors } = validateData({ schema, data: { value } });
          const sdkAccepts = !Object.keys(errors).some((p) => p === '/data/value' || p.startsWith('/data/value/'));
          expect(sdkAccepts, `SDK ${label}`).to.equal(accepted);
          expect(checkValue(node, value) === null, `editor ${label}`).to.equal(accepted);
        });
      });
    });

    it('keep checking src like the SDK in a field of an older version', () => {
      const schema = { type: 'object', title: 'R', properties: { value: { $ref: IMAGE_V1, title: 'Value' } } };
      const model = parseSchema(structuredClone(schema), { name: 'r' });
      const [node] = model.root.children;
      expect(node.sharedVersion).to.equal('1.0.0');
      expect(serializeSchema(model)).to.deep.equal(schema);
      [[{ src: './media_a.png' }, true], [{ src: 'a.png' }, false]].forEach(([value, accepted]) => {
        const { errors } = validateData({ schema, data: { value } });
        expect(Object.keys(errors).length === 0, `SDK ${value.src}`).to.equal(accepted);
        expect(checkValue(node, value) === null, `editor ${value.src}`).to.equal(accepted);
      });
    });

    it('keep documents intact through DA storage (HTML) and the form engine', () => {
      const e = editor({ name: 'product', title: 'Product' });
      e.add(e.root, 'image', { title: 'Hero', required: true });
      e.add(e.root, 'file', { title: 'Datasheet' });
      const schema = expectConformant(e.model);
      const data = { hero: { src: './media_1.png', alt: 'A product' }, datasheet: { src: 'https://example.com/a.pdf' } };
      const stored = createEngine({ schema, document: { metadata: { schemaName: 'product' }, data } }).getState();
      const { html } = convertJsonToHtml({ json: stored.document, model: stored.model });
      const { json } = convertHtmlToJson({ html });
      const { document, validation } = createEngine({ schema, document: json }).getState();
      expect(document.data).to.deep.equal(data);
      expect(validation.errors).to.deep.equal({});
    });
  });

  it('switches between the text elements without producing an invalid schema', () => {
    const TEXT = {
      text: [{ maxLength: 10, pattern: PATTERNS.slug, default: 'abc' }, {}],
      longText: [{ minLength: 1, default: 'Long' }, { semanticType: 'long-text' }],
      richText: [{ maxLength: 200, default: '<p>Rich</p>' }, { semanticType: 'rich-text' }],
    };
    Object.entries(TEXT).forEach(([from, [settings]]) => {
      Object.entries(TEXT).forEach(([to, [, view]]) => {
        const label = `${from} → ${to}`;
        const e = editor();
        const id = e.add(e.root, from, {
          title: 'Field', description: 'Help.', required: true, ...settings,
        });
        e.run(changeElement, { nodeId: id, element: to });
        const schema = expectConformant(e.model, label);
        expect(sdkView(schema).view['/data/field'], label).to.deep.include({
          kind: 'string', ...view, label: 'Field', description: 'Help.', required: true,
        });
      });
    });
  });

  describe('imported schemas', () => {
    const wrap = (fragment) => ({
      type: 'object',
      title: 'Root',
      properties: { p: fragment, b: { type: 'string', title: 'B' }, c: { $ref: '#/$defs/Card' } },
      $defs: { Card: { type: 'object', title: 'Card', properties: { a: { type: 'string', title: 'A' } } } },
    });
    // [fragment, the SDK's reason (null: the SDK accepts it), the editor's own error, which
    // replaces the SDK's]
    const cases = [
      [{ title: 'X' }, 'missing-type'],
      [{ type: ['string', 'null'], title: 'X' }, 'type-as-array'],
      [{ type: 'null', title: 'X' }, 'unsupported-type'],
      [{ title: 'X', oneOf: [{ type: 'string' }, { type: 'number' }] }, 'unsupported-composition'],
      [{
        type: 'object', title: 'X', allOf: [{ properties: {} }], properties: { a: { type: 'string', title: 'A' } },
      }, 'unsupported-composition'],
      [{ $ref: 'https://example.com/x.json' }, 'external-ref'],
      [{ $ref: '#/$defs/Missing' }, 'unresolved-ref'],
      [{ type: 'array', title: 'X', items: [{ type: 'string', title: 'A' }] }, 'missing-type'],
      // The SDK reports a List without an item at the schema root; the editor, on the List.
      [{ type: 'array', title: 'X' }, 'missing-type', 'list-without-item'],
      [{ type: 'string', title: 'X', pattern: '(' }, 'invalid-pattern'],
      [{ type: 'string', title: 'X', pattern: '[\\u{1F600}-\\u{1F64F}]' }, 'invalid-pattern'],
      [{ $ref: `${SHARED_BASE}/image/versions/9.0.0`, title: 'X' }, 'external-ref'],
      [{ $ref: `${SHARED_BASE}/video/versions/1.0.0`, title: 'X' }, 'external-ref'],
      [{ $ref: IMAGE, title: 'X', required: ['caption'] }, 'unsupported-adjacent-keywords'],
      [{ $ref: FILE, title: 'X', required: ['alt'] }, 'unsupported-adjacent-keywords'],
      [{ $ref: IMAGE, title: 'X', type: 'object' }, null],
      // A saved field without a label is a warning in both.
      [{ type: 'string' }, null],
      [{ $ref: IMAGE }, null],
      // The SDK accepts these schemas; the editor's rules don't, and a default must be valid.
      [{ type: 'object', title: 'X', properties: {} }, null, 'empty-group'],
      [{
        type: 'string', title: 'X', format: 'date', default: '2026-02-30',
      }, null, 'default-invalid'],
      [{ $ref: IMAGE_V1, title: 'X', default: { src: 'hero.png' } }, null, 'default-invalid'],
    ];

    cases.forEach(([fragment, reason, own]) => {
      it(`${JSON.stringify(fragment)} is kept as-is, with the SDK's verdict`, () => {
        const json = wrap(fragment);
        const model = parseSchema(structuredClone(json), { name: 'imported' });
        expect(serializeSchema(model)).to.deep.equal(json);
        const { schemaIssues } = sdkErrors(validateSchema({ schema: json }));
        const reasons = schemaIssues.map((i) => i.reason);
        expect(reasons).to.deep.equal(reason ? [reason] : []);
        const expected = own ?? (reason && `sdk-${reason}`);
        expect(errorsOf(model).map((i) => i.code)).to.deep.equal(expected ? [expected] : []);
      });
    });

    it('the spec example round-trips unchanged', () => {
      const model = parseSchema(structuredClone(COMPLETE_EXAMPLE), { name: 'example' });
      expect(expectConformant(model, 'complete example')).to.deep.equal(COMPLETE_EXAMPLE);
    });
  });

  it('never saves a schema the SDK rejects (randomized editing)', () => {
    const SEQUENCES = 200;
    const STEPS = 30;
    const VALID = {
      title: ['Name', 'Full name', 'E-mail address', 'Ünïcode label', 'Start date'],
      key: ['custom', 'my-key', 'camelCase'],
      description: [undefined, 'Shown under the field.'],
      flag: [undefined, true],
      count: [undefined, 0, 1, 3, 10],
      pattern: [undefined, ...Object.values(PATTERNS), '^\\d+\\-\\d+$', '^\\p{L}+$'],
      text: [undefined, 'a', 'abc', 'my-slug', 'Option 1', 'Expert', '😀', '2024-02-29', '09:30',
        '2026-03-01T09:00:00Z', '2026-03-01T09:00:00.000Z'],
      enum: [['Option 1', 'Option 2'], ['Beginner', 'Expert'], ['a', 'long-value']],
      number: [undefined, 0, 1, 5, 2.5, -10, 1000],
      boolean: [undefined, true, false],
      asset: [undefined, {}, { src: './media_a.png' }, { src: 'https://example.com/a.png', alt: 'A' }],
      assetRequired: [undefined, [], ['alt'], ['src', 'alt']],
    };
    const INVALID = {
      title: ['', '  ', '1st place', 'metadata', 'Section metadata', 'Name'],
      key: ['1x', 'metadata', 'a b', '', 'name'],
      count: [-1, 2.5],
      pattern: ['(', '[\\u{1F600}-\\u{1F64F}]'],
      text: ['', '2023-02-29', '24:00', '2026-03-01T09:00:30Z'],
      enum: [['A', 'A'], [], ['A', ' ']],
      asset: ['./media_a.png', { src: 'a.png' }, { src: './media_a.png', caption: 'C' }],
      assetRequired: [['alt', 'alt'], ['caption']],
    };
    const FIELDS = {
      string: [['minLength', 'count'], ['maxLength', 'count'], ['pattern', 'pattern'], ['default', 'text']],
      number: [['minimum', 'number'], ['maximum', 'number'], ['default', 'number']],
      boolean: [['default', 'boolean']],
      array: [['minItems', 'count'], ['maxItems', 'count']],
      object: [],
      ref: [],
      shared: [['default', 'asset'], ['requiredProperties', 'assetRequired']],
    };
    FIELDS.integer = FIELDS.number;
    const DEF_NAMES = ['Card', 'Address', 'card_2', '1bad', 'Card'];

    let clean = 0;
    let blocked = 0;
    let withDefs = 0;
    for (let seed = 1; seed <= SEQUENCES; seed += 1) {
      // Park–Miller PRNG: reproducible without bit operations.
      let state = seed * 7919;
      const random = () => {
        state = (state * 48271) % 2147483647;
        return state / 2147483647;
      };
      const pick = (list) => list[Math.floor(random() * list.length)];
      const value = (kind) => (INVALID[kind] && random() < 0.12
        ? pick(INVALID[kind]) : pick(VALID[kind]));
      const e = editor();
      const log = [];
      const entries = () => [...walk(e.model)];
      const nodes = (test) => entries().map((entry) => entry.node).filter(test);
      const containers = () => nodes((n) => n.kind === 'object' || n.kind === 'array');
      const patchFor = (node, isRoot) => {
        const patch = {};
        const options = isRoot ? [['title', 'title'], ['description', 'description']] : [
          ['title', 'title'], ['description', 'description'], ['required', 'flag'], ['key', 'key'],
          ...(node.kind === 'ref' ? [] : [['readOnly', 'flag']]),
          ...FIELDS[node.kind],
          ...(node.variant === 'choice' ? [['enum', 'enum']] : []),
        ];
        const count = 1 + Math.floor(random() * 3);
        for (let i = 0; i < count; i += 1) {
          const [field, kind] = pick(options);
          patch[field] = value(kind);
        }
        return patch;
      };
      const OPS = {
        add() {
          const parent = pick(containers());
          const element = pick(Object.keys(ELEMENTS));
          const id = e.add(parent.id, element, { title: value('title') });
          const node = getNode(e.model, id);
          e.edit(id, patchFor(node, false));
          return `add ${element} to ${parent.title}`;
        },
        use() {
          if (!e.model.defs.length) return 'use: none';
          const parent = pick(containers());
          const def = pick(e.model.defs);
          e.use(parent.id, def.id, random() < 0.5 ? { title: value('title') } : {});
          return `use ${def.name} in ${parent.title}`;
        },
        edit() {
          const node = pick(nodes(() => true));
          const patch = patchFor(node, node.id === e.root);
          e.edit(node.id, patch);
          return `edit ${node.title} ${JSON.stringify(patch)}`;
        },
        move() {
          const node = pick(nodes((n) => n.id !== e.root));
          const target = pick(containers().filter((c) => !isDescendant(node, c.id)));
          if (!node || !target) return 'move: none';
          const index = Math.floor(random() * ((target.children?.length ?? 0) + 1));
          e.run(moveNode, {
            nodeId: node.id, parentId: target.id, index, replace: target.kind === 'array',
          });
          return `move ${node.title} to ${target.title}`;
        },
        remove() {
          const node = pick(nodes((n) => n.id !== e.root));
          if (!node) return 'remove: none';
          e.run(removeNode, { nodeId: node.id });
          return `remove ${node.title}`;
        },
        duplicate() {
          const node = pick(nodes((n) => n.id !== e.root));
          if (!node) return 'duplicate: none';
          e.run(duplicateNode, { nodeId: node.id });
          return `duplicate ${node.title}`;
        },
        component() {
          let node = pick(nodes((n) => n.id !== e.root && ['object', 'array'].includes(n.kind)));
          if (!node) {
            const group = e.add(e.root, 'group', { title: value('title') });
            e.add(group, pick(['text', 'number', 'date']), { title: value('title') });
            node = getNode(e.model, group);
          }
          const name = random() < 0.5 ? undefined : pick(DEF_NAMES);
          e.run(makeComponent, { nodeId: node.id, name });
          return `make ${node.title} a component ${name ?? ''}`;
        },
        detach() {
          const node = pick(nodes((n) => n.kind === 'ref'));
          if (!node) return 'detach: none';
          e.run(detachRef, { nodeId: node.id });
          return 'detach';
        },
        deleteDef() {
          if (!e.model.defs.length) return 'delete: none';
          const def = pick(e.model.defs);
          e.run(deleteDef, { defId: def.id });
          return `delete ${def.name}`;
        },
        renameDef() {
          if (!e.model.defs.length) return 'rename: none';
          const def = pick(e.model.defs);
          const name = pick(DEF_NAMES);
          e.run(renameDef, { defId: def.id, name });
          return `rename ${def.name} to ${name}`;
        },
      };
      const WEIGHTS = [
        ['add', 6], ['edit', 6], ['move', 2], ['remove', 2], ['duplicate', 1],
        ['component', 2], ['use', 2], ['detach', 1], ['deleteDef', 1], ['renameDef', 1],
      ];
      const OP_NAMES = WEIGHTS.flatMap(([name, weight]) => Array(weight).fill(name));

      for (let step = 0; step < STEPS; step += 1) {
        const op = pick(OP_NAMES);
        const fail = (what, detail) => {
          throw new Error(`seed ${seed}, step ${step}: ${what}\n${JSON.stringify(detail, null, 1)}\n`
            + `steps: ${log.join(' → ')}\nschema: ${JSON.stringify(serializeSchema(e.model))}`);
        };
        try {
          log.push(OPS[op]());
        } catch (err) {
          if (!(err instanceof CommandError)) fail(`${op} threw`, err.stack);
          log.push(`${op}: ${err.message}`);
        }
        const schema = serializeSchema(e.model);
        const reopened = serializeSchema(parseSchema(structuredClone(schema), { name: 'event' }));
        if (JSON.stringify(reopened) !== JSON.stringify(schema)) fail('reopening changes the schema', reopened);

        if (errorsOf(e.model).length) {
          blocked += 1;
        } else {
          clean += 1;
          if (e.model.defs.length) withDefs += 1;
          const sdk = validateSchema({ schema });
          if (!sdk.valid) fail('SDK rejects a schema the editor would save', sdk.schemaIssues);
          const missing = newDocumentErrors(schema);
          if (Object.values(missing).some((k) => !NEW_DOCUMENT_KEYWORDS.includes(k))) {
            fail('a new document starts with invalid defaults', missing);
          }
        }
      }
    }
    // Make sure both outcomes were exercised in volume, components included.
    expect(clean).to.be.greaterThan(SEQUENCES * STEPS * 0.25);
    expect(blocked).to.be.greaterThan(SEQUENCES * STEPS * 0.1);
    expect(withDefs).to.be.greaterThan(50);
  });

  it('saves through the store exactly what the SDK accepts, and keeps saved data valid', async () => {
    const saves = [];
    const repository = {
      read: async () => ({ json: structuredClone(saves.at(-1).json) }),
      save: async (args) => {
        saves.push(structuredClone(args));
        return { ok: true };
      },
    };
    const store = new SchemaStore({
      org: 'o', site: 's', name: 'event', repository,
    });
    store.open(createModel({ name: 'event', title: 'Event' }), { saved: false });
    const add = (parentId, element, patch) => {
      const parent = getNode(store.model, parentId);
      const node = createNode(element, { siblingKeys: siblingKeys(parent) });
      const { nodeId } = store.dispatch(insertNode, { parentId, node, replace: parent.kind === 'array' });
      store.dispatch(updateNode, { nodeId, patch: { title: patch.title } });
      store.dispatch(updateNode, { nodeId, patch });
      return nodeId;
    };
    const root = store.model.root.id;
    add(root, 'text', { title: 'Headline', required: true, maxLength: 120 });
    const code = add(root, 'text', { title: 'Code', pattern: '(' });
    expect(await store.save()).to.deep.equal({ ok: false, error: 'Fix 1 issue to save.' });
    expect(saves.length).to.equal(0);

    store.dispatch(updateNode, { nodeId: code, patch: { pattern: '^[A-Z]{3}$' } });
    const cards = add(root, 'list', { title: 'Cards', maxItems: 3 });
    const card = add(cards, 'group', { title: 'Card' });
    add(card, 'text', { title: 'Heading', required: true });
    store.dispatch(makeComponent, { nodeId: card, name: 'Card' });
    expect(await store.save()).to.deep.equal({ ok: true });

    const v1 = saves[0].json;
    expect(saves[0]).to.deep.include({ org: 'o', site: 's', name: 'event' });
    expect(v1).to.deep.equal({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $defs: {
        Card: {
          type: 'object', title: 'Card', required: ['heading'], properties: { heading: { type: 'string', title: 'Heading' } },
        },
      },
      type: 'object',
      title: 'Event',
      required: ['headline'],
      properties: {
        headline: { type: 'string', title: 'Headline', maxLength: 120 },
        code: { type: 'string', title: 'Code', pattern: '^[A-Z]{3}$' },
        cards: {
          type: 'array', title: 'Cards', maxItems: 3, items: { $ref: '#/$defs/Card' },
        },
      },
    });
    expect(validateSchema({ schema: v1 }).valid).to.equal(true);
    const document = { headline: 'Hello', code: 'ABC', cards: [{ heading: 'One' }] };
    expect(validateData({ schema: v1, data: document }).valid).to.equal(true);

    // Saved keys stay put when labels change, so documents written against v1 stay valid.
    const headline = [...walk(store.model)].find(({ node }) => node.key === 'headline').node.id;
    store.dispatch(updateNode, { nodeId: headline, patch: { title: 'Title' } });
    expect(await store.save()).to.deep.equal({ ok: true });
    const v2 = saves[1].json;
    expect(v2.properties.headline.title).to.equal('Title');
    expect(validateData({ schema: v2, data: document }).valid).to.equal(true);

    expect(await store.load()).to.equal(true);
    expect(serializeSchema(store.model)).to.deep.equal(v2);
  });
});
