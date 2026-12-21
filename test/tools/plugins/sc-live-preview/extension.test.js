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
  channelsFor, demoRows, expandUrl, fitScreen,
} from '../../../../tools/plugins/sc-live-preview/extension/channels.js';
import {
  createBridge, toEditorPointer, toRecordPointer,
} from '../../../../tools/plugins/sc-live-preview/extension/bridge.js';
import {
  nxOrigin, parseHandshake, sitePath,
} from '../../../../tools/plugins/sc-live-preview/extension/editor.js';

const record = { org: 'acme', site: 'cafe', path: '/forms/roasts/café decaf' };

describe('channels', () => {
  it('passes the extension’s nx on to the demo website, before its route', () => {
    assert.match(demoRows('')[0].url, /website\/index\.html#\/roast\{path\}$/);
    assert.match(demoRows('?nx=local')[0].url, /website\/index\.html\?nx=local#\/roast\{path\}$/);
  });

  it('fills the URL template with encoded values', () => {
    assert.equal(
      expandUrl('https://{site}--{org}.example/roast{path}?slug={slug}', record),
      'https://cafe--acme.example/roast/forms/roasts/caf%C3%A9%20decaf?slug=caf%C3%A9%20decaf',
    );
  });

  it('frames only https pages, and http on localhost', () => {
    assert.equal(expandUrl('http://localhost:3000/{slug}', record), 'http://localhost:3000/caf%C3%A9%20decaf');
    assert.equal(expandUrl('http://example.com/', record), null);
    assert.equal(expandUrl(['javascript', 'alert(1)'].join(':'), record), null);
    assert.equal(expandUrl('not a url', record), null);
  });

  const rows = [
    {
      schema: 'roast', label: 'Kiosk', url: 'https://kiosk.example{path}', device: 'Kiosk',
    },
    { schema: 'roast', label: 'Broken', url: 'http://kiosk.example' },
    { schema: '*', label: 'Site', url: 'https://site.example{path}' },
  ];

  it('prefers the rows of the record schema', () => {
    const { channels, match, skipped } = channelsFor(rows, { ...record, schema: 'roast' });
    assert.equal(match, 'schema');
    assert.deepEqual(channels.map((c) => [c.label, c.device]), [['Kiosk', 'kiosk']]);
    assert.deepEqual(skipped, ['Broken']);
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

describe('editor', () => {
  it('normalises the document path', () => {
    assert.equal(sitePath('forms/roasts/decaf.json'), '/forms/roasts/decaf');
    assert.equal(sitePath('/forms/roasts/'), '/forms/roasts');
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

  function setup({ capabilities = { liveData: 1, setSelection: 1 } } = {}) {
    let push;
    const selected = [];
    const actions = {
      subscribeLiveData: (callback) => { push = callback; return () => {}; },
      setSelection: async (pointer, options) => { selected.push([pointer, options]); },
    };
    const records = [];
    const bridge = createBridge({
      actions,
      editor: { capabilities, context: { path: '/forms/a' } },
      sitePath,
      onRecord: (r) => records.push(r),
    });
    return {
      bridge, push: (update) => push(update), selected, records,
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
      json: { metadata: { schemaName: 'roast' }, data: { name: 'A' } },
      selection: { pointer: '/data/name' },
    });
    push({ path: '/forms/other', json: { data: { name: 'B' } } });
    assert.deepEqual(host.sent, [
      ['record', { path: '/forms/a', schema: 'roast', data: { name: 'A' } }],
      ['selection', { path: '/forms/a', pointer: '/name' }],
    ]);
    assert.equal(records.length, 1);
    const next = fakeHost();
    bridge.attach(next);
    assert.deepEqual(next.sent, host.sent);
  });

  it('selects a clicked field in the form, for the open document only', () => {
    const { bridge, push, selected } = setup();
    push({ path: '/forms/a.json', json: { data: {} } });
    bridge.select({ path: '/forms/a', pointer: '/tastingNotes/0' });
    bridge.select({ path: '/forms/b', pointer: '/name' });
    assert.deepEqual(selected, [['/data/tastingNotes/0', { path: '/forms/a.json' }]]);
  });

  it('stays silent without live data', () => {
    const { bridge } = setup({ capabilities: {} });
    assert.equal(bridge.live, false);
  });
});
