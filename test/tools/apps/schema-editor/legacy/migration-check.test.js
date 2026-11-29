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
// LEGACY(step 2): tests of the migration check; retirement step 2 deletes them — see
// compatibility-and-retirement.md
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createDaSource } from '../../../../../tools/apps/schema-editor/adapters/da-source.js';
import { jsonFormat } from '../../../../../tools/apps/schema-editor/adapters/schema-json.js';
import { createSchemaRepository } from '../../../../../tools/apps/schema-editor/adapters/schemas.js';
import { createSourceBus } from '../../../../../tools/apps/schema-editor/adapters/source-bus.js';
import {
  BLOCKED, MUST_MIGRATE, UNCHECKED, createMigrationCheck,
} from '../../../../../tools/apps/schema-editor/adapters/legacy/migration-check.js';
import { SchemaCatalog } from '../../../../../tools/apps/schema-editor/core/catalog.js';
import { toDocumentSchema } from '../../../../../tools/deps/da-sc-sdk/dist/index.js';
import { createFakeSdk, json } from '../adapters/helpers/fake-sdk.js';

const SCHEMAS = 'https://api.aem.live/acme/sites/web/source/.da/forms/schemas';
const SITE = { org: 'acme', site: 'web' };
const ARTICLE = { type: 'object', title: 'Article', properties: {} };
const NOTES_PATH = '/acme/web/.da/forms/schemas/notes.html';
const ARTICLE_HTML_PATH = '/acme/web/.da/forms/schemas/article.html';
const LISTING = [
  { name: 'article.json', 'content-type': 'application/json' },
  { name: 'article.html', 'content-type': 'text/html' },
  { name: 'notes.html', 'content-type': 'text/html', 'last-modified': 'Tue, 03 Nov 2026 10:00:00 GMT' },
  { name: 'drafts/', 'content-type': 'application/folder' },
];

function setup(routes = {}) {
  const fake = createFakeSdk({
    hlx6: true,
    routes: {
      [`GET ${SCHEMAS}/`]: json(LISTING),
      [`GET ${SCHEMAS}/article.json`]: json(toDocumentSchema({ name: 'article', schema: ARTICLE })),
      ...routes,
    },
  });
  const events = [];
  const rum = (checkpoint, target) => events.push([checkpoint, target]);
  const source = createDaSource(createDaApi(fake.sdk).request, createSourceBus());
  const check = createMigrationCheck({ source, rum });
  const repository = createSchemaRepository(source, jsonFormat, check);
  const catalog = new SchemaCatalog({ ...SITE, repository });
  return {
    ...fake, repository, catalog, events,
  };
}

const blocked = { error: BLOCKED, blocked: true };
const blockedWrite = { ok: false, ...blocked };

describe('migration check (Helix 6)', () => {
  it('lists an .html schema with the migration mark, unless a .json schema has its name', async () => {
    const { repository, events } = setup();
    assert.deepEqual(await repository.list(SITE), {
      items: [
        { name: 'article', lastModified: undefined },
        {
          name: 'notes', lastModified: Date.UTC(2026, 10, 3, 10), mark: MUST_MIGRATE, blocked: BLOCKED,
        },
      ],
    });
    assert.equal(MUST_MIGRATE, 'Must be migrated');
    assert.deepEqual(events, [['sc-legacy-html', ARTICLE_HTML_PATH], ['sc-legacy-html', NOTES_PATH]]);
  });

  it('sends sc-legacy-html for an .html file that a .json schema hides, and does not block it', async () => {
    const { repository, events } = setup();
    const { items } = await repository.list(SITE);
    assert.deepEqual(items.map(({ name }) => name), ['article', 'notes']);
    assert.deepEqual(events[0], ['sc-legacy-html', ARTICLE_HTML_PATH]);
    assert.equal((await repository.read({ ...SITE, name: 'article' })).json.title, 'Article');
  });

  it('blocks every action on a marked schema, also delete, without a request', async () => {
    const { repository, catalog, requests } = setup();
    await repository.list(SITE);
    const listed = requests().length;
    const notes = { ...SITE, name: 'notes' };
    assert.deepEqual(await repository.read(notes), blocked);
    assert.deepEqual(await repository.save({ ...notes, json: ARTICLE }), blockedWrite);
    assert.deepEqual(await repository.remove(notes), blockedWrite);
    assert.deepEqual(await catalog.duplicate({ from: 'notes', name: 'copy' }), {
      ok: false, error: BLOCKED,
    });
    assert.deepEqual(await catalog.read('notes'), blocked);
    assert.deepEqual(await catalog.remove({ name: 'notes' }), { ok: false, error: BLOCKED });
    assert.deepEqual(await catalog.create({ name: 'notes', title: 'Notes' }), {
      ok: false, error: BLOCKED,
    });
    assert.equal(requests().length, listed);
    assert.equal((await repository.read({ ...SITE, name: 'article' })).json.title, 'Article');
  });

  it('blocks a schema that is only an .html file when it is opened by its link', async () => {
    const { repository, requests, events } = setup({
      [`GET ${SCHEMAS}/notes.html`]: () => new Response('<body></body>'),
    });
    const notes = { ...SITE, name: 'notes' };
    assert.deepEqual(await repository.read(notes), blocked);
    assert.deepEqual(events, [['sc-legacy-html', NOTES_PATH]]);
    assert.deepEqual(await repository.remove(notes), blockedWrite);
    assert.deepEqual(requests().map(({ method, url }) => `${method} ${url}`), [
      `GET ${SCHEMAS}/notes.json`,
      `GET ${SCHEMAS}/notes.html`,
    ]);
    assert.deepEqual(await repository.read({ ...SITE, name: 'gone' }), {
      error: 'Not found', status: 404, document: true,
    });
  });

  it('does not take a schema for missing when its .html file can\'t be read', async () => {
    await Promise.all([403, 500].map(async (status) => {
      const { repository, events } = setup({
        [`GET ${SCHEMAS}/notes.html`]: () => new Response('', { status }),
      });
      const notes = { ...SITE, name: 'notes' };
      assert.deepEqual(await repository.read(notes), { error: UNCHECKED, blocked: true });
      assert.deepEqual(events, []);
    }));
  });
});
