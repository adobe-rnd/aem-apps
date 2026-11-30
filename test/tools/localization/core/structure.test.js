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
import { DOMParser } from 'linkedom';
import * as sdk from '@adobe/da-sc-sdk';
import createSharedWorld from './world.js';
import { parseConfig } from '../../../../tools/localization/core/domain/config.js';
import createStructuredContentService from '../../../../tools/localization/core/services/structured-content.js';
import { buildPageSchema } from '../../../../tools/localization/core/structure/page-schema.js';
import { parseSchemaDocument, schemaDocument } from '../../../../tools/localization/core/providers/schemas.js';

const parseHtml = (html) => new DOMParser().parseFromString(html, 'text/html');

const HERO = {
  type: 'object',
  title: 'Hero',
  properties: {
    title: { type: 'string', 'x-msm-select': 'h1' },
    subtitle: { type: 'string', 'x-msm-select': 'h2' },
    cta: {
      type: 'object',
      'x-msm-select': 'a',
      properties: {
        label: { type: 'string', 'x-msm-select': ':scope' },
        url: { type: 'string', 'x-msm-select': ':scope', 'x-msm-attr': 'href' },
      },
    },
    image: { type: 'string', 'x-msm-select': 'img' },
  },
  required: ['title'],
};

const FAQ = {
  type: 'object',
  title: 'FAQ',
  properties: {
    items: { type: 'array', items: { $ref: '#/$defs/qa' } },
  },
  $defs: {
    qa: { type: 'object', properties: { q: { type: 'string' }, a: { type: 'string' } } },
  },
};

const PAGE = `<body><header></header><main><div>
  <div class="hp-hero"><div><div><h1>Hello  world</h1><h2>Sub</h2>
    <p><a href="/try">Try it</a></p><picture><img src="/hero.png"></picture></div></div></div>
  <div class="hp-faq"><div><div><p>Q1?</p></div><div><p>A1.</p></div></div></div>
  <div class="hp-other"><div><div>ignored</div></div></div>
  <div class="metadata"><div><div>Title</div><div>Page title</div></div>
    <div><div>Description</div><div>Teaser</div></div></div>
</div></main><footer></footer></body>`;

// zen:/  en (root)
// └── zen:/omnichannel/email  en  structure, channel email
const CONFIGS = {
  zen: [
    { path: '/', language: 'en' },
    {
      path: '/omnichannel/email', language: 'en', source: '/', actions: 'structure', channel: 'email', conflictBehavior: 'merge, overwrite',
    },
  ],
};

function createSchemas(initial) {
  const store = new Map(Object.entries(initial));
  const saved = [];
  return {
    store,
    saved,
    provider: {
      list: async () => Object.fromEntries(store),
      read: async (_, name) => structuredClone(store.get(name) ?? null),
      save: async (_, name, schema) => {
        saved.push(name);
        store.set(name, structuredClone(schema));
      },
    },
  };
}

function createWorld({ schemas = { 'hp-hero': HERO, 'hp-faq': FAQ }, configs = CONFIGS } = {}) {
  const store = createSchemas(schemas);
  const world = createSharedWorld({
    configs,
    pages: { 'zen:/index.html': { id: 'src', version: '1' } },
    contents: { 'zen:/index.html': PAGE },
    providers: { schemas: store.provider },
    services: {
      structuredContent: createStructuredContentService({ parseHtml, loadSdk: async () => sdk }),
    },
  });
  return { ...world, schemas: store };
}

const TARGET = { site: 'zen', path: '/omnichannel/email/index.html' };
const jsonOf = (html) => sdk.convertHtmlToJson({ html }).json;

describe('config: channel locations', () => {
  const parse = (row) => parseConfig({
    sites: {
      zen: [{ path: '/', language: 'en' }, {
        path: '/c', language: 'en', source: '/', ...row,
      }],
    },
  });

  it('parses a channel row with schemas and mapping', () => {
    const { locations, issues } = parse({
      actions: 'structure', channel: 'Email', schemas: 'hp-hero, hp-faq', mapping: 'rules',
    });
    assert.deepEqual(issues, []);
    const location = locations.get('zen:/c');
    assert.equal(location.kind, 'channel');
    assert.deepEqual(location.channel, { name: 'email', schemas: ['hp-hero', 'hp-faq'], mapping: 'rules' });
  });

  it('defaults to all schemas and auto mapping', () => {
    const { locations } = parse({ actions: 'structure', channel: 'email' });
    assert.deepEqual(locations.get('zen:/c').channel, { name: 'email', schemas: ['*'], mapping: 'auto' });
  });

  it('rejects channel rows that mix actions, miss a channel, or inherit pages', () => {
    const codes = (row) => parse(row).issues.map((issue) => issue.code);
    assert.deepEqual(codes({ actions: 'structure, rollout', channel: 'email' }), ['structure-exclusive']);
    assert.deepEqual(codes({ actions: 'structure' }), ['missing-channel']);
    assert.deepEqual(codes({ actions: 'structure', channel: 'email', missingPages: 'linked' }), ['structure-linked']);
    assert.deepEqual(codes({ actions: 'rollout', channel: 'email' }), ['channel-without-structure']);
  });
});

describe('structured content: extraction and page schema', () => {
  const service = createStructuredContentService({ parseHtml, loadSdk: async () => sdk });

  it('maps rule-backed blocks and queues the rest for the assistant', () => {
    const { data, pending, skipped } = service.extract({ html: PAGE, schemas: { 'hp-hero': HERO, 'hp-faq': FAQ } });
    assert.deepEqual(data, {
      order: ['hp-hero/0', 'hp-faq/0'],
      subject: 'Page title',
      preheader: 'Teaser',
      'hp-hero': [{
        title: 'Hello world', subtitle: 'Sub', cta: { label: 'Try it', url: '/try' }, image: '/hero.png',
      }],
      'hp-faq': [{}],
    });
    assert.deepEqual(pending.map(({ name, index }) => `${name}/${index}`), ['hp-faq/0']);
    assert.match(pending[0].html, /Q1\?/);
    assert.deepEqual(skipped, [{ name: 'hp-other', reason: 'no-schema' }]);
  });

  it('honours the schema list and the rules-only mapping', () => {
    const schemas = { 'hp-hero': HERO, 'hp-faq': FAQ };
    const only = service.extract({
      html: PAGE, schemas, only: ['hp-faq'], mapping: 'rules',
    });
    assert.deepEqual(only.data.order, []);
    assert.deepEqual(only.skipped, [{ name: 'hp-faq', reason: 'no-rules' }]);
    const ai = service.extract({ html: PAGE, schemas, mapping: 'ai' });
    assert.equal(ai.pending.length, 2);
  });

  it('embeds element schemas and hoists their $defs', () => {
    const schema = buildPageSchema('email', { 'hp-hero': HERO, 'hp-faq': FAQ });
    assert.equal(schema['x-msm-channel'], 'email');
    assert.deepEqual(schema.properties['hp-faq'].items, { $ref: '#/$defs/hp-faq' });
    assert.deepEqual(schema.$defs['hp-faq'].properties.items.items, { $ref: '#/$defs/hp-faq--qa' });
    assert.ok(schema.$defs['hp-faq--qa']);
    assert.equal(sdk.validateSchema({ schema }).valid, true);
  });

  it('round-trips schema documents', () => {
    const schema = { type: 'object', description: 'a < b & "c"' };
    assert.deepEqual(parseSchemaDocument(schemaDocument(schema)), schema);
  });
});

describe('execute: structure', () => {
  it('writes a structured document through the copy engine when rules cover every element', async () => {
    const world = createWorld({ schemas: { 'hp-hero': HERO } });
    const result = await world.localization.execute({ ...TARGET, action: 'structure' });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(world.calls.merge, ['zen:/index.html>zen:/omnichannel/email/index.html']);
    const json = jsonOf(world.calls.content[0]);
    assert.equal(json.metadata.schemaName, 'email-page');
    assert.equal(json.data['hp-hero'][0].title, 'Hello world');
    assert.deepEqual(world.schemas.saved, ['email-page']);

    const after = await world.localization.page(TARGET.site, TARGET.path);
    assert.equal(after.status.relationship, 'structured content');
    assert.deepEqual(after.status.sync, ['current']);
  });

  it('waits for the assistant, then saves the merged answer like a translation', async () => {
    const world = createWorld();
    const sent = await world.localization.execute({ ...TARGET, action: 'structure' });
    assert.equal(sent.waiting, true);
    assert.deepEqual(world.calls.merge, []);

    const waiting = await world.localization.page(TARGET.site, TARGET.path);
    assert.deepEqual(waiting.status.sync, ['waiting for assistant']);
    assert.equal(waiting.actions.find((entry) => entry.action === 'structure').enabled, false);

    const record = world.jobs.get(`zen:${sent.jobId}`);
    assert.equal(record.request.result, `/.da/loc/jobs/${sent.jobId}-result.json`);
    assert.deepEqual(record.request.elements.map(({ name }) => name), ['hp-faq']);
    assert.deepEqual(await world.localization.checkJobs([TARGET]), [{ ...TARGET, state: 'waiting' }]);

    world.jobs.set(`zen:${sent.jobId}-result`, {
      elements: [
        { name: 'hp-faq', index: 0, data: { items: [{ q: 'Q1?', a: 'A1.' }] } },
        { name: 'hp-hero', index: 0, data: { title: 'not allowed' } },
      ],
    });
    assert.deepEqual(await world.localization.checkJobs([TARGET]), [{ ...TARGET, state: 'ready' }]);
    const ready = await world.localization.page(TARGET.site, TARGET.path);
    assert.deepEqual(ready.status.sync, ['ready to save']);

    const saved = await world.localization.execute({ ...TARGET, action: 'save' });
    assert.equal(saved.ok, true, saved.error);
    const json = jsonOf(world.calls.content[0]);
    assert.deepEqual(json.data['hp-faq'], [{ items: [{ q: 'Q1?', a: 'A1.' }] }]);
    assert.equal(json.data['hp-hero'][0].title, 'Hello world');

    const after = await world.localization.page(TARGET.site, TARGET.path);
    assert.equal(after.status.relationship, 'structured content');
    assert.equal(after.chain[0].info.job, null);
  });

  it('refuses to overwrite a hand-made schema that uses the page schema name', async () => {
    const world = createWorld({ schemas: { 'hp-hero': HERO, 'email-page': { type: 'object' } } });
    const result = await world.localization.execute({ ...TARGET, action: 'structure' });
    assert.deepEqual(result, { ok: false, error: 'page-schema-conflict' });
  });

  it('settles run items that wait for the assistant', async () => {
    const world = createWorld();
    const run = await world.localization.propagate({ pages: [{ site: 'zen', path: '/index.html' }] });
    const item = run.items.find((each) => each.path === TARGET.path);
    assert.equal(item.state, 'waiting for assistant');
    assert.equal(item.action, 'structure');
  });
});
