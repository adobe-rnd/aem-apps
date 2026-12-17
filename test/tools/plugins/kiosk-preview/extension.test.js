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
  isEditorOrigin, parseHandshake, toContext, waitForEditor,
} from '../../../../tools/plugins/kiosk-preview/extension/handshake.js';
import {
  reportPreviewSupport, subscribeLiveData, toLiveData,
} from '../../../../tools/plugins/kiosk-preview/extension/live-data.js';

const parent = {};
const context = { org: 'acme', site: 'kiosk', path: '/roasts/decaf' };

function readyEvent(overrides = {}) {
  const { port1, port2 } = new MessageChannel();
  return {
    event: {
      source: parent,
      origin: 'https://da.live',
      data: {
        ready: true, context, capabilities: { liveData: 1 }, token: 'secret',
      },
      ports: [port2],
      ...overrides,
    },
    port1,
    port2,
  };
}

const nextMessage = (port) => new Promise((resolve) => {
  port.addEventListener('message', ({ data }) => resolve(data), { once: true });
  port.start();
});

describe('handshake', () => {
  it('accepts a ready message from the trusted parent and keeps the token out of reach', () => {
    const { event, port1, port2 } = readyEvent();
    const editor = parseHandshake(event, { parent });
    assert.deepEqual(editor.context, context);
    assert.equal(editor.capabilities.liveData, 1);
    assert.equal(editor.port, port2);
    assert.equal(JSON.stringify(editor).includes('secret'), false);
    assert.equal(Object.values(editor).includes('secret'), false);
    assert.equal(typeof editor.readConfig, 'function');
    port1.close();
  });

  it('ignores other origins, other windows and messages without a port', () => {
    assert.equal(parseHandshake(readyEvent({ origin: 'https://evil.example' }).event, { parent }), null);
    assert.equal(parseHandshake(readyEvent({ source: {} }).event, { parent }), null);
    assert.equal(parseHandshake(readyEvent({ ports: [] }).event, { parent }), null);
    assert.equal(parseHandshake(readyEvent({ data: { action: 'x' } }).event, { parent }), null);
  });

  it('trusts da.live and DA Live branch previews, nothing that only looks like them', () => {
    ['https://da.live', 'https://sclive--da-live--adobe.aem.live', 'https://main--da-live--adobe.aem.page']
      .forEach((origin) => assert.equal(isEditorOrigin(origin), true, origin));
    [
      'http://sclive--da-live--adobe.aem.live',
      'https://sclive--da-live--evil.aem.live',
      'https://x.sclive--da-live--adobe.aem.live',
      'https://sclive--da-live--adobe.aem.live.evil.example',
      'https://da.live.evil.example',
    ].forEach((origin) => assert.equal(isEditorOrigin(origin), false, origin));
  });

  it('reads the older project/repo names and normalizes the path', () => {
    assert.deepEqual(
      toContext({ project: { org: 'acme', repo: 'kiosk', path: 'roasts/decaf' } }),
      context,
    );
    assert.equal(toContext({ context: { org: 'acme', path: '/x' } }), null);
  });

  it('resolves null when not framed or when no editor connects in time', async () => {
    const top = { addEventListener() {}, removeEventListener() {} };
    top.parent = top;
    assert.equal(await waitForEditor({ win: top }), null);

    const framed = { ...top, parent };
    assert.equal(await waitForEditor({ win: framed, timeout: 5 }), null);
  });

  it('resolves with the first trusted handshake and stops listening', async () => {
    let listener;
    const win = {
      parent,
      addEventListener: (_type, fn) => { listener = fn; },
      removeEventListener: () => { listener = undefined; },
    };
    const pending = waitForEditor({ win, timeout: 1000 });
    listener(readyEvent({ origin: 'https://evil.example' }).event);
    const { event, port1 } = readyEvent();
    listener(event);
    const editor = await pending;
    assert.equal(editor.origin, 'https://da.live');
    assert.equal(listener, undefined);
    port1.close();
  });
});

describe('live data', () => {
  it('accepts liveData for its own document only', () => {
    const json = { metadata: { schemaName: 'roast' }, data: { name: 'A' } };
    const message = { action: 'liveData', path: '/a', json };
    assert.deepEqual(toLiveData(message, '/a'), { path: '/a', json });
    assert.equal(toLiveData(message, '/b'), null);
    assert.equal(toLiveData({ ...message, json: { data: [] } }, '/a'), null);
    assert.equal(toLiveData({ ...message, action: 'other' }, '/a'), null);
    assert.equal(toLiveData({ action: 'liveData', path: '/a', json: null }, '/a').json, null);
  });

  it('subscribes over the port, forwards matching data and unsubscribes', async () => {
    const { port1: host, port2: port } = new MessageChannel();
    const editor = { port, context, capabilities: { liveData: 1 } };
    const received = [];
    const subscribed = nextMessage(host);
    const unsubscribe = subscribeLiveData(editor, (live) => received.push(live));
    assert.deepEqual(await subscribed, { action: 'subscribeLiveData' });

    const delivered = nextMessage(port);
    host.postMessage({ action: 'liveData', path: '/other', json: { data: {} } });
    host.postMessage({
      action: 'liveData', path: context.path, json: { metadata: { schemaName: 'roast' }, data: { name: 'Decaf' } },
    });
    await delivered;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    assert.deepEqual(received.map((json) => json.data), [{ name: 'Decaf' }]);

    const unsubscribed = nextMessage(host);
    unsubscribe();
    assert.deepEqual(await unsubscribed, { action: 'unsubscribeLiveData' });
    host.close();
    port.close();
  });

  it('does nothing when the editor has no liveData capability', () => {
    const { port1, port2 } = new MessageChannel();
    let posted = false;
    port2.postMessage = () => { posted = true; };
    subscribeLiveData({ port: port2, context, capabilities: {} }, () => {})();
    assert.equal(posted, false);
    port1.close();
    port2.close();
  });
});

describe('preview support', () => {
  it('answers editors that ask which schemas the app shows', () => {
    const posted = [];
    const port = { postMessage: (message) => posted.push(message) };
    reportPreviewSupport({ port, capabilities: { previewSupport: 1 } }, { schemaName: 'roast', supported: true });
    reportPreviewSupport({ port, capabilities: { previewSupport: 1 } }, { schemaName: 'adventure', supported: false });
    reportPreviewSupport({ port, capabilities: { liveData: 1 } }, { schemaName: 'roast', supported: true });
    reportPreviewSupport({ port, capabilities: { previewSupport: 1 } }, { supported: true });
    assert.deepEqual(posted, [
      { action: 'previewSupport', schemaName: 'roast', supported: true },
      { action: 'previewSupport', schemaName: 'adventure', supported: false },
    ]);
  });
});
