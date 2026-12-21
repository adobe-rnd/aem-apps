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
  channelsFor, expandUrl, fitScreen,
} from '../../../../tools/plugins/sc-live/channels.js';
import {
  createBridge, toEditorPointer, toRecordPointer,
} from '../../../../tools/plugins/sc-live/bridge.js';
import {
  nxOrigin, parseHandshake, sitePath,
} from '../../../../tools/plugins/sc-live/editor.js';
import { createConfigReader, sheetRows } from '../../../../tools/plugins/sc-live/config.js';

const record = { org: 'acme', site: 'cafe', path: '/forms/products/café crème' };

describe('channels', () => {
  it('fills the URL template with encoded values', () => {
    assert.equal(
      expandUrl('https://{site}--{org}.example/product{path}?slug={slug}', record),
      'https://cafe--acme.example/product/forms/products/caf%C3%A9%20cr%C3%A8me?slug=caf%C3%A9%20cr%C3%A8me',
    );
  });

  it('frames only https pages, and http on localhost', () => {
    assert.equal(expandUrl('http://localhost:3000/{slug}', record), 'http://localhost:3000/caf%C3%A9%20cr%C3%A8me');
    assert.equal(expandUrl('http://example.com/', record), null);
    assert.equal(expandUrl(['javascript', 'alert(1)'].join(':'), record), null);
    assert.equal(expandUrl('not a url', record), null);
  });

  it('never lets the record choose the host the draft goes to', () => {
    assert.equal(expandUrl('https://main--{site}--{org}.aem.page{path}', record), 'https://main--cafe--acme.aem.page/forms/products/caf%C3%A9%20cr%C3%A8me');
    assert.equal(expandUrl('https://{slug}/x', { ...record, path: '/evil.example' }), null);
    assert.equal(expandUrl('https://a{path}', { ...record, path: '/.evil.example' }), 'https://a/.evil.example');
    assert.equal(expandUrl('{org}://x', record), null);
    assert.equal(expandUrl('https://{org}.example/', { ...record, org: 'evil.example#' }), null);
    assert.equal(expandUrl('https://{site}.example/', { ...record, site: 'a.b' }), null);
    const evil = { ...record, path: '/attacker.example/p' };
    ['https://{path}', 'https:///{slug}', 'https://\\{path}', 'https://{slug}{path}',
      'https://{path}@www.example.com/', 'https://', 'https://www.exa mple.com/']
      .forEach((template) => assert.equal(expandUrl(template, evil), null, template));
  });

  it('fills in an org or site name that holds an underscore', () => {
    assert.equal(
      expandUrl('https://main--{site}--{org}.aem.page{path}', { ...record, org: 'my_org', site: 'my_site' }),
      'https://main--my_site--my_org.aem.page/forms/products/caf%C3%A9%20cr%C3%A8me',
    );
  });

  it('refuses a template with a user name in the host', () => {
    assert.equal(expandUrl('https://user@www.example.com{path}', record), null);
  });

  it('never frames a page on the extension’s own origin', () => {
    const own = [{ schema: '*', label: 'Own', url: 'https://ext.example/page' }];
    const result = channelsFor(own, record, { selfOrigin: 'https://ext.example' });
    assert.deepEqual(result.channels, []);
    assert.deepEqual(result.skipped, [{ label: 'Own', reason: 'same-origin' }]);
    assert.equal(channelsFor(own, record, { selfOrigin: 'https://other.example' }).channels.length, 1);
  });

  const rows = [
    {
      schema: 'product', label: 'Store screen', url: 'https://screen.example{path}', device: 'Kiosk',
    },
    { schema: 'product', label: 'Broken', url: 'http://screen.example' },
    { schema: '*', label: 'Site', url: 'https://site.example{path}' },
  ];

  it('prefers the rows of the record schema', () => {
    const { channels, match, skipped } = channelsFor(rows, { ...record, schema: 'product' });
    assert.equal(match, 'schema');
    assert.deepEqual(channels.map((c) => [c.label, c.device]), [['Store screen', 'kiosk']]);
    assert.deepEqual(skipped, [{ label: 'Broken', reason: 'url' }]);
  });

  it('falls back to * rows, never to another schema', () => {
    assert.deepEqual(channelsFor(rows, { ...record, schema: 'event' }).channels.map((c) => c.label), ['Site']);
    assert.equal(channelsFor(rows.slice(0, 2), { ...record, schema: 'event' }).match, 'none');
  });

  it('scales a device screen down to the pane, never up', () => {
    assert.deepEqual(fitScreen('phone', { width: 195, height: 2000 }), { width: 390, height: 844, scale: 0.5 });
    assert.equal(fitScreen('phone', { width: 4000, height: 4000 }).scale, 1);
    assert.equal(fitScreen('fit', { width: 100, height: 100 }), null);
  });
});

describe('config', () => {
  const rows = [{ schema: '*', url: 'https://a.example' }];

  it('reads the sheet from a multi-sheet and a single-sheet config', () => {
    assert.deepEqual(sheetRows({ ':type': 'multi-sheet', 'sc-live': { data: rows } }), rows);
    assert.deepEqual(sheetRows({ ':type': 'sheet', ':sheetname': 'sc-live', data: rows }), rows);
    assert.equal(sheetRows({ ':type': 'sheet', ':sheetname': 'data', data: rows }), null);
    assert.equal(sheetRows({ ':type': 'multi-sheet', data: { data: rows } }), null);
    assert.equal(sheetRows(null), null);
  });

  it('reads the config with the token and says why it can’t', async () => {
    const reader = (status, body = {}) => createConfigReader({ org: 'acme', site: 'cafe' }, 'tok', async (url, init) => {
      assert.equal(url, 'https://admin.da.live/config/acme/cafe/');
      assert.equal(init.headers.Authorization, 'Bearer tok');
      return { status, ok: status < 300, json: async () => body };
    });
    assert.deepEqual(await reader(200, { 'sc-live': { data: rows } })(), rows);
    const reasons = await Promise.all([
      reader(401)(), reader(403)(), reader(404)(), reader(500)(), reader(200, {})(),
      createConfigReader({ org: 'acme', site: 'cafe' }, '')(),
      createConfigReader({ org: 'acme', site: 'cafe' }, 'tok', async () => { throw new Error('offline'); })(),
    ].map((p) => p.then(() => 'ok', (e) => e.reason)));
    assert.deepEqual(reasons, ['denied', 'denied', 'no-config', 'failed', 'no-sheet', 'no-token', 'failed']);
  });
});

describe('editor', () => {
  it('normalises the document path', () => {
    assert.equal(sitePath('forms/products/oat-milk.json'), '/forms/products/oat-milk');
    assert.equal(sitePath('/forms/products/'), '/forms/products');
  });

  it('accepts the handshake only from the parent on a trusted origin', () => {
    const parent = {};
    const port = { close() {} };
    const event = (origin, source = parent) => ({
      origin,
      source,
      ports: [port],
      data: {
        ready: true, context: { org: 'acme', site: 'cafe', path: '/forms/a' }, token: 't',
      },
    });
    assert.equal(parseHandshake(event('https://da.live'), { parent }).context.path, '/forms/a');
    assert.ok(parseHandshake(event('https://sclive--da-live--adobe.aem.live'), { parent }));
    assert.equal(parseHandshake(event('https://evil.example'), { parent }), null);
    assert.equal(parseHandshake(event('https://da.live', {}), { parent }), null);
  });

  it('loads da-nx from da.live unless a branch is asked for', () => {
    assert.equal(nxOrigin(''), 'https://da.live');
    assert.equal(nxOrigin('?nx=sclive'), 'https://sclive--da-nx--adobe.aem.live');
    assert.equal(nxOrigin('?nx=local'), 'http://localhost:6456');
    assert.equal(nxOrigin('?nx=evil.example/x'), 'https://da.live');
  });
});

describe('bridge', () => {
  it('maps pointers between the editor and the record', () => {
    assert.equal(toRecordPointer('/data/tastingNotes/1'), '/tastingNotes/1');
    assert.equal(toRecordPointer('/data'), '');
    assert.equal(toRecordPointer('/metadata/title'), null);
    assert.equal(toEditorPointer('/name'), '/data/name');
  });

  function setup({ capabilities = { liveData: 1, setSelection: 1, setValue: 1 } } = {}) {
    let push;
    const selected = [];
    const written = [];
    const actions = {
      subscribeLiveData: (callback) => { push = callback; return () => {}; },
      setSelection: async (pointer, options) => { selected.push([pointer, options]); },
      setValue: async (pointer, value, options) => { written.push([pointer, value, options]); },
    };
    const records = [];
    const bridge = createBridge({
      actions,
      editor: { capabilities, context: { path: '/forms/a' } },
      sitePath,
      onRecord: (r) => records.push(r),
    });
    return {
      bridge, push: (update) => push(update), selected, written, records,
    };
  }

  function fakeHost() {
    const sent = [];
    return {
      sent,
      sendRecord: (r) => sent.push(['record', r]),
      sendSelection: (s) => sent.push(['selection', s]),
    };
  }

  it('sends the draft of the open document, and the latest one to a new page', () => {
    const { bridge, push, records } = setup();
    const host = fakeHost();
    bridge.attach(host);
    push({
      path: '/forms/a.json',
      json: { metadata: { schemaName: 'product' }, data: { name: 'A' } },
      selection: { pointer: '/data/name' },
    });
    push({ path: '/forms/other', json: { data: { name: 'B' } } });
    assert.deepEqual(host.sent, [
      ['record', { path: '/forms/a', schema: 'product', data: { name: 'A' } }],
      ['selection', { path: '/forms/a', pointer: '/name' }],
    ]);
    assert.equal(records.length, 1);
    const next = fakeHost();
    bridge.attach(next);
    assert.deepEqual(next.sent, host.sent);
  });

  it('sends a selection change alone, without a record the website would render again', () => {
    const { bridge, push, records } = setup();
    const host = fakeHost();
    bridge.attach(host);
    const json = { metadata: { schemaName: 'product' }, data: { name: 'A' } };
    push({ path: '/forms/a.json', json, selection: { pointer: '/data/name' } });
    push({ path: '/forms/a.json', json: structuredClone(json), selection: { pointer: '/data' } });
    push({ path: '/forms/a.json', json: { ...json, data: { name: 'B' } }, selection: { pointer: '/data' } });
    assert.deepEqual(host.sent, [
      ['record', { path: '/forms/a', schema: 'product', data: { name: 'A' } }],
      ['selection', { path: '/forms/a', pointer: '/name' }],
      ['selection', { path: '/forms/a', pointer: '' }],
      ['record', { path: '/forms/a', schema: 'product', data: { name: 'B' } }],
      ['selection', { path: '/forms/a', pointer: '' }],
    ]);
    assert.equal(records.length, 2);
  });

  it('selects a clicked field in the form, for the open document only', () => {
    const { bridge, push, selected } = setup();
    push({ path: '/forms/a.json', json: { data: {} } });
    bridge.select({ path: '/forms/a', pointer: '/tastingNotes/0' });
    bridge.select({ path: '/forms/b', pointer: '/name' });
    bridge.select({ path: '/forms/a', pointer: '/name', focus: false });
    assert.deepEqual(selected, [
      ['/data/tastingNotes/0', { path: '/forms/a.json' }],
      ['/data/name', { path: '/forms/a.json', focus: false }],
    ]);
  });

  it('writes text edited on the page to the form, for the open document only', () => {
    const { bridge, push, written } = setup();
    assert.equal(bridge.canEdit, true);
    push({ path: '/forms/a.json', json: { data: {} } });
    bridge.edit({ path: '/forms/a', pointer: '/name', value: 'Evening' });
    bridge.edit({ path: '/forms/b', pointer: '/name', value: 'Other' });
    bridge.edit({ path: '/forms/a', pointer: '/price', value: 12 });
    assert.deepEqual(written, [['/data/name', 'Evening', { path: '/forms/a.json' }]]);
    assert.equal(setup({ capabilities: { liveData: 1, setSelection: 1 } }).bridge.canEdit, false);
  });

  it('stays silent without live data', () => {
    const { bridge } = setup({ capabilities: {} });
    assert.equal(bridge.live, false);
  });
});
