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
/* eslint-disable no-underscore-dangle -- the log's global name is part of the protocol */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadClassic } from './helpers.js';

const PAGE = 'https://main--site--org.aem.page/en/';
const EDGE = 'https://edge.adobedc.net/ee/v2/interact?dataStreamId=1';

function response(status, body, type = 'application/json') {
  return {
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? type : null) },
    clone: () => ({ text: async () => body }),
  };
}

// A new class per test: the recorder wraps the prototype it finds.
function makeXhr() {
  return class FakeXhr {
    constructor() {
      this.listeners = {};
      this.status = 0;
      this.type = 'text/plain';
    }

    open(method, url) {
      this.opened = [method, url];
    }

    send(body) {
      this.sent = body;
    }

    addEventListener(name, fn, options) {
      this.listeners[name] = fn;
      this.options = options;
    }

    getResponseHeader() {
      return this.type;
    }

    finish(status) {
      this.status = status;
      this.listeners.loadend();
    }
  };
}

function setup(overrides = {}) {
  const win = {
    location: { href: PAGE },
    fetch: async () => response(200, '{}'),
    XMLHttpRequest: makeXhr(),
    navigator: { sendBeacon: () => true },
    ...overrides,
  };
  loadClassic('page/recorder.js', { window: win });
  return { win };
}

const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('recorder', () => {
  it('creates the log and installs once', () => {
    const { win } = setup();
    const log = win.__aemSourceOverlayLog;
    assert.deepEqual(log.entries, []);
    assert.equal(typeof log.started, 'number');
    const wrapped = win.fetch;
    loadClassic('page/recorder.js', { window: win });
    assert.equal(win.fetch, wrapped);
    assert.equal(win.__aemSourceOverlayLog, log);
  });

  describe('fetch', () => {
    it('passes arguments and the result through unchanged', async () => {
      const result = response(200, '{}');
      const calls = [];
      const { win } = setup({ fetch: async (...args) => { calls.push(args); return result; } });
      const init = { method: 'POST' };
      assert.equal(await win.fetch('/api/x', init), result);
      assert.deepEqual(calls[0], ['/api/x', init]);
      assert.equal(calls[0][1], init);
    });

    it('hands the page the response object of the native call', async () => {
      const result = response(200, '{}');
      const { win } = setup({ fetch: () => Promise.resolve(result) });
      assert.equal(await win.fetch('/a'), result);
    });

    it('hands the page the rejection of the native call', async () => {
      const boom = new Error('offline');
      const { win } = setup({ fetch: () => Promise.reject(boom) });
      await assert.rejects(win.fetch('/a'), (error) => error === boom);
      assert.equal(win.__aemSourceOverlayLog.entries[0].error, 'Error: offline');
    });

    it('leaves a rejection the page never handles unhandled', async () => {
      const boom = new Error('ignored by the page');
      const { win } = setup({ fetch: () => Promise.reject(boom) });
      // node:test fails a test on an unhandled rejection, so take its listeners out for a moment
      const saved = process.listeners('unhandledRejection');
      process.removeAllListeners('unhandledRejection');
      const unhandled = new Promise((resolve) => { process.once('unhandledRejection', resolve); });
      try {
        win.fetch('/a');
        assert.equal(await unhandled, boom);
      } finally {
        saved.forEach((listener) => process.on('unhandledRejection', listener));
      }
    });

    it('returns a native result that is no promise as it is', () => {
      const result = { status: 200 };
      const { win } = setup({ fetch: () => result });
      assert.equal(win.fetch('/a'), result);
    });

    it('records method, absolute url, status, type, stack and time', async () => {
      const { win } = setup();
      await win.fetch('/api/prices?id=1');
      await tick();
      const [entry] = win.__aemSourceOverlayLog.entries;
      assert.equal(entry.kind, 'fetch');
      assert.equal(entry.method, 'GET');
      assert.equal(entry.url, 'https://main--site--org.aem.page/api/prices?id=1');
      assert.equal(entry.status, 200);
      assert.equal(entry.type, 'application/json');
      assert.match(entry.stack, /recordedFetch/);
      assert.ok(entry.stack.split('\n').length <= 40);
      assert.equal(typeof entry.t, 'number');
    });

    it('reads the method and url of a Request-like input', async () => {
      const { win } = setup();
      await win.fetch({ url: 'https://api.example.com/x', method: 'put' });
      await tick();
      const [entry] = win.__aemSourceOverlayLog.entries;
      assert.equal(entry.method, 'PUT');
      assert.equal(entry.url, 'https://api.example.com/x');
    });

    it('records status 0 and the error when the call rejects, and still rejects', async () => {
      const boom = new Error('offline');
      const { win } = setup({ fetch: () => Promise.reject(boom) });
      await assert.rejects(win.fetch('/a'), (error) => error === boom);
      await tick();
      const [entry] = win.__aemSourceOverlayLog.entries;
      assert.equal(entry.status, 0);
      assert.equal(entry.error, 'Error: offline');
    });

    it('keeps the body and parsed JSON of a Web SDK call', async () => {
      const edgeJson = { handle: [{ type: 'personalization:decisions', payload: [] }] };
      const { win } = setup({ fetch: async () => response(200, JSON.stringify(edgeJson)) });
      await win.fetch(EDGE, { method: 'POST', body: '{"events":[]}' });
      await tick();
      const [entry] = win.__aemSourceOverlayLog.entries;
      assert.equal(entry.body, '{"events":[]}');
      assert.deepEqual(entry.json, edgeJson);
    });

    it('does not keep bodies or JSON for other calls', async () => {
      const { win } = setup();
      await win.fetch('/api/x', { method: 'POST', body: '{"a":1}' });
      await tick();
      const [entry] = win.__aemSourceOverlayLog.entries;
      assert.equal('body' in entry, false);
      assert.equal('json' in entry, false);
    });

    it('skips an edge body that is no string or too long, and a response that is no JSON', async () => {
      const { win } = setup({ fetch: async () => response(200, 'not json') });
      await win.fetch(EDGE, { method: 'POST', body: new Uint8Array(2) });
      await win.fetch(EDGE, { method: 'POST', body: 'x'.repeat(200 * 1024 + 1) });
      await tick();
      win.__aemSourceOverlayLog.entries.forEach((entry) => {
        assert.equal('body' in entry, false);
        assert.equal('json' in entry, false);
      });
    });

    it('reads the response clone before the page can read the body', async () => {
      let bodyUsed = false;
      const res = {
        status: 200,
        headers: { get: () => 'application/json' },
        clone() {
          if (bodyUsed) throw new TypeError('body used');
          return { text: async () => '{"ok":true}' };
        },
      };
      const { win } = setup({ fetch: async () => res });
      win.fetch(EDGE, { method: 'POST', body: '{}' }).then(() => { bodyUsed = true; });
      await tick();
      assert.deepEqual(win.__aemSourceOverlayLog.entries[0].json, { ok: true });
    });

    it('throws what the native fetch throws', () => {
      const failure = new TypeError('bad');
      const { win } = setup({ fetch: () => { throw failure; } });
      assert.throws(() => win.fetch('/a'), (error) => error === failure);
    });

    it('works when recording itself fails', async () => {
      const broken = {
        status: 200,
        get headers() { throw new Error('headers'); },
        clone() { throw new Error('clone'); },
      };
      const { win } = setup({ fetch: async () => broken });
      assert.equal(await win.fetch(EDGE, { body: '{}' }), broken);
      await win.fetch({ get url() { throw new Error('url'); } });
      await tick();
    });
  });

  describe('stack', () => {
    const deep = (win, depth) => (depth ? deep(win, depth - 1) : win.fetch('/a'));

    it('keeps up to 40 lines of a deep call and puts the stack limit back', async () => {
      const { win } = setup();
      const before = Error.stackTraceLimit;
      await deep(win, 60);
      assert.equal(Error.stackTraceLimit, before);
      const [entry] = win.__aemSourceOverlayLog.entries;
      assert.equal(entry.stack.split('\n').length, 40);
      assert.match(entry.stack.split('\n').slice(-1)[0], /deep/);
    });
  });

  describe('XMLHttpRequest', () => {
    it('records the request when it ends, and keeps the native calls', () => {
      const { win } = setup();
      const xhr = new win.XMLHttpRequest();
      xhr.open('post', '/api/save');
      xhr.send('payload');
      assert.deepEqual(xhr.opened, ['post', '/api/save']);
      assert.equal(xhr.sent, 'payload');
      assert.equal(win.__aemSourceOverlayLog.entries.length, 0);
      xhr.finish(201);
      const [entry] = win.__aemSourceOverlayLog.entries;
      assert.equal(entry.kind, 'xhr');
      assert.equal(entry.method, 'POST');
      assert.equal(entry.url, 'https://main--site--org.aem.page/api/save');
      assert.equal(entry.status, 201);
      assert.equal(entry.type, 'text/plain');
      assert.match(entry.stack, /recordedSend/);
      assert.deepEqual(xhr.options, { once: true });
    });

    it('keeps the body of a Web SDK call', () => {
      const { win } = setup();
      const xhr = new win.XMLHttpRequest();
      xhr.open('POST', EDGE);
      xhr.send('{"events":[]}');
      xhr.finish(200);
      assert.equal(win.__aemSourceOverlayLog.entries[0].body, '{"events":[]}');
    });

    it('ignores a send without open', () => {
      const { win } = setup();
      const xhr = new win.XMLHttpRequest();
      xhr.send(null);
      assert.equal(xhr.sent, null);
      assert.deepEqual(win.__aemSourceOverlayLog.entries, []);
    });
  });

  describe('sendBeacon', () => {
    it('records the returned boolean and passes the result through', () => {
      const { win } = setup({ navigator: { sendBeacon: () => false } });
      assert.equal(win.navigator.sendBeacon('/rum', 'data'), false);
      const [entry] = win.__aemSourceOverlayLog.entries;
      assert.equal(entry.kind, 'beacon');
      assert.equal(entry.method, 'POST');
      assert.equal(entry.url, 'https://main--site--org.aem.page/rum');
      assert.equal(entry.status, false);
    });

    it('keeps string and Blob bodies of Web SDK calls', async () => {
      const { win } = setup();
      win.navigator.sendBeacon(EDGE, '{"a":1}');
      win.navigator.sendBeacon(EDGE, { type: 'application/json', text: async () => '{"b":2}' });
      await tick();
      assert.deepEqual(win.__aemSourceOverlayLog.entries.map((e) => e.body), ['{"a":1}', '{"b":2}']);
    });

    it('is left alone when the browser has no sendBeacon', () => {
      const { win } = setup({ navigator: {} });
      assert.equal(win.navigator.sendBeacon, undefined);
    });
  });

  it('stops at 1000 entries and counts what it dropped', async () => {
    const { win } = setup();
    for (let i = 0; i < 1003; i += 1) win.navigator.sendBeacon(`/b/${i}`, '');
    const log = win.__aemSourceOverlayLog;
    assert.equal(log.entries.length, 1000);
    assert.equal(log.entries[999].url.endsWith('/b/999'), true);
    assert.equal(log.dropped, 3);
  });
});

describe('fetch wrappers', () => {
  it('notes scripts that replace fetch after it and keeps their fetch working', async () => {
    const rum = 'https://js-cdn.dynatrace.com/jstag/abc/complete.js';
    // the recorder reads the stack of an Error made in the fetch setter
    const stack = `Error\n    at set (${PAGE}page/recorder.js:1:1)\n    at wrap (${rum}:3:100)`;
    const win = {
      location: { href: PAGE },
      fetch: async () => response(200, '{}'),
      XMLHttpRequest: makeXhr(),
      navigator: { sendBeacon: () => true },
    };
    loadClassic('page/recorder.js', { window: win, Error: function StackError() { this.stack = stack; } });
    const recorded = win.fetch;
    win.fetch = function rumFetch(...args) { return recorded.apply(this, args); };
    assert.notEqual(win.fetch, recorded);
    assert.deepEqual(win.__aemSourceOverlayLog.wrappers, [rum]);
    assert.equal((await win.fetch(`${PAGE}data.json`)).status, 200);
    assert.equal(win.__aemSourceOverlayLog.entries.length, 1);
  });
});
