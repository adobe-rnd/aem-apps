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
  subscribeLiveData, supportsLiveData,
} from '../../../../tools/plugins/kiosk-preview/extension/live-data.js';
import {
  loadHostActions, sdkUrl, SDK_URL,
} from '../../../../tools/plugins/kiosk-preview/extension/host-sdk.js';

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
  const json = { metadata: { schemaName: 'roast' }, data: { name: 'Decaf' } };

  function fakeActions() {
    const actions = { unsubscribed: false };
    actions.subscribeLiveData = (callback) => {
      actions.send = callback;
      return () => { actions.unsubscribed = true; };
    };
    return actions;
  }

  it('forwards the data of its own document only, and unsubscribes', () => {
    const actions = fakeActions();
    const received = [];
    const unsubscribe = subscribeLiveData(
      { actions, context, capabilities: { liveData: 1 } },
      (live) => received.push(live),
    );
    actions.send({ path: '/other', json: { data: {} } });
    actions.send({ path: context.path, json });
    actions.send({ path: context.path, json: null });
    assert.deepEqual(received, [json, null]);
    unsubscribe();
    assert.equal(actions.unsubscribed, true);
  });

  it('needs the editor capability and an SDK with subscribeLiveData', () => {
    const actions = fakeActions();
    assert.equal(supportsLiveData({ actions, capabilities: { liveData: 1 } }), true);
    assert.equal(supportsLiveData({ actions, capabilities: {} }), false);
    assert.equal(supportsLiveData({ actions: {}, capabilities: { liveData: 1 } }), false);
    assert.equal(supportsLiveData({ actions: null, capabilities: { liveData: 1 } }), false);
    subscribeLiveData({ actions, context, capabilities: {} }, () => {})();
    assert.equal(actions.send, undefined);
  });
});

describe('DA SDK', () => {
  it('loads the SDK from da.live, or from the da-nx branch in ?nx=', () => {
    assert.equal(sdkUrl(''), SDK_URL);
    assert.equal(sdkUrl('?nx=sclive'), 'https://sclive--da-nx--adobe.aem.live/nx/utils/sdk.js');
    assert.equal(sdkUrl('?nx=local'), 'http://localhost:6456/nx/utils/sdk.js');
    ['evil.example/x', 'a.b', 'UPPER', '-x', 'x--y--z/']
      .forEach((nx) => assert.equal(sdkUrl(`?nx=${encodeURIComponent(nx)}`), SDK_URL, nx));
  });

  it('builds the host actions on the handshake port', async () => {
    const editor = { port: {}, capabilities: { liveData: 1 } };
    let loaded;
    const actions = await loadHostActions(editor, {
      url: 'https://sdk.example/sdk.js',
      load: async (url) => {
        loaded = url;
        return { createHostActions: (opts) => ({ opts }) };
      },
    });
    assert.equal(loaded, 'https://sdk.example/sdk.js');
    assert.equal(actions.opts.port, editor.port);
    assert.equal(actions.opts.capabilities, editor.capabilities);
  });

  it('resolves null when the SDK does not load', async () => {
    /* eslint-disable no-console */
    const { warn } = console;
    console.warn = () => {};
    try {
      const actions = await loadHostActions({ port: {}, capabilities: {} }, {
        url: SDK_URL,
        load: () => Promise.reject(new Error('offline')),
      });
      assert.equal(actions, null);
    } finally {
      console.warn = warn;
    }
    /* eslint-enable no-console */
  });
});
