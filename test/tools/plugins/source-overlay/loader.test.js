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
import { readFileSync } from 'node:fs';
import {
  describe, it, beforeEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import sourceOverlay from '../../../../tools/plugins/source-overlay/loader.js';
import { FakeElement } from './helpers.js';

const PANEL = 'https://main--aem-apps--adobe-rnd.aem.page';
const BASE = `${PANEL}/tools/plugins/source-overlay/page/`;
const hello = (context = { owner: 'o' }) => ({
  ns: 'aem-source-overlay', v: 1, type: 'hello', context,
});

let listeners;
let injected;
let api;
let loadResult;
let stored;
let sidekicks;

// The page: a message listener list, script injection and a stand-in engine.
function setupPage({ session, scripts = 'load' } = {}) {
  listeners = [];
  injected = [];
  loadResult = scripts;
  stored = session ?? null;
  sidekicks = [];
  api = {
    ready: Promise.resolve(),
    configure: mock.fn(),
    register: mock.fn(),
    connect: mock.fn(),
  };
  global.window = { addEventListener: (type, fn) => listeners.push(fn) };
  global.sessionStorage = {
    getItem: () => { if (session instanceof Error) throw session; return stored; },
    setItem: (key, value) => { stored = value; },
    removeItem: () => { stored = null; },
  };
  global.document = {
    createElement: () => ({}),
    querySelectorAll: (selector) => (selector === 'aem-sidekick' ? sidekicks : []),
    head: {
      append(script) {
        injected.push(script.src);
        if (loadResult === 'never') return;
        setTimeout(() => {
          if (loadResult === 'error') script.onerror();
          else {
            if (script.src.endsWith('/engine.js')) global.window.aemSourceOverlay = api;
            script.onload();
          }
        }, 0);
      },
    },
  };
}

// A Sidekick as the real one nests it: aem-sidekick > plugin-action-bar > pinned buttons,
// each level in an open shadow root. The button is returned so that the test can add it later.
function addSidekick() {
  const sidekick = new FakeElement('aem-sidekick');
  const bar = new FakeElement('plugin-action-bar');
  sidekick.attachShadow().append(bar);
  const buttons = bar.attachShadow();
  const pinned = (id) => {
    const button = new FakeElement('sk-action-button');
    button.classList.add(id);
    button.click = mock.fn();
    buttons.append(button);
    return button;
  };
  sidekicks.push(sidekick);
  return pinned;
}

// By default the sender is an iframe of the page, like the Sidekick palette.
function send(data, origin = PANEL, source = { parent: global.window, postMessage: mock.fn() }) {
  return Promise.all(listeners.map((fn) => fn({ data, origin, source }))).then(() => source);
}

describe('loader', () => {
  beforeEach(() => setupPage());

  describe('recording', () => {
    const saved = (origin, since = Date.now()) => JSON.stringify({ record: true, origin, since });

    it('does nothing and resolves at once when not recording', async () => {
      await sourceOverlay();
      assert.deepEqual(injected, []);
      assert.equal(listeners.length, 1);
    });

    it('loads the recorder from a trusted origin and waits for it', async () => {
      setupPage({ session: saved(PANEL) });
      await sourceOverlay();
      assert.deepEqual(injected, [`${BASE}recorder.js`]);
    });

    it('does not load the recorder from an untrusted origin', async () => {
      setupPage({ session: saved('https://evil.example') });
      await sourceOverlay();
      assert.deepEqual(injected, []);
    });

    it('ignores a flag older than an hour or without a time', async () => {
      const hour = 60 * 60 * 1000;
      setupPage({ session: saved(PANEL, Date.now() - hour - 1000) });
      await sourceOverlay();
      assert.deepEqual(injected, []);
      setupPage({ session: JSON.stringify({ record: true, origin: PANEL }) });
      await sourceOverlay();
      assert.deepEqual(injected, []);
      setupPage({ session: saved(PANEL, Date.now() - hour + 60000) });
      await sourceOverlay();
      assert.equal(injected.length, 1);
    });

    it('does not load it when record is off', async () => {
      setupPage({ session: JSON.stringify({ record: false, origin: PANEL, since: Date.now() }) });
      await sourceOverlay();
      assert.deepEqual(injected, []);
    });

    it('ignores corrupt JSON, other values and a storage that throws', async () => {
      const values = ['{not json', 'null', '"text"', '5'];
      await Promise.all(values.map(async (session) => {
        setupPage({ session });
        await sourceOverlay();
        assert.deepEqual(injected, []);
      }));
      setupPage({ session: new Error('denied') });
      await sourceOverlay();
      assert.deepEqual(injected, []);
    });

    it('resolves when the recorder fails to load', async () => {
      setupPage({ session: saved(PANEL), scripts: 'error' });
      await sourceOverlay();
      assert.equal(injected.length, 1);
    });

    it('stops waiting for the recorder after 3 seconds', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      setupPage({ session: saved(PANEL), scripts: 'never' });
      let done = false;
      const result = sourceOverlay().then(() => { done = true; });
      await Promise.resolve();
      t.mock.timers.tick(2999);
      await Promise.resolve();
      assert.equal(done, false);
      t.mock.timers.tick(1);
      await result;
      assert.equal(done, true);
    });

    it('takes its origins from the call', async () => {
      setupPage({ session: saved('https://tools.example.com') });
      await sourceOverlay({ origins: [/^https:\/\/tools\.example\.com$/] });
      assert.deepEqual(injected, ['https://tools.example.com/tools/plugins/source-overlay/page/recorder.js']);
    });
  });

  describe('reopening the palette', () => {
    const MINUTE = 60 * 1000;
    const reopening = (record, at = Date.now(), id = 'source-overlay') => JSON.stringify({
      ...(record ? { record, origin: PANEL, since: Date.now() } : { record }),
      reopen: { id, at },
    });
    const pass = async (t, ms) => {
      for (let i = 0; i < ms / 250; i += 1) {
        t.mock.timers.tick(250);
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
      }
    };

    it('clicks the pinned button once when it shows up later', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
      setupPage({ session: reopening(false, 1000000) });
      const pinned = addSidekick();
      await sourceOverlay();
      await pass(t, 1000);
      const button = pinned('source-overlay');
      pinned('other-plugin');
      assert.equal(button.click.mock.callCount(), 0);
      await pass(t, 250);
      assert.equal(button.click.mock.callCount(), 1);
      await pass(t, 20000);
      assert.equal(button.click.mock.callCount(), 1);
    });

    it('does not wait for the button before it resolves', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
      setupPage({ session: reopening(false, 1000000) });
      let done = false;
      await sourceOverlay().then(() => { done = true; });
      assert.equal(done, true);
    });

    it('does not click for a reopen older than a minute, from the future or with a bad id', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
      const cases = [
        reopening(false, 1000000 - MINUTE - 1),
        reopening(false, 1000000 + 1),
        reopening(false, 1000000, 'a b'),
        reopening(false, 1000000, '.x'),
        reopening(false, 1000000, 5),
        JSON.stringify({ record: false, reopen: { id: 'source-overlay' } }),
        JSON.stringify({ record: false, reopen: 'source-overlay' }),
      ];
      await Promise.all(cases.map(async (session) => {
        setupPage({ session });
        const button = addSidekick()('source-overlay');
        await sourceOverlay();
        await pass(t, 2000);
        assert.equal(button.click.mock.callCount(), 0);
        assert.equal(stored, null);
      }));
    });

    it('clicks for a reopen of exactly a minute', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
      setupPage({ session: reopening(false, 1000000 - MINUTE) });
      const button = addSidekick()('source-overlay');
      await sourceOverlay();
      await pass(t, 250);
      assert.equal(button.click.mock.callCount(), 1);
    });

    it('removes the key when it was only there to reopen the palette', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
      setupPage({ session: reopening(false, 1000000) });
      await sourceOverlay();
      assert.equal(stored, null);
    });

    it('takes reopen out of the flag and keeps the recording', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: 1000000 });
      setupPage({ session: reopening(true, 1000000) });
      await sourceOverlay();
      assert.deepEqual(JSON.parse(stored), { record: true, origin: PANEL, since: 1000000 });
      assert.deepEqual(injected, [`${BASE}recorder.js`]);
    });

    it('drops a stale reopen from a recording flag too', async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: 1000000 });
      setupPage({ session: reopening(true, 1000000 - MINUTE - 1) });
      await sourceOverlay();
      assert.deepEqual(JSON.parse(stored), { record: true, origin: PANEL, since: 1000000 });
    });

    it('gives up after 20 seconds', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
      setupPage({ session: reopening(false, 1000000) });
      const pinned = addSidekick();
      await sourceOverlay();
      await pass(t, 20000);
      const button = pinned('source-overlay');
      await pass(t, 5000);
      assert.equal(button.click.mock.callCount(), 0);
    });

    it('finds the button when the Sidekick comes later, and ignores one without the class', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
      setupPage({ session: reopening(false, 1000000) });
      await sourceOverlay();
      await pass(t, 500);
      const other = addSidekick()('source-overlay-2');
      const button = addSidekick()('source-overlay');
      await pass(t, 250);
      assert.equal(other.click.mock.callCount(), 0);
      assert.equal(button.click.mock.callCount(), 1);
    });

    it('does not break the page when the storage or the DOM throws', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000000 });
      setupPage({ session: reopening(false, 1000000) });
      global.sessionStorage.removeItem = () => { throw new Error('denied'); };
      await sourceOverlay();
      setupPage({ session: reopening(false, 1000000) });
      global.document.querySelectorAll = () => { throw new Error('broken'); };
      await sourceOverlay();
      await pass(t, 25000);
    });
  });

  describe('hello', () => {
    it('ignores a hello from an untrusted origin', async () => {
      await sourceOverlay();
      const source = await send(hello(), 'https://evil.example');
      assert.deepEqual(injected, []);
      assert.equal(api.connect.mock.callCount(), 0);
      assert.equal(source.postMessage.mock.callCount(), 0);
    });

    it('ignores a hello from a window that opened the page', async () => {
      await sourceOverlay();
      const opener = { postMessage: mock.fn() };
      opener.parent = opener;
      await send(hello(), PANEL, opener);
      assert.deepEqual(injected, []);
      assert.equal(api.connect.mock.callCount(), 0);
      assert.equal(opener.postMessage.mock.callCount(), 0);
    });

    it('ignores a hello from the page itself and from a page that frames it', async () => {
      await sourceOverlay();
      await send(hello(), PANEL, global.window);
      await send(hello(), PANEL, { parent: {}, postMessage: mock.fn() });
      await send(hello(), PANEL, null);
      assert.deepEqual(injected, []);
      assert.equal(api.connect.mock.callCount(), 0);
    });

    it('accepts a hello from a frame of the page', async () => {
      await sourceOverlay();
      await send(hello());
      assert.equal(api.connect.mock.callCount(), 1);
    });

    it('trusts only the main branch by default', async () => {
      await sourceOverlay();
      await send(hello(), 'https://source-overlay--aem-apps--adobe-rnd.aem.page');
      assert.deepEqual(injected, []);
      await send(hello(), 'https://main--aem-apps--adobe-rnd.aem.live');
      assert.equal(injected.length, 1);
    });

    it('trusts the README Sidekick plugin URL by default', async () => {
      const readme = readFileSync(new URL('../../../../tools/plugins/source-overlay/README.md', import.meta.url), 'utf8');
      const section = readme.split(/^### /m).find((part) => part.startsWith('1. Add the plugin to the Sidekick config\n'));
      const snippet = section?.match(/^```json\n([\s\S]*?)\n```/m);
      assert.ok(snippet, 'Missing Sidekick config JSON in the README');
      const { url } = JSON.parse(snippet[1]);
      const { origin } = new URL(url);
      await sourceOverlay();
      await send(hello(), origin);
      assert.equal(api.connect.mock.callCount(), 1, `Loader did not connect to ${origin}`);
    });

    it('ignores other messages', async () => {
      await sourceOverlay();
      await send(undefined);
      await send('hello');
      await send({ ns: 'other', v: 1, type: 'hello' });
      await send({ ns: 'aem-source-overlay', v: 2, type: 'hello' });
      await send({ ns: 'aem-source-overlay', v: 1, type: 'scan' });
      assert.deepEqual(injected, []);
    });

    it('loads the engine from the origin that said hello, configures it and connects', async () => {
      await sourceOverlay({ config: { ajo: { tenant: 'acme' } } });
      const context = { owner: 'acme', repo: 'www' };
      const source = await send(hello(context));
      assert.deepEqual(injected, [`${BASE}engine.js`]);
      assert.deepEqual(api.configure.mock.calls[0].arguments, [{ ajo: { tenant: 'acme' } }]);
      assert.deepEqual(api.connect.mock.calls[0].arguments, [source, PANEL, context]);
    });

    it('loads the engine once for repeated hellos', async () => {
      await sourceOverlay();
      await Promise.all([send(hello()), send(hello()), send(hello())]);
      await send(hello());
      assert.equal(injected.length, 1);
      assert.equal(api.configure.mock.callCount(), 1);
      assert.equal(api.connect.mock.callCount(), 4);
    });

    it('answers with an error when the engine does not load, and tries again on the next hello', async () => {
      setupPage({ scripts: 'error' });
      await sourceOverlay();
      const source = await send(hello());
      const [message, origin] = source.postMessage.mock.calls[0].arguments;
      assert.deepEqual(message, {
        ns: 'aem-source-overlay',
        v: 1,
        type: 'error',
        message: `Could not load ${BASE}engine.js`,
      });
      assert.equal(origin, PANEL);
      loadResult = 'load';
      await send(hello());
      assert.equal(injected.length, 2);
      assert.equal(api.connect.mock.callCount(), 1);
    });

    it('refuses a palette from another origin once an engine is loaded', async () => {
      const other = 'https://main--aem-apps--adobe-rnd.aem.live';
      await sourceOverlay();
      await send(hello());
      const source = await send(hello(), other);
      assert.equal(injected.length, 1);
      assert.match(source.postMessage.mock.calls[0].arguments[0].message, /loaded the Source overlay from https:\/\/main--.*\.aem\.page/);
      assert.equal(source.postMessage.mock.calls[0].arguments[1], other);
    });

    it('never takes a script URL from the message', async () => {
      await sourceOverlay();
      await send({ ...hello(), src: 'https://evil.example/x.js', url: 'https://evil.example/x.js' });
      assert.deepEqual(injected, [`${BASE}engine.js`]);
    });
  });

  describe('site adapters', () => {
    const adapter = (body) => `data:text/javascript,${encodeURIComponent(body)}`;

    it('calls the default export of each adapter with the API', async () => {
      const first = adapter('export default (api) => api.register({ id: "a" });');
      const second = adapter('export default async (api) => api.register({ id: "b" });');
      await sourceOverlay({ adapters: [first, second] });
      await send(hello());
      assert.deepEqual(api.register.mock.calls.map((c) => c.arguments[0].id).sort(), ['a', 'b']);
    });

    it('reports an adapter that fails to load as a note and goes on', async () => {
      const good = adapter('export default (api) => api.register({ id: "good" });');
      const bad = adapter('throw new Error("broken");');
      await sourceOverlay({ adapters: [bad, good] });
      await send(hello());
      assert.equal(api.connect.mock.callCount(), 1);
      const registered = api.register.mock.calls.map((c) => c.arguments[0]);
      assert.equal(registered.some((r) => r.id === 'good'), true);
      const notes = [];
      const loader = registered.find((r) => r.id === 'loader');
      assert.deepEqual(loader.collect({ note: (text) => notes.push(text) }), []);
      assert.match(notes[0], /Could not load the site adapter data:.*broken/);
    });

    it('ignores a module without a default function', async () => {
      await sourceOverlay({ adapters: [adapter('export const x = 1;')] });
      await send(hello());
      assert.equal(api.register.mock.callCount(), 0);
      assert.equal(api.connect.mock.callCount(), 1);
    });
  });
});
