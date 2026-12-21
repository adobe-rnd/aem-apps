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
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { loadClassic, FakeElement, rect } from './helpers.js';

const PAGE = 'https://main--site--org.aem.page/en/home';
const PANEL_ORIGIN = 'https://source-overlay--aem-apps--adobe-rnd.aem.page';
const ENGINE_SRC = `${PANEL_ORIGIN}/tools/plugins/source-overlay/page/engine.js`;
const CONTEXT = { owner: 'org', repo: 'site', ref: 'main' };

class FakeObserver {
  constructor(callback) {
    this.callback = callback;
    FakeObserver.instances.push(this);
  }

  observe(target) {
    this.target = target;
  }

  disconnect() {
    this.disconnected = true;
  }
}
FakeObserver.instances = [];

// Loads the engine into a fake page and returns handles to poke at it.
function setupPage(options = {}) {
  const loaded = [];
  const windowListeners = {};
  const store = {};
  const reload = mock.fn();
  const documentElement = new FakeElement('html', { clientWidth: 1000 });
  const win = {
    location: { href: PAGE, reload },
    scrollX: 0,
    scrollY: 0,
    performance: { now: () => 1234 },
    history: { pushState() {}, replaceState() {} },
    addEventListener: (type, fn) => { windowListeners[type] = fn; },
    removeEventListener: (type) => { delete windowListeners[type]; },
  };
  win.location.toString = () => win.location.href;
  const frames = [];
  const sidekicks = [];
  const doc = {
    currentScript: { src: ENGINE_SRC },
    title: 'Home',
    readyState: options.readyState || 'complete',
    documentElement,
    createElement: (tag) => new FakeElement(tag),
    querySelectorAll: (selector) => {
      if (selector === 'iframe') return frames;
      if (selector === '[data-section-status]') return options.sections || [];
      return selector === 'aem-sidekick' ? sidekicks : [];
    },
    head: {
      append(script) {
        loaded.push(script.src);
        const fails = (options.failScripts || []).some((file) => script.src.endsWith(file));
        if (script.src.endsWith('/lib.js') && !fails) loadClassic('page/lib.js', { window: win });
        queueMicrotask(fails ? script.onerror : script.onload);
      },
    },
  };
  win.document = doc;
  FakeObserver.instances = [];
  const globals = {
    window: win,
    document: doc,
    MutationObserver: FakeObserver,
    ResizeObserver: FakeObserver,
    sessionStorage: {
      setItem: (key, value) => { store[key] = value; },
      removeItem: (key) => { delete store[key]; },
    },
    fetch: options.fetch || (async () => ({ ok: false })),
    DOMParser: function DOMParser() {
      this.parseFromString = (text) => ({ parsedFrom: text });
    },
    ...options.globals,
  };
  // The engine reads window.location.href; keep `location` a plain object.
  loadClassic('page/engine.js', globals);
  const panelWindow = { postMessage: mock.fn(), parent: win };
  const messages = () => panelWindow.postMessage.mock.calls.map((c) => c.arguments[0]);
  return {
    api: win.aemSourceOverlay,
    win,
    doc,
    documentElement,
    loaded,
    windowListeners,
    store,
    reload,
    frames,
    sidekicks,
    panelWindow,
    messages,
    ofType: (type) => messages().filter((m) => m.type === type),
    send: (data, source = panelWindow, origin = PANEL_ORIGIN) => {
      windowListeners.message({ data, source, origin });
    },
    msg: (type, extra = {}) => ({
      ns: 'aem-source-overlay', v: 1, type, ...extra,
    }),
    connect() {
      this.api.connect(panelWindow, PANEL_ORIGIN, CONTEXT);
    },
  };
}

const el = (box = [0, 0, 100, 50], props = {}) => new FakeElement('div', { rect: rect(...box), ...props });
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });

function adapter(id, collect, extra = {}) {
  return {
    id, kinds: { [id]: { label: id, color: '#123456' } }, collect, ...extra,
  };
}

describe('engine loading', () => {
  it('loads lib.js and the built-in adapters in order, from its own folder', async () => {
    const page = setupPage();
    await page.api.ready;
    const base = `${PANEL_ORIGIN}/tools/plugins/source-overlay/page/`;
    assert.deepEqual(page.loaded, [
      'lib.js',
      'adapters/content.js',
      'adapters/requests.js',
      'adapters/web-sdk.js',
      'adapters/optimizely.js',
      'adapters/page-code.js',
    ].map((file) => base + file));
    assert.equal(typeof page.api.lib.plainUrl, 'function');
    assert.equal(typeof page.api.version, 'string');
  });

  it('registers a note for a built-in adapter that does not load, and stays usable', async () => {
    const page = setupPage({ failScripts: ['adapters/requests.js', 'adapters/optimizely.js'] });
    await page.api.ready;
    assert.equal(page.loaded.length, 6);
    page.connect();
    const result = await page.api.scan();
    assert.deepEqual(result.notes, [
      { adapter: 'engine', text: 'Could not load adapters/requests.js' },
      { adapter: 'engine', text: 'Could not load adapters/optimizely.js' },
    ]);
  });

  it('rejects when lib.js does not load, and steps aside so a new engine can be injected', async () => {
    const failScripts = ['lib.js'];
    const page = setupPage({ failScripts });
    await assert.rejects(page.api.ready, /Could not load .*lib\.js/);
    assert.equal(page.loaded.length, 1);
    assert.equal(page.win.aemSourceOverlay, undefined);
    assert.equal(page.windowListeners.message, undefined);
    failScripts.length = 0;
    loadClassic('page/engine.js', { window: page.win, document: page.doc });
    await page.win.aemSourceOverlay.ready;
    assert.equal(typeof page.win.aemSourceOverlay.lib.plainUrl, 'function');
  });

  it('does nothing when it is loaded twice', () => {
    const page = setupPage();
    const first = page.win.aemSourceOverlay;
    loadClassic('page/engine.js', { window: page.win, document: page.doc });
    assert.equal(page.win.aemSourceOverlay, first);
  });
});

describe('register and configure', () => {
  it('replaces an adapter registered again, and the first kind definition wins', async () => {
    const page = setupPage();
    await page.api.ready;
    page.api.register(adapter('a', () => [{ kind: 'a', element: el(), label: 'old' }]));
    page.api.register({
      id: 'a',
      kinds: { a: { label: 'Other', color: '#000000' } },
      collect: () => [{ kind: 'a', element: el(), label: 'new' }],
    });
    page.connect();
    const result = await page.api.scan();
    assert.deepEqual(result.regions.map((r) => r.label), ['new']);
    assert.equal(result.kinds.find((k) => k.id === 'a').color, '#123456');
  });

  it('needs an id and a collect function', () => {
    const page = setupPage();
    assert.throws(() => page.api.register({ id: 'x' }), TypeError);
    assert.throws(() => page.api.register(), TypeError);
  });

  it('merges config one level deep', async () => {
    const page = setupPage();
    await page.api.ready;
    let seen;
    page.api.register(adapter('a', (ctx) => { seen = ctx.config; return []; }));
    page.api.configure({ ajo: { tenant: 'acme' }, plain: 1 });
    page.api.configure({ ajo: { sandbox: 'prod' }, plain: { now: 'object' } });
    await page.api.scan();
    assert.deepEqual(seen, { ajo: { tenant: 'acme', sandbox: 'prod' }, plain: { now: 'object' } });
  });
});

describe('connect', () => {
  it('replies ready with the kinds and the recorder state', async () => {
    const page = setupPage();
    await page.api.ready;
    page.api.register(adapter('a', () => [], { kinds: { a: { label: 'A', color: '#111111', dashed: true } } }));
    page.win.__aemSourceOverlayLog = { entries: [{}, {}], dropped: 1 };
    page.connect();
    const [ready] = page.ofType('ready');
    assert.equal(ready.ns, 'aem-source-overlay');
    assert.equal(ready.v, 1);
    assert.deepEqual(ready.kinds, [{
      id: 'a', label: 'A', color: '#111111', dashed: true,
    }]);
    assert.deepEqual(ready.recorder, { on: true, entries: 2, dropped: 1 });
    assert.equal(page.panelWindow.postMessage.mock.calls[0].arguments[1], PANEL_ORIGIN);
  });

  it('reports the recorder off when there is no log', async () => {
    const page = setupPage();
    await page.api.ready;
    page.connect();
    assert.deepEqual(page.ofType('ready')[0].recorder, { on: false, entries: 0, dropped: 0 });
  });

  it('is idempotent for the same window and replaces another one', async () => {
    const page = setupPage();
    await page.api.ready;
    page.connect();
    page.connect();
    assert.equal(page.ofType('ready').length, 2);
    assert.equal(FakeObserver.instances.filter((o) => o.target === page.documentElement).length, 1);
    const other = { postMessage: mock.fn() };
    page.api.connect(other, PANEL_ORIGIN, CONTEXT);
    assert.equal(other.postMessage.mock.callCount(), 1);
    page.send(page.msg('scan'));
    await tick();
    assert.equal(page.ofType('result').length, 0);
  });

  it('only listens to the connected window and origin', async () => {
    const page = setupPage();
    await page.api.ready;
    page.connect();
    page.send(page.msg('scan'), { postMessage() {} });
    page.send(page.msg('scan'), page.panelWindow, 'https://evil.example');
    page.send({ ns: 'other', v: 1, type: 'scan' });
    page.send({ ns: 'aem-source-overlay', v: 2, type: 'scan' });
    page.send(null);
    await tick();
    assert.equal(page.ofType('result').length, 0);
    page.send(page.msg('scan'));
    await tick();
    assert.equal(page.ofType('result').length, 1);
  });

  it('forgets the palette on bye', async () => {
    const page = setupPage();
    await page.api.ready;
    page.api.register(adapter('a', () => [{ kind: 'a', element: el() }]));
    page.connect();
    await page.api.scan();
    const layerHost = page.documentElement.children[0];
    page.send(page.msg('bye'));
    assert.equal(layerHost.removed, true);
    page.send(page.msg('scan'));
    await tick();
    assert.equal(page.ofType('result').length, 0);
    assert.equal(FakeObserver.instances[0].disconnected, true);
  });
});

describe('scan', () => {
  async function ready(options) {
    const page = setupPage(options);
    await page.api.ready;
    page.connect();
    return page;
  }

  it('runs adapters by order and gives each the context', async () => {
    const page = await ready();
    const seen = [];
    page.api.register(adapter('late', (ctx) => {
      seen.push(['late', ctx.regions.map((r) => r.label)]);
      return [];
    }, { order: 90 }));
    page.api.register(adapter('early', (ctx) => {
      seen.push([
        'early', ctx.pathname, ctx.docPath, ctx.origin, ctx.context, ctx.log, ctx.edge, ctx.started,
      ]);
      return [{ kind: 'early', element: el(), label: 'First' }];
    }, { order: 10 }));
    page.api.register(adapter('default', () => { seen.push(['default']); return []; }));
    await page.api.scan();
    assert.deepEqual(seen, [
      [
        'early', '/en/home', '/en/home', 'https://main--site--org.aem.page', CONTEXT, null, null, 1234,
      ],
      ['default'],
      ['late', ['First']],
    ]);
  });

  it('gives adapters the recorded log and an edge summary when recording', async () => {
    const page = await ready();
    page.win.__aemSourceOverlayLog = { entries: [] };
    let ctxSeen;
    page.api.register(adapter('a', (ctx) => { ctxSeen = ctx; return []; }));
    await page.api.scan();
    assert.deepEqual(ctxSeen.log, []);
    assert.equal(ctxSeen.edge.requests, 0);
  });

  it('builds the region list: ids, defaults, unknown kinds, regions without elements', async () => {
    const page = await ready();
    page.api.register(adapter('a', () => [
      { kind: 'a', element: el(), details: ['one', 2] },
      { kind: 'a', label: 'No element' },
      { kind: 'nope', element: el() },
      { kind: 'a', element: { nodeType: 3 }, label: 'Text node' },
      {
        kind: 'a', element: el(), label: 'Second', details: 'not an array',
      },
      null,
    ]));
    const result = await page.api.scan();
    assert.deepEqual(result.regions.map((r) => [r.id, r.label, r.details]), [
      ['r1', 'a', ['one', '2']],
      ['r2', 'Second', []],
    ]);
    assert.deepEqual(result.notes, [{ adapter: 'a', text: 'Left out a region of the unknown kind "nope"' }]);
    result.regions.forEach((r) => assert.equal('element' in r, false));
  });

  it('keeps only https and same-origin links', async () => {
    const page = await ready();
    page.api.register(adapter('a', () => [{
      kind: 'a',
      element: el(),
      links: [
        { label: 'ok', href: 'https://da.live/edit#/o/s/a' },
        { label: 'same origin', href: '/en/other' },
        { label: 'js', href: 'javascript:alert(1)' }, // eslint-disable-line no-script-url
        { label: 'data', href: 'data:text/html,x' },
        { label: 'http', href: 'http://other.example/' },
        { label: 'broken', href: 'https://' },
        { label: 'nothing' },
        'text',
      ],
    }]));
    const [region] = (await page.api.scan()).regions;
    assert.deepEqual(region.links, [
      { label: 'ok', href: 'https://da.live/edit#/o/s/a' },
      { label: 'same origin', href: 'https://main--site--org.aem.page/en/other' },
    ]);
  });

  it('turns a failing adapter into a note and carries on', async () => {
    const page = await ready();
    page.api.register(adapter('bad', () => { throw new Error('boom'); }, { order: 1 }));
    page.api.register(adapter('worse', async () => { throw new Error('async boom'); }, { order: 2 }));
    page.api.register(adapter('good', () => [{ kind: 'good', element: el() }], { order: 3 }));
    const result = await page.api.scan();
    assert.deepEqual(result.notes.map((n) => n.text), ['bad failed: boom', 'worse failed: async boom']);
    assert.equal(result.regions.length, 1);
  });

  it('gives each adapter 8 seconds', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = await ready();
    page.api.register(adapter('slow', () => new Promise(() => {}), { order: 1 }));
    page.api.register(adapter('after', () => [{ kind: 'after', element: el() }], { order: 2 }));
    const pending = page.api.scan();
    await Promise.resolve();
    t.mock.timers.tick(7999);
    await Promise.resolve();
    t.mock.timers.tick(1);
    const result = await pending;
    assert.deepEqual(result.notes, [{ adapter: 'slow', text: 'slow failed: took longer than 8 s' }]);
    assert.equal(result.regions.length, 1);
  });

  it('waits for the sections aem.js is still loading', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const section = el();
    section.dataset.sectionStatus = 'loading';
    const page = await ready({ sections: [section] });
    const scanned = mock.fn(() => []);
    page.api.register(adapter('a', scanned));
    const pending = page.api.scan();
    t.mock.timers.tick(1000);
    await Promise.resolve();
    assert.equal(scanned.mock.callCount(), 0);
    section.dataset.sectionStatus = 'loaded';
    t.mock.timers.tick(200);
    await pending;
    assert.equal(scanned.mock.callCount(), 1);
  });

  it('waits for the page load, and scans after 5 s whatever the page does', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const page = await ready({ readyState: 'interactive' });
    const scanned = mock.fn(() => []);
    page.api.register(adapter('a', scanned));
    const pending = page.api.scan();
    t.mock.timers.tick(4800);
    await Promise.resolve();
    assert.equal(scanned.mock.callCount(), 0);
    t.mock.timers.tick(200);
    await pending;
    assert.equal(scanned.mock.callCount(), 1);
  });

  it('attributes notes to the adapter and passes decisions through', async () => {
    const page = await ready();
    page.api.register(adapter('a', (ctx) => {
      ctx.note('hello');
      ctx.decisions.push({ provider: 'TGT' });
      return [];
    }));
    const result = await page.api.scan();
    assert.deepEqual(result.notes, [{ adapter: 'a', text: 'hello' }]);
    assert.deepEqual(result.decisions, [{ provider: 'TGT' }]);
  });

  it('counts regions per kind and describes the page', async () => {
    const page = await ready();
    page.api.register(adapter('a', () => [{ kind: 'a', element: el() }, { kind: 'a', element: el() }]));
    page.api.register(adapter('b', () => []));
    const result = await page.api.scan();
    assert.deepEqual(result.page, { url: PAGE, title: 'Home' });
    assert.deepEqual(result.recorder, { on: false, entries: 0, dropped: 0 });
    assert.deepEqual(result.kinds.map((k) => [k.id, k.count]), [['a', 2], ['b', 0]]);
  });

  it('gives the palette the page URL without query and fragment', async () => {
    const page = await ready();
    page.win.location.href = `${PAGE}?token=abc#top`;
    const result = await page.api.scan();
    assert.deepEqual(result.page, { url: PAGE, title: 'Home' });
  });

  it('answers a scan message with a result and ignores a scan that a newer one replaced', async () => {
    const page = await ready();
    let release;
    let calls = 0;
    page.api.register(adapter('a', () => {
      calls += 1;
      if (calls === 1) return new Promise((resolve) => { release = resolve; });
      return [{ kind: 'a', element: el(), label: 'second' }];
    }));
    page.send(page.msg('scan'));
    page.send(page.msg('scan'));
    await tick();
    release([{ kind: 'a', element: el(), label: 'first' }]);
    await tick();
    const results = page.ofType('result');
    assert.equal(results.length, 1);
    assert.equal(results[0].regions[0].label, 'second');
  });

  it('reports a result that cannot be sent', async () => {
    const page = await ready();
    page.api.register(adapter('a', (ctx) => {
      const loop = {};
      loop.self = loop;
      ctx.decisions.push(loop);
      return [];
    }));
    page.send(page.msg('scan'));
    await tick();
    assert.match(page.ofType('error')[0].message, /^Scan failed:/);
  });
});

describe('rescan', () => {
  const ORIGIN = new URL(PAGE).origin;
  const stackOf = (script) => [
    'Error',
    `    at recordedFetch (${PANEL_ORIGIN}/tools/plugins/source-overlay/page/recorder.js:120:20)`,
    `    at load (${script}:1:1)`,
  ].join('\n');
  const pageRequest = { url: `${ORIGIN}/forms/newsletter.json`, stack: stackOf(`${ORIGIN}/blocks/form/form.js`) };
  const ownRequest = { url: `${ORIGIN}/en/home.plain.html`, stack: stackOf(ENGINE_SRC) };
  const flush = () => new Promise((resolve) => { setImmediate(resolve); });

  // A recording page after its first scan. `change()` is a change of the page, which the
  // engine looks at 300 ms later.
  async function scanned(t, { recorded = true } = {}) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = setupPage();
    await page.api.ready;
    const log = { entries: [] };
    if (recorded) page.win.__aemSourceOverlayLog = log;
    const collect = mock.fn(() => []);
    page.api.register(adapter('a', collect));
    page.connect();
    await page.api.scan();
    const mutations = FakeObserver.instances.find((o) => o.target === page.documentElement);
    const change = () => {
      mutations.callback([{ type: 'attributes', addedNodes: [], removedNodes: [] }]);
      t.mock.timers.tick(300);
    };
    return {
      page, log: log.entries, collect, change,
    };
  }

  it('scans again once, and tells the palette, when the page made requests after a scan', async (t) => {
    const {
      page, log, collect, change,
    } = await scanned(t);
    log.push(pageRequest);
    change();
    log.push(pageRequest);
    change();
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(collect.mock.callCount(), 2);
    assert.equal(page.ofType('result').length, 1);
    change();
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(collect.mock.callCount(), 2);
  });

  it('does not scan again for the requests a scan makes itself', async (t) => {
    const {
      page, log, collect, change,
    } = await scanned(t);
    collect.mock.mockImplementation(() => { log.push(ownRequest); return []; });
    page.send(page.msg('scan'));
    await flush();
    change();
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(collect.mock.callCount(), 2);
    assert.equal(page.ofType('result').length, 1);
  });

  it('waits for a scan that is running, and scans again after it', async (t) => {
    const {
      page, log, collect, change,
    } = await scanned(t);
    let release;
    collect.mock.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    page.send(page.msg('scan'));
    log.push(pageRequest);
    change();
    t.mock.timers.tick(2000);
    await flush();
    assert.equal(collect.mock.callCount(), 2);
    release([]);
    await flush();
    assert.equal(page.ofType('result').length, 1);
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(collect.mock.callCount(), 3);
    assert.equal(page.ofType('result').length, 2);
  });

  it('does not scan again for a beacon', async (t) => {
    const { log, collect, change } = await scanned(t);
    log.push({ ...pageRequest, kind: 'beacon', url: `${ORIGIN}/collect` });
    change();
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(collect.mock.callCount(), 1);
  });

  it('does not scan again without a recording', async (t) => {
    const { log, collect, change } = await scanned(t, { recorded: false });
    log.push(pageRequest);
    change();
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(collect.mock.callCount(), 1);
  });

  it('does not scan again once the palette has gone', async (t) => {
    const {
      page, log, collect, change,
    } = await scanned(t);
    log.push(pageRequest);
    change();
    page.send(page.msg('bye'));
    t.mock.timers.tick(1000);
    await flush();
    assert.equal(collect.mock.callCount(), 1);
  });
});

describe('boxes', () => {
  async function drawn(regionsToDraw, { scrollX = 0, scrollY = 0 } = {}) {
    const page = setupPage();
    await page.api.ready;
    page.win.scrollX = scrollX;
    page.win.scrollY = scrollY;
    page.api.register({
      id: 'a',
      kinds: { a: { label: 'A', color: '#111111' }, d: { label: 'D', color: '#222222', dashed: true } },
      collect: () => regionsToDraw,
    });
    page.connect();
    const result = await page.api.scan();
    const [host] = page.documentElement.children;
    const [, boxes] = host.shadowRoot.children;
    return {
      page, result, host, boxes: boxes.children,
    };
  }

  it('puts one layer on <html>, marked, with a shadow root', async () => {
    const { host, page } = await drawn([{ kind: 'a', element: el() }]);
    assert.equal(page.documentElement.children.length, 1);
    assert.equal(host.attributes['data-aem-source-overlay'], '');
    assert.match(host.style.cssText, /position:absolute;top:0;left:0;width:0;height:0;z-index:2147483646/);
    assert.match(host.shadowRoot.children[0].textContent, /\.box/);
  });

  it('draws a box in document coordinates, in the colour of the kind', async () => {
    const { boxes, result } = await drawn([{ kind: 'a', element: el([10, 20, 300, 80]), label: 'Hero' }], {
      scrollX: 0, scrollY: 500,
    });
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0].style.cssText, 'left:10px;top:520px;width:300px;height:80px');
    assert.equal(boxes[0].style['--c'], '#111111');
    assert.equal(boxes[0].className, 'box');
    assert.equal(boxes[0].children[0].textContent, 'Hero');
    assert.equal(result.regions[0].drawn, true);
  });

  it('draws dashed kinds dashed', async () => {
    const { boxes } = await drawn([{ kind: 'd', element: el() }]);
    assert.equal(boxes[0].className, 'box dashed');
  });

  it('clamps a box to the page width and skips boxes outside or without size', async () => {
    const { boxes, result } = await drawn([
      { kind: 'a', element: el([900, 0, 400, 50]), label: 'wide' },
      { kind: 'a', element: el([-50, 0, 100, 50]), label: 'left' },
      { kind: 'a', element: el([1000, 0, 100, 50]), label: 'outside right' },
      { kind: 'a', element: el([-200, 0, 100, 50]), label: 'outside left' },
      { kind: 'a', element: el([0, 0, 0, 50]), label: 'no width' },
      { kind: 'a', element: el([0, 0, 50, 0]), label: 'no height' },
      { kind: 'a', element: el([0, 0, 50, 50], { isConnected: false }), label: 'detached' },
    ]);
    assert.deepEqual(boxes.map((b) => b.style.cssText), [
      'left:900px;top:0px;width:100px;height:50px',
      'left:0px;top:0px;width:50px;height:50px',
    ]);
    const flags = result.regions.map((r) => r.drawn);
    assert.deepEqual(flags, [true, true, false, false, false, false, false]);
  });

  it('stacks labels that start in nearly the same spot', async () => {
    const { boxes } = await drawn([
      { kind: 'a', element: el([10, 10, 300, 100]), label: 'one' },
      { kind: 'a', element: el([11, 12, 200, 60]), label: 'two' },
      { kind: 'a', element: el([10, 10, 100, 30]), label: 'three' },
      { kind: 'a', element: el([10, 200, 100, 30]), label: 'elsewhere' },
    ]);
    assert.deepEqual(boxes.map((b) => b.children[0].style.top), ['-2px', '14px', '30px', '-2px']);
  });

  it('posts select when a label is clicked', async () => {
    const { boxes, page } = await drawn([{ kind: 'a', element: el() }, { kind: 'a', element: el() }]);
    boxes[1].children[0].listeners.click();
    assert.deepEqual(page.ofType('select'), [{
      ns: 'aem-source-overlay', v: 1, type: 'select', id: 'r2',
    }]);
  });

  it('shows only the kinds the palette asks for', async () => {
    const { page, host } = await drawn([{ kind: 'a', element: el() }, { kind: 'd', element: el() }]);
    const boxesNow = () => host.shadowRoot.children[1].children;
    page.send(page.msg('show', { kinds: ['d'] }));
    assert.deepEqual(boxesNow().map((b) => b.className), ['box dashed']);
    page.send(page.msg('show', { kinds: [] }));
    assert.equal(boxesNow().length, 0);
    page.send(page.msg('show', { kinds: ['a', 'd'] }));
    assert.equal(boxesNow().length, 2);
  });

  it('counts a region as drawn when it has a box to show, even if its kind is hidden', async () => {
    const { page, host } = await drawn([{ kind: 'a', element: el() }, { kind: 'd', element: el() }]);
    page.send(page.msg('show', { kinds: [] }));
    const result = await page.api.scan();
    assert.deepEqual(result.regions.map((r) => r.drawn), [true, true]);
    assert.equal(host.shadowRoot.children[1].children.length, 0);
  });

  it('scrolls to a region and flashes its box on focus', async () => {
    const target = el([10, 900, 100, 50]);
    const { page, host } = await drawn([{ kind: 'a', element: el() }, { kind: 'a', element: target }]);
    page.send(page.msg('focus', { id: 'r2' }));
    assert.deepEqual(target.scrolled, { block: 'center' });
    const flashing = host.shadowRoot.children[1].children.filter((b) => b.className.includes('flash'));
    assert.deepEqual(flashing.map((b) => b.dataset.id), ['r2']);
    page.send(page.msg('focus', { id: 'unknown' }));
  });

  it('hides the layer while the palette is collapsed to 0 x 0', async () => {
    const page = setupPage();
    await page.api.ready;
    page.frames.push({ contentWindow: page.panelWindow });
    page.api.register(adapter('a', () => [{ kind: 'a', element: el() }]));
    page.connect();
    await page.api.scan();
    const [host] = page.documentElement.children;
    const observer = FakeObserver.instances.find((o) => o.target === page.frames[0]);
    observer.callback([{ contentRect: { width: 0, height: 0 } }]);
    assert.equal(host.style.display, 'none');
    observer.callback([{ contentRect: { width: 380, height: 600 } }]);
    assert.equal(host.style.display, '');
  });

  it('recomputes the boxes when the page changes, throttled', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = setupPage();
    await page.api.ready;
    const target = el([0, 0, 100, 50]);
    page.api.register(adapter('a', () => [{ kind: 'a', element: target }]));
    page.connect();
    await page.api.scan();
    const [host] = page.documentElement.children;
    target.rect = rect(0, 100, 100, 50);
    const mutations = FakeObserver.instances.find((o) => o.target === page.documentElement);
    mutations.callback([{ type: 'attributes', addedNodes: [], removedNodes: [] }]);
    mutations.callback([{ type: 'attributes', addedNodes: [], removedNodes: [] }]);
    assert.equal(host.shadowRoot.children[1].children[0].style.cssText.includes('top:0px'), true);
    t.mock.timers.tick(300);
    assert.equal(host.shadowRoot.children[1].children[0].style.cssText.includes('top:100px'), true);
  });

  it('ignores the layer being added to the page', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = setupPage();
    await page.api.ready;
    const target = el([0, 0, 100, 50]);
    page.api.register(adapter('a', () => [{ kind: 'a', element: target }]));
    page.connect();
    await page.api.scan();
    const [host] = page.documentElement.children;
    target.rect = rect(0, 100, 100, 50);
    const mutations = FakeObserver.instances.find((o) => o.target === page.documentElement);
    mutations.callback([{ type: 'childList', addedNodes: [host], removedNodes: [] }]);
    t.mock.timers.tick(300);
    assert.equal(host.shadowRoot.children[1].children[0].style.cssText.includes('top:0px'), true);
  });

  it('drops the regions and says so when the page navigates without a reload', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = setupPage();
    await page.api.ready;
    page.api.register(adapter('a', () => [{ kind: 'a', element: el() }]));
    page.connect();
    await page.api.scan();
    const [host] = page.documentElement.children;
    page.win.location.href = 'https://main--site--org.aem.page/en/other';
    page.win.history.pushState({}, '', '/en/other');
    t.mock.timers.tick(300);
    assert.equal(page.ofType('navigated').length, 1);
    assert.equal(host.shadowRoot.children[1].children.length, 0);
    page.win.history.replaceState({}, '', '/en/other');
    t.mock.timers.tick(300);
    assert.equal(page.ofType('navigated').length, 1);
  });

  it('disconnects instead of drawing when the palette window is gone', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = setupPage();
    await page.api.ready;
    page.api.register(adapter('a', () => [{ kind: 'a', element: el() }]));
    page.connect();
    await page.api.scan();
    const [host] = page.documentElement.children;
    const mutations = FakeObserver.instances.find((o) => o.target === page.documentElement);
    page.panelWindow.parent = null; // an iframe that was removed
    mutations.callback([{ type: 'attributes', addedNodes: [], removedNodes: [] }]);
    t.mock.timers.tick(300);
    assert.equal(host.removed, true);
    assert.equal(mutations.disconnected, true);
    page.win.location.href = 'https://main--site--org.aem.page/en/other';
    assert.equal(page.ofType('navigated').length, 0);
  });

  it('disconnects when the palette window is closed', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = setupPage();
    await page.api.ready;
    page.api.register(adapter('a', () => [{ kind: 'a', element: el() }]));
    page.connect();
    await page.api.scan();
    const [host] = page.documentElement.children;
    const mutations = FakeObserver.instances.find((o) => o.target === page.documentElement);
    page.panelWindow.closed = true;
    mutations.callback([{ type: 'attributes', addedNodes: [], removedNodes: [] }]);
    t.mock.timers.tick(300);
    assert.equal(host.removed, true);
  });

  it('does not treat a hash change as a navigation', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = setupPage();
    await page.api.ready;
    page.api.register(adapter('a', () => [{ kind: 'a', element: el() }]));
    page.connect();
    await page.api.scan();
    page.win.location.href = `${PAGE}#section`;
    page.win.history.pushState({}, '', '#section');
    t.mock.timers.tick(300);
    assert.equal(page.ofType('navigated').length, 0);
  });
});

describe('select', () => {
  // A page where querySelectorAll answers from a table, keyed by the root and the selector.
  async function selecting(table) {
    const page = setupPage();
    await page.api.ready;
    const roots = new Map();
    page.doc.querySelectorAll = (selector) => {
      if (selector === 'iframe') return [];
      if (selector.includes('BAD')) throw new SyntaxError('invalid selector');
      return table.document[selector] || [];
    };
    Object.entries(table.elements || {}).forEach(([name, element]) => {
      roots.set(name, element);
      Object.assign(element, {
        querySelectorAll: (selector) => (table.inside[name] || {})[selector] || [],
      });
    });
    page.connect();
    let result;
    page.api.register(adapter('a', (ctx) => { result = (selector) => ctx.select(selector); return []; }));
    await page.api.scan();
    return result;
  }

  it('selects with plain CSS', async () => {
    const hero = el();
    const select = await selecting({ document: { '#hero > H1': [hero] } });
    assert.deepEqual(select('#hero > H1'), { elements: [hero], problem: '' });
    assert.deepEqual(select('#nothing'), { elements: [], problem: 'none' });
  });

  it('takes the nth match of a part and searches the next part inside it', async () => {
    const ul0 = el();
    const ul1 = el();
    const li = el();
    const link = el();
    const select = await selecting({
      document: { 'DIV#a > UL': [ul0, ul1] },
      elements: { ul1, li },
      inside: { ul1: { ':scope > LI': [el(), li] }, li: { ':scope > A': [link] } },
    });
    assert.deepEqual(select('DIV#a > UL:eq(1) > LI:eq(1) > A'), { elements: [link], problem: '' });
    assert.deepEqual(select('DIV#a > UL:eq(1) > LI:eq(1)'), { elements: [li], problem: '' });
    assert.deepEqual(select('DIV#a > UL:eq(5) > LI'), { elements: [], problem: 'none' });
  });

  it('reports a selector the browser rejects', async () => {
    const select = await selecting({ document: {} });
    assert.deepEqual(select('BAD['), { elements: [], problem: 'invalid' });
  });
});

describe('links to the editor', () => {
  const sidekick = (body, ok = true) => mock.fn(async () => ({ ok, json: async () => body }));

  async function withFetch(fetch) {
    const page = setupPage({ fetch });
    await page.api.ready;
    page.connect();
    let ctx;
    page.api.register(adapter('a', (c) => { ctx = c; return []; }));
    await page.api.scan();
    return { page, ctx };
  }

  it('fills the editUrlPattern of the Sidekick config, reading it once', async () => {
    const fetch = sidekick({ editUrlPattern: 'https://da.live/edit#/{{org}}/{{site}}{{pathname}}' });
    const { ctx } = await withFetch(fetch);
    assert.equal(await ctx.editUrl('/fragments/offer'), 'https://da.live/edit#/org/site/fragments/offer');
    assert.equal(await ctx.editUrl('/nav.plain.html'), 'https://da.live/edit#/org/site/nav');
    assert.equal(await ctx.editUrl('/en/'), 'https://da.live/edit#/org/site/en/index');
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(fetch.mock.calls[0].arguments, [
      'https://api.aem.live/org/sites/site/sidekick', { credentials: 'omit' },
    ]);
  });

  it('links a sheet to the DA sheet editor', async () => {
    const fetch = sidekick({ editUrlPattern: 'https://da.live/edit#/{{org}}/{{site}}{{pathname}}' });
    const { ctx } = await withFetch(fetch);
    assert.equal(await ctx.editUrl('/data/offers.json'), 'https://da.live/sheet#/org/site/data/offers');
  });

  it('leaves other patterns alone for sheets', async () => {
    const { ctx } = await withFetch(sidekick({ editUrlPattern: 'https://cms.example/{{ref}}{{pathname}}' }));
    assert.equal(await ctx.editUrl('/data/offers.json'), 'https://cms.example/main/data/offers');
  });

  it('prefers the editUrl of the site config, and falls back when it has no answer', async () => {
    const fetch = sidekick({ editUrlPattern: 'https://da.live/edit#/{{org}}/{{site}}{{pathname}}' });
    const { page, ctx } = await withFetch(fetch);
    page.api.configure({ editUrl: (path) => `https://cms.example${path}` });
    assert.equal(await ctx.editUrl('/a'), 'https://cms.example/a');
    assert.equal(fetch.mock.callCount(), 0);
    page.api.configure({ editUrl: (path) => (path === '/b' ? 'https://cms.example/b' : null) });
    assert.equal(await ctx.editUrl('/b'), 'https://cms.example/b');
    assert.equal(await ctx.editUrl('/a'), 'https://da.live/edit#/org/site/a');
    assert.equal(fetch.mock.callCount(), 1);
  });

  it('is null when the config cannot be read or has no pattern', async () => {
    assert.equal(await (await withFetch(sidekick({}, false))).ctx.editUrl('/a'), null);
    assert.equal(await (await withFetch(sidekick({ project: 'x' }))).ctx.editUrl('/a'), null);
    const failing = mock.fn(async () => { throw new Error('blocked'); });
    assert.equal(await (await withFetch(failing)).ctx.editUrl('/a'), null);
  });

  it('is null without owner and repo, and does not ask', async () => {
    const fetch = sidekick({ editUrlPattern: 'x' });
    const page = setupPage({ fetch });
    await page.api.ready;
    page.api.connect(page.panelWindow, PANEL_ORIGIN, {});
    let ctx;
    page.api.register(adapter('a', (c) => { ctx = c; return []; }));
    await page.api.scan();
    assert.equal(await ctx.editUrl('/a'), null);
    assert.equal(fetch.mock.callCount(), 0);
  });
});

describe('fetchPlain', () => {
  it('fetches the plain HTML of a path once per scan and parses it', async () => {
    const fetch = mock.fn(async (url) => ({
      ok: !url.includes('missing'),
      text: async () => `<body>${url}</body>`,
    }));
    const page = setupPage({ fetch });
    await page.api.ready;
    page.connect();
    const seen = [];
    page.api.register(adapter('a', async (ctx) => {
      seen.push(await ctx.fetchPlain('/en/'), await ctx.fetchPlain('/en/'), await ctx.fetchPlain('/missing'));
      return [];
    }));
    await page.api.scan();
    assert.deepEqual(seen, [
      { parsedFrom: '<body>/en/index.plain.html</body>' },
      { parsedFrom: '<body>/en/index.plain.html</body>' },
      null,
    ]);
    assert.equal(fetch.mock.callCount(), 2);
    await page.api.scan();
    assert.equal(fetch.mock.callCount(), 4);
  });

  it('is null when the request fails', async () => {
    const page = setupPage({ fetch: async () => { throw new Error('offline'); } });
    await page.api.ready;
    page.connect();
    let result;
    page.api.register(adapter('a', async (ctx) => { result = await ctx.fetchPlain('/a'); return []; }));
    await page.api.scan();
    assert.equal(result, null);
  });
});

// Where the Sidekick shows a palette: aem-sidekick > palette-container > div#palette-<id> > iframe,
// each host with an open shadow root. Returns the iframe.
function addPalette(page, id, contentWindow, { nested = true } = {}) {
  const sidekick = new FakeElement('aem-sidekick');
  const container = new FakeElement('palette-container');
  const wrapper = new FakeElement('div', { id });
  const iframe = new FakeElement('iframe', { contentWindow });
  wrapper.append(iframe);
  container.attachShadow().append(wrapper);
  if (nested) sidekick.attachShadow().append(new FakeElement('plugin-action-bar'), container);
  else sidekick.attachShadow().append(wrapper);
  page.sidekicks.push(sidekick);
  return iframe;
}

describe('recording', () => {
  it('turns recording on for this tab and reloads', async () => {
    const page = setupPage();
    await page.api.ready;
    page.connect();
    page.send(page.msg('record', { on: true }));
    const saved = JSON.parse(page.store['aem-source-overlay']);
    assert.deepEqual({ ...saved, since: 0 }, { record: true, origin: PANEL_ORIGIN, since: 0 });
    assert.ok(Math.abs(saved.since - Date.now()) < 5000);
    assert.equal(page.reload.mock.callCount(), 1);
  });

  it('renews the flag with a new time when a palette connects to a recording page', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 5000 });
    const page = setupPage();
    await page.api.ready;
    page.win.__aemSourceOverlayLog = { entries: [] };
    page.connect();
    assert.deepEqual(JSON.parse(page.store['aem-source-overlay']), { record: true, origin: PANEL_ORIGIN, since: 5000 });
    t.mock.timers.tick(60000);
    page.send(page.msg('scan'));
    page.connect();
    assert.equal(JSON.parse(page.store['aem-source-overlay']).since, 65000);
    assert.equal(page.reload.mock.callCount(), 0);
  });

  it('writes no flag when the recorder is off, and connects even if the storage refuses', async () => {
    const page = setupPage();
    await page.api.ready;
    page.connect();
    assert.equal('aem-source-overlay' in page.store, false);
    const refusing = setupPage({
      globals: { sessionStorage: { setItem() { throw new Error('denied'); } } },
    });
    await refusing.api.ready;
    refusing.win.__aemSourceOverlayLog = { entries: [] };
    refusing.connect();
    assert.equal(refusing.ofType('ready').length, 1);
  });

  it('keeps the plugin of the palette to reopen it after the reload', async () => {
    const page = setupPage();
    await page.api.ready;
    addPalette(page, 'palette-source-overlay', {});
    addPalette(page, 'palette-other', page.panelWindow);
    page.connect();
    page.send(page.msg('record', { on: true }));
    const saved = JSON.parse(page.store['aem-source-overlay']);
    assert.deepEqual({ ...saved, since: 0, reopen: { ...saved.reopen, at: 0 } }, {
      record: true, origin: PANEL_ORIGIN, since: 0, reopen: { id: 'other', at: 0 },
    });
    assert.ok(Math.abs(saved.reopen.at - Date.now()) < 5000);
    assert.equal(page.reload.mock.callCount(), 1);
  });

  it('keeps the plugin when it turns recording off, and reports the flag as off', async () => {
    const page = setupPage();
    await page.api.ready;
    addPalette(page, 'palette-source-overlay', page.panelWindow);
    page.connect();
    page.send(page.msg('record', { on: false }));
    const saved = JSON.parse(page.store['aem-source-overlay']);
    assert.deepEqual({ ...saved, reopen: { ...saved.reopen, at: 0 } }, {
      record: false, reopen: { id: 'source-overlay', at: 0 },
    });
    assert.equal(page.reload.mock.callCount(), 1);
    const reloaded = setupPage();
    await reloaded.api.ready;
    reloaded.connect();
    assert.equal(reloaded.ofType('ready')[0].recorder.on, false);
  });

  it('finds the palette in nested shadow roots and in the Sidekick itself', async () => {
    const page = setupPage();
    await page.api.ready;
    addPalette(page, 'palette-source-overlay', page.panelWindow, { nested: false });
    page.connect();
    page.send(page.msg('record', { on: true }));
    assert.equal(JSON.parse(page.store['aem-source-overlay']).reopen.id, 'source-overlay');
  });

  it('keeps no plugin when no iframe is the palette or its id is not a palette id', async () => {
    const page = setupPage();
    await page.api.ready;
    addPalette(page, 'palette-source-overlay', {});
    addPalette(page, 'popover-source-overlay', page.panelWindow);
    page.connect();
    page.send(page.msg('record', { on: true }));
    assert.equal('reopen' in JSON.parse(page.store['aem-source-overlay']), false);
    page.send(page.msg('record', { on: false }));
    assert.equal('aem-source-overlay' in page.store, false);
  });

  it('turns it off and reloads', async () => {
    const page = setupPage();
    await page.api.ready;
    page.connect();
    page.store['aem-source-overlay'] = '{}';
    page.send(page.msg('record', { on: false }));
    assert.equal('aem-source-overlay' in page.store, false);
    assert.equal(page.reload.mock.callCount(), 1);
  });

  it('only turns it on for a plain true', async () => {
    const page = setupPage();
    await page.api.ready;
    page.connect();
    page.send(page.msg('record', { on: 'yes' }));
    assert.equal('aem-source-overlay' in page.store, false);
  });

  it('tells the palette when the storage refuses', async () => {
    const page = setupPage({
      globals: { sessionStorage: { setItem() { throw new Error('denied'); } } },
    });
    await page.api.ready;
    page.connect();
    page.send(page.msg('record', { on: true }));
    assert.equal(page.reload.mock.callCount(), 0);
    assert.equal(page.ofType('error')[0].message, 'Could not change recording: denied');
  });
});
