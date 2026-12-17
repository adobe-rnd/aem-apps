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
import {
  ConfigError, createConfigReader, sheetRows,
} from '../../../../tools/plugins/kiosk-preview/extension/da-config.js';
import { pagesFor, supportsSchema, toPage } from '../../../../tools/plugins/kiosk-preview/content/config.js';
import { configNoteFor } from '../../../../tools/plugins/kiosk-preview/ui/guidance.js';

const context = { org: 'acme', site: 'kiosk' };

const rows = [
  {
    schema: 'roast', page: 'product', label: 'Product screen', device: 'kiosk',
  },
  {
    schema: 'roast', page: 'menu', label: 'Menu board', device: 'desktop',
  },
  {
    schema: 'roast', page: 'card', label: 'Mobile card', device: 'phone',
  },
  {
    schema: '*', page: 'product', label: 'Product screen', device: 'kiosk',
  },
];

const respond = (status, body) => async () => ({
  status, ok: status >= 200 && status < 300, json: async () => body,
});

describe('kiosk preview config reader', () => {
  it('reads the kiosk-preview sheet with the editor token', async () => {
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      return respond(200, { ':type': 'multi-sheet', 'kiosk-preview': { data: rows } })();
    };
    assert.deepEqual(await createConfigReader(context, 'secret', fetchFn)(), rows);
    assert.equal(calls[0].url, 'https://admin.da.live/config/acme/kiosk/');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer secret');
  });

  it('rejects with a reason the UI can explain', async () => {
    const reason = (reader) => reader().then(
      () => assert.fail('expected an error'),
      (error) => {
        assert.ok(error instanceof ConfigError);
        return error.reason;
      },
    );
    assert.equal(await reason(createConfigReader(context, undefined, respond(200, {}))), 'no-token');
    assert.equal(await reason(createConfigReader(context, 't', respond(401))), 'denied');
    assert.equal(await reason(createConfigReader(context, 't', respond(403))), 'denied');
    assert.equal(await reason(createConfigReader(context, 't', respond(404))), 'no-config');
    assert.equal(await reason(createConfigReader(context, 't', respond(500))), 'failed');
    assert.equal(await reason(createConfigReader(context, 't', respond(200, { data: [] }))), 'no-sheet');
    const offline = async () => { throw new TypeError('Failed to fetch'); };
    assert.equal(await reason(createConfigReader(context, 't', offline)), 'failed');
  });

  it('keeps only object rows', () => {
    assert.deepEqual(sheetRows({ 'kiosk-preview': { data: [{ page: 'menu' }, null, 'x'] } }), [{ page: 'menu' }]);
    assert.equal(sheetRows({ other: { data: [] } }), null);
  });
});

describe('kiosk preview pages', () => {
  it('uses the rows of the record schema, in sheet order', () => {
    const { pages, match } = pagesFor(rows, 'roast');
    assert.equal(match, 'schema');
    assert.deepEqual(pages.map((p) => `${p.page}:${p.device}`), ['product:kiosk', 'menu:desktop', 'card:phone']);
  });

  it('falls back to * rows for other schemas, and to nothing without them', () => {
    const other = pagesFor(rows, 'story');
    assert.equal(other.match, 'any');
    assert.deepEqual(other.pages.map((p) => p.page), ['product']);
    assert.equal(pagesFor(rows, undefined).match, 'any');
    assert.deepEqual(pagesFor(rows.slice(0, 3), 'story'), { pages: [], match: 'none', unknown: [] });
  });

  it('fills in defaults and reports pages this app cannot render', () => {
    assert.deepEqual(toPage({ page: ' Menu ' }), { page: 'menu', label: 'Menu board', device: 'desktop' });
    assert.equal(toPage({ page: 'menu', device: 'tv' }).device, 'desktop');
    const { pages, unknown } = pagesFor([
      { schema: 'roast', page: 'poster' },
      { schema: 'roast', page: 'card' },
      { schema: 'roast', page: 'card', label: 'Again' },
    ], 'roast');
    assert.deepEqual(pages.map((p) => p.label), ['Mobile card']);
    assert.deepEqual(unknown, ['poster']);
  });

  it('explains in the bar where the pages come from', () => {
    assert.match(configNoteFor({ config: { state: 'loading' } }).text, /Reading/);
    const error = (r) => configNoteFor({ config: { state: 'error', error: new ConfigError(r) } });
    assert.match(error('no-token').text, /from the editor/);
    assert.equal(error('denied').tone, 'warn');
    assert.match(error('no-sheet').text, /kiosk-preview sheet/);
    assert.match(configNoteFor({ config: { state: 'ready', match: 'none' }, schemaName: 'story' }).text, /story or \*/);
    assert.match(configNoteFor({ config: { state: 'ready', match: 'schema', unknown: ['poster'] } }).text, /poster/);
    assert.equal(configNoteFor({ config: { state: 'ready', match: 'schema', unknown: [] } }), null);
  });
});

describe('supportsSchema', () => {
  const sheet = [
    { schema: 'roast', page: 'product' },
    { schema: 'menu', page: 'menu' },
  ];

  it('shows the schemas the sheet has pages for', () => {
    const config = { state: 'ready', rows: sheet };
    assert.equal(supportsSchema(config, 'roast'), true);
    assert.equal(supportsSchema(config, 'adventure'), false);
    assert.equal(supportsSchema({ state: 'ready', rows: [...sheet, { schema: '*', page: 'product' }] }, 'adventure'), true);
  });

  it('shows any schema without a sheet, and waits while the sheet loads', () => {
    assert.equal(supportsSchema({ state: 'error', error: new Error('404') }, 'adventure'), true);
    assert.equal(supportsSchema({ state: 'loading' }, 'roast'), undefined);
    assert.equal(supportsSchema(undefined, 'roast'), undefined);
  });
});
