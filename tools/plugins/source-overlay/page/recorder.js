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
// Early network recorder. Classic script, self-contained. It wraps fetch, XHR and
// sendBeacon so the overlay can say which block made which request. It never changes
// what the wrapped calls do and never throws into page code.
/* eslint-disable no-underscore-dangle -- the log's global name is part of the protocol */
(() => {
  if (window.__aemSourceOverlayLog) return;

  const MAX_ENTRIES = 1000;
  const MAX_BODY = 200 * 1024;
  const MAX_JSON = 2 * 1024 * 1024;
  const STACK_LIMIT = 50;
  const STACK_LINES = 40;
  const EDGE_PATH = /\/ee\/(?:[^/]+\/)?v\d+\/(?:interact|collect)/;
  const FRAME_URL = /https?:\/\/[^\s()]+?\.js(?=[?#:)\s]|$)/;
  const log = { started: Date.now(), entries: [], wrappers: [] };
  window.__aemSourceOverlayLog = log;

  function safe(fn) {
    try {
      return fn();
    } catch (e) {
      return undefined;
    }
  }

  function absolute(url) {
    return safe(() => new URL(String(url), window.location.href).href) || String(url);
  }

  function isEdge(url) {
    return !!safe(() => EDGE_PATH.test(new URL(url).pathname));
  }

  function smallEnough(text, max) {
    return typeof text === 'string' && text.length <= max;
  }

  // Called while the page's own frames are still on the stack.
  function begin(kind, method, url) {
    const { stackTraceLimit } = Error;
    let stack;
    try {
      Error.stackTraceLimit = STACK_LIMIT;
      stack = new Error().stack;
    } finally {
      Error.stackTraceLimit = stackTraceLimit;
    }
    return {
      kind,
      method: String(method || 'GET').toUpperCase(),
      url: absolute(url),
      stack: String(stack || '').split('\n').slice(0, STACK_LINES).join('\n'),
      t: Date.now() - log.started,
    };
  }

  function finish(call, fields) {
    if (log.entries.length >= MAX_ENTRIES) {
      log.dropped = (log.dropped || 0) + 1;
      return null;
    }
    const entry = { ...call, ...fields };
    log.entries.push(entry);
    return entry;
  }

  // clone() has to run before the page reads the body, so it runs in the executor.
  function readJson(response) {
    return new Promise((resolve) => { resolve(response.clone().text()); })
      .then((text) => (smallEnough(text, MAX_JSON) ? JSON.parse(text) : undefined))
      .catch(() => undefined);
  }

  function readBody(data) {
    if (typeof data === 'string') return Promise.resolve(data);
    if (data && typeof data.text === 'function') return Promise.resolve(data.text()).catch(() => '');
    return Promise.resolve('');
  }

  // Monitoring scripts (Dynatrace, New Relic, ...) wrap fetch after us, so their frames sit
  // between the caller and us on every stack. Note which scripts replace fetch so the
  // overlay can look past them.
  function watchWrappers() {
    let current = window.fetch;
    safe(() => Object.defineProperty(window, 'fetch', {
      configurable: true,
      enumerable: true,
      get: () => current,
      set: (fn) => {
        safe(() => {
          const href = String(new Error().stack || '').split('\n')
            .map((line) => (line.match(FRAME_URL) || [])[0])
            .find((url) => url && !url.endsWith('/page/recorder.js'));
          if (href && !log.wrappers.includes(href)) log.wrappers.push(href);
        });
        current = fn;
      },
    }));
  }

  function wrapFetch() {
    const nativeFetch = window.fetch;
    if (typeof nativeFetch !== 'function') return;
    window.fetch = function recordedFetch(...args) {
      const call = safe(() => {
        const [input, init] = args;
        const url = (input && input.url) || input;
        const c = begin('fetch', (init && init.method) || (input && input.method), url);
        if (isEdge(c.url) && init && smallEnough(init.body, MAX_BODY)) c.body = init.body;
        return c;
      });
      const promise = nativeFetch.apply(this, args);
      if (!call || !promise || typeof promise.then !== 'function') return promise;
      // The page gets the derived promise: a rejection it ignores stays unhandled.
      return promise.then((response) => {
        safe(() => {
          const type = response.headers && response.headers.get('content-type');
          const entry = finish(call, { status: response.status, type: type || '' });
          if (entry && isEdge(call.url)) {
            readJson(response).then((json) => { if (json !== undefined) entry.json = json; });
          }
        });
        return response;
      }, (error) => {
        safe(() => finish(call, { status: 0, type: '', error: String(error) }));
        throw error;
      });
    };
    watchWrappers();
  }

  function wrapXhr() {
    const proto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
    if (!proto) return;
    const nativeOpen = proto.open;
    const nativeSend = proto.send;
    const opened = new WeakMap();
    proto.open = function recordedOpen(...args) {
      safe(() => opened.set(this, { method: args[0], url: args[1] }));
      return nativeOpen.apply(this, args);
    };
    proto.send = function recordedSend(...args) {
      safe(() => {
        const info = opened.get(this);
        if (!info) return;
        const [body] = args;
        const call = begin('xhr', info.method, info.url);
        if (isEdge(call.url) && smallEnough(body, MAX_BODY)) call.body = body;
        this.addEventListener('loadend', () => safe(() => {
          finish(call, { status: this.status, type: this.getResponseHeader('content-type') || '' });
        }), { once: true });
      });
      return nativeSend.apply(this, args);
    };
  }

  function wrapBeacon() {
    const nav = window.navigator;
    if (!nav || typeof nav.sendBeacon !== 'function') return;
    const nativeBeacon = nav.sendBeacon;
    nav.sendBeacon = function recordedBeacon(...args) {
      const [url, data] = args;
      const call = safe(() => begin('beacon', 'POST', url));
      const queued = nativeBeacon.apply(this, args);
      if (call) {
        safe(() => {
          const entry = finish(call, { status: queued, type: (data && data.type) || '' });
          if (entry && isEdge(call.url)) {
            readBody(data).then((body) => { if (smallEnough(body, MAX_BODY)) entry.body = body; });
          }
        });
      }
      return queued;
    };
  }

  wrapFetch();
  wrapXhr();
  wrapBeacon();
})();
