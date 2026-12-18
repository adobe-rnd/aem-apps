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
// The page side of the Source overlay. Classic script. The site loader injects it when the
// Sources palette says hello. It loads lib.js and the built-in adapters from its own folder,
// runs the adapters on request, draws the boxes and talks to the palette with postMessage.
/* eslint-disable no-underscore-dangle -- the recorder's global name is part of the protocol */
(() => {
  if (window.aemSourceOverlay) return;

  const NS = 'aem-source-overlay';
  const SESSION_KEY = 'aem-source-overlay';
  const SCRIPTS = [
    'lib.js',
    'adapters/content.js',
    'adapters/requests.js',
    'adapters/web-sdk.js',
    'adapters/optimizely.js',
    'adapters/page-code.js',
  ];
  const ADAPTER_TIMEOUT_MS = 8000;
  const SETTLE_MS = 5000;
  const SETTLE_POLL_MS = 200;
  const REFRESH_MS = 300;
  const RESCAN_MS = 1000;
  const LABEL_HEIGHT = 16;
  const STYLE = `
    .box { position: absolute; box-sizing: border-box; pointer-events: none;
      border: 2px solid var(--c); background: color-mix(in srgb, var(--c) 6%, transparent); }
    .box.dashed { border-style: dashed; }
    .box.flash { animation: flash 2s ease-out; }
    .tag { position: absolute; left: -2px; margin: 0; padding: 0 6px; border: 0;
      max-width: calc(100% + 2px); height: ${LABEL_HEIGHT}px; overflow: hidden;
      text-overflow: ellipsis; white-space: nowrap; pointer-events: auto; cursor: pointer;
      background: var(--c); color: #fff; font: 600 11px/${LABEL_HEIGHT}px system-ui, sans-serif; }
    @keyframes flash { 0%, 50% { box-shadow: 0 0 0 6px var(--c); } 100% { box-shadow: 0 0 0 0 transparent; } }
  `;

  // Requests from here on can be the overlay's own.
  const startedAt = window.performance.now();
  const adapters = new Map();
  const kinds = {};
  const config = {};
  const sidekickPatterns = new Map();
  let panel = null; // { win, origin, context }
  let regions = [];
  let scanCount = 0;
  let scanning = 0; // scans that have not finished
  let scannedPage = '';
  let scannedEntries = 0; // length of the recorder log when the last scan started
  let layer = null; // { host, boxes }
  let shown = null; // Set of kind ids to draw, null for all
  let paletteHidden = false;
  let refreshTimer = 0;
  let rescanTimer = 0;
  let stopWatching = null;
  let historyWrapped = false;

  const api = { version: '1.0.0', ready: null, lib: null };
  window.aemSourceOverlay = api;

  // ---- registry ----

  function register({
    id, kinds: own = {}, order = 60, collect,
  } = {}) {
    if (!id || typeof collect !== 'function') throw new TypeError('An adapter needs an id and a collect function');
    adapters.set(id, { id, order, collect });
    Object.entries(own).forEach(([kindId, kind]) => {
      if (!kinds[kindId]) kinds[kindId] = kind;
    });
  }

  const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

  function configure(partial = {}) {
    Object.entries(partial).forEach(([key, value]) => {
      config[key] = isObject(value) && isObject(config[key]) ? { ...config[key], ...value } : value;
    });
  }

  function kindList() {
    return Object.entries(kinds).map(([id, kind]) => ({
      id, label: kind.label, color: kind.color, dashed: !!kind.dashed,
    }));
  }

  function recorderState() {
    const log = window.__aemSourceOverlayLog;
    return { on: !!log, entries: log ? log.entries.length : 0, dropped: (log && log.dropped) || 0 };
  }

  // ---- messages to the palette ----

  function post(type, payload = {}) {
    if (!panel) return;
    try {
      panel.win.postMessage({
        ns: NS, v: 1, type, ...payload,
      }, panel.origin);
    } catch (e) {
      // The palette is gone or the payload cannot be cloned; nothing to tell it.
    }
  }

  // ---- what adapters can ask for ----

  async function fetchPlain(path) {
    try {
      const response = await fetch(api.lib.plainUrl(path));
      if (!response.ok) return null;
      return new DOMParser().parseFromString(await response.text(), 'text/html');
    } catch (e) {
      return null;
    }
  }

  // The Sidekick config of the project knows the site's edit URL. Read once per page.
  function sidekickPattern({ owner, repo } = {}) {
    if (!owner || !repo) return Promise.resolve(null);
    const key = `${owner}/${repo}`;
    if (!sidekickPatterns.has(key)) {
      const request = fetch(`https://api.aem.live/${owner}/sites/${repo}/sidekick`, { credentials: 'omit' })
        .then((response) => (response.ok ? response.json() : null))
        .then((json) => (json && json.editUrlPattern) || null)
        .catch(() => null);
      sidekickPatterns.set(key, request);
    }
    return sidekickPatterns.get(key);
  }

  async function editUrl(path) {
    const own = typeof config.editUrl === 'function' ? await config.editUrl(path) : null;
    if (own) return own;
    const context = panel ? panel.context : {};
    const pattern = await sidekickPattern(context);
    if (!pattern) return null;
    const isSheet = /\.json$/.test(path);
    const pathname = api.lib.docPath(path.replace(/\.(json|plain\.html)$/, ''));
    const { owner, repo, ref } = context;
    const url = api.lib.fillPattern(pattern, {
      org: owner, site: repo, pathname, ref,
    });
    return isSheet ? url.replace(/^https:\/\/da\.live\/edit#\//, 'https://da.live/sheet#/') : url;
  }

  // querySelectorAll plus jQuery's :eq(n), the way Alloy applies Target selectors.
  function select(selector) {
    const none = { elements: [], problem: 'none' };
    try {
      let root = document;
      const parts = api.lib.splitEqSelector(String(selector));
      for (let i = 0; i < parts.length; i += 1) {
        const { selector: css, eq } = parts[i];
        const found = [...root.querySelectorAll(/^[>+~]/.test(css) ? `:scope ${css}` : css)];
        if (eq === null) return found.length ? { elements: found, problem: '' } : none;
        root = found[eq];
        if (!root) return none;
      }
      return { elements: [root], problem: '' };
    } catch (e) {
      return { elements: [], problem: 'invalid' };
    }
  }

  // ---- drawing ----

  function ensureLayer() {
    if (layer) return layer;
    const host = document.createElement('div');
    host.setAttribute('data-aem-source-overlay', '');
    host.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;z-index:2147483646';
    host.style.display = paletteHidden ? 'none' : '';
    const style = document.createElement('style');
    style.textContent = STYLE;
    const boxes = document.createElement('div');
    host.attachShadow({ mode: 'open' }).append(style, boxes);
    document.documentElement.append(host);
    layer = { host, boxes };
    return layer;
  }

  function removeLayer() {
    if (layer) layer.host.remove();
    layer = null;
  }

  function createBox(region, left, top, width, height, stacked) {
    const kind = kinds[region.kind];
    const box = document.createElement('div');
    box.className = kind.dashed ? 'box dashed' : 'box';
    box.style.cssText = `left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
    box.style.setProperty('--c', kind.color);
    const tag = document.createElement('button');
    tag.type = 'button';
    tag.className = 'tag';
    tag.textContent = region.label;
    tag.style.top = `${stacked * LABEL_HEIGHT - 2}px`;
    tag.addEventListener('click', () => post('select', { id: region.id }));
    box.append(tag);
    return box;
  }

  // Boxes are drawn from the regions of the last scan; only positions are recomputed.
  function draw() {
    if (!layer && !regions.length) return;
    const { boxes } = ensureLayer();
    const maxRight = document.documentElement.clientWidth;
    const placed = [];
    boxes.replaceChildren(...regions.flatMap((region) => {
      region.drawn = false;
      if (!region.element.isConnected) return [];
      const rect = region.element.getBoundingClientRect();
      const left = Math.max(rect.left + window.scrollX, 0);
      const right = Math.min(rect.right + window.scrollX, maxRight);
      const top = rect.top + window.scrollY;
      if (rect.width <= 0 || rect.height <= 0 || right <= left) return [];
      // `drawn` says the region has a visible box, whether or not the palette shows its kind.
      region.drawn = true;
      if (shown && !shown.has(region.kind)) return [];
      // Labels that start in nearly the same spot stack downwards.
      const near = (p) => Math.abs(p.left - left) < 4 && Math.abs(p.top - top) < 4;
      const stacked = placed.filter(near);
      placed.push({ left, top });
      const box = createBox(region, left, top, right - left, rect.height, stacked.length);
      box.dataset.id = region.id;
      return [box];
    }));
  }

  function focusRegion(id) {
    const region = regions.find((r) => r.id === id);
    if (!region || !region.element.isConnected) return;
    region.element.scrollIntoView({ block: 'center' });
    draw();
    const box = layer && [...layer.boxes.children].find((child) => child.dataset.id === id);
    if (box) box.classList.add('flash');
  }

  // ---- scanning ----

  function pageKey() {
    return window.location.href.replace(/#.*$/, '');
  }

  function buildContext() {
    const url = new URL(window.location.href);
    const log = window.__aemSourceOverlayLog?.entries || null;
    const plain = new Map();
    return {
      window,
      document,
      url,
      pathname: url.pathname,
      docPath: api.lib.docPath(url.pathname),
      origin: url.origin,
      context: panel ? panel.context : {},
      config,
      log,
      wrappers: window.__aemSourceOverlayLog?.wrappers || [],
      edge: log ? api.lib.edgeSummary(log) : null,
      decisions: [],
      started: startedAt,
      fetchPlain: (path) => {
        if (!plain.has(path)) plain.set(path, fetchPlain(path));
        return plain.get(path);
      },
      editUrl,
      select,
    };
  }

  function withTimeout(promise, ms, message) {
    let timer;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  function safeLinks(links) {
    return (Array.isArray(links) ? links : []).map((link) => {
      try {
        if (typeof link.href !== 'string') return null;
        const url = new URL(link.href, window.location.href);
        const allowed = url.protocol === 'https:' || url.origin === window.location.origin;
        return allowed ? { label: String(link.label || url.href), href: url.href } : null;
      } catch (e) {
        return null;
      }
    }).filter(Boolean);
  }

  async function runAdapter(adapter, ctx, accepted, notes) {
    const note = (text) => notes.push({ adapter: adapter.id, text: String(text) });
    try {
      const adapterCtx = { ...ctx, regions: [...accepted], note };
      const slow = `took longer than ${ADAPTER_TIMEOUT_MS / 1000} s`;
      const collected = Promise.resolve(adapter.collect(adapterCtx));
      const found = await withTimeout(collected, ADAPTER_TIMEOUT_MS, slow);
      (Array.isArray(found) ? found : []).forEach((region) => {
        if (!region || !region.element || region.element.nodeType !== 1) return;
        if (!kinds[region.kind]) {
          note(`Left out a region of the unknown kind "${region.kind}"`);
          return;
        }
        accepted.push({
          id: `r${accepted.length + 1}`,
          kind: region.kind,
          element: region.element,
          label: String(region.label || kinds[region.kind].label),
          details: (Array.isArray(region.details) ? region.details : []).map(String),
          links: safeLinks(region.links),
          drawn: false,
        });
      });
    } catch (e) {
      note(`${adapter.id} failed: ${e.message}`);
    }
  }

  // A scan while the page loads (the palette reopened right after a reload) would miss the
  // fragments and blocks of sections that aem.js hasn't loaded yet.
  function pageBusy() {
    return document.readyState !== 'complete'
      || [...document.querySelectorAll('[data-section-status]')]
        .some((section) => section.dataset.sectionStatus !== 'loaded');
  }

  function pageSettled() {
    return new Promise((resolve) => {
      let waited = 0;
      const timer = setInterval(() => {
        waited += SETTLE_POLL_MS;
        if (pageBusy() && waited < SETTLE_MS) return;
        clearInterval(timer);
        resolve();
      }, SETTLE_POLL_MS);
    });
  }

  async function scanPage() {
    scanCount += 1;
    const token = scanCount;
    if (pageBusy()) await pageSettled();
    const ctx = buildContext();
    scannedEntries = ctx.log ? ctx.log.length : 0;
    const accepted = [];
    const notes = [];
    const ordered = [...adapters.values()].sort((a, b) => a.order - b.order);
    await ordered.reduce(
      (chain, adapter) => chain.then(() => runAdapter(adapter, ctx, accepted, notes)),
      Promise.resolve(),
    );
    if (token !== scanCount) return null; // a newer scan took over
    regions = accepted;
    scannedPage = pageKey();
    draw();
    return {
      // no query or fragment: they can carry tokens and ids
      page: { url: window.location.href.replace(/[?#].*$/, ''), title: document.title },
      kinds: kindList().map((kind) => ({
        ...kind, count: accepted.filter((region) => region.kind === kind.id).length,
      })),
      regions: accepted.map(({
        id, kind, label, details, links, drawn,
      }) => ({
        id, kind, label, details, links, drawn,
      })),
      notes,
      decisions: ctx.decisions,
      recorder: recorderState(),
    };
  }

  async function scan() {
    scanning += 1;
    try {
      return await scanPage();
    } finally {
      scanning -= 1;
    }
  }

  async function answerScan() {
    try {
      const result = await scan();
      if (result) post('result', JSON.parse(JSON.stringify(result)));
    } catch (e) {
      post('error', { message: `Scan failed: ${e.message}` });
    }
  }

  // ---- watching the page and the palette ----

  function findFrame(root, win) {
    const hit = [...root.querySelectorAll('iframe')].find((frame) => frame.contentWindow === win);
    if (hit) return hit;
    return [...root.querySelectorAll('*')].map((element) => element.shadowRoot).filter(Boolean)
      .map((shadow) => findFrame(shadow, win)).find(Boolean) || null;
  }

  // A palette that is collapsed to 0 x 0 hides the boxes too.
  function watchPalette(win) {
    const frame = findFrame(document, win);
    if (!frame || typeof ResizeObserver !== 'function') return () => {};
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      paletteHidden = width === 0 && height === 0;
      if (layer) layer.host.style.display = paletteHidden ? 'none' : '';
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }

  function disconnect() {
    if (stopWatching) stopWatching();
    stopWatching = null;
    removeLayer();
    regions = [];
    scannedPage = '';
    shown = null;
    paletteHidden = false;
    panel = null;
  }

  // With recording on, a request that comes after a scan (the data of a form, a delayed
  // fragment) is missing from its result. Only requests a scan shows count: not beacons, and
  // not the overlay's own, since every scan makes some and each would ask for the next scan.
  function newRequests() {
    const log = window.__aemSourceOverlayLog;
    const counts = (entry) => !!api.lib.kindOfRequest(entry, window.location.origin)
      || (api.lib.isEdgeUrl(entry.url) && !!entry.json);
    return !!panel && !!log && log.entries.slice(scannedEntries).some(counts);
  }

  // Scans again a second after the page made a request. A running scan is not interrupted:
  // the timer waits for it, and scans again only for requests since that scan started.
  function rescanSoon() {
    if (rescanTimer || !newRequests()) return;
    rescanTimer = setTimeout(() => {
      rescanTimer = 0;
      if (scanning) rescanSoon();
      else if (newRequests()) answerScan();
    }, RESCAN_MS);
  }

  function refresh() {
    if (!panel) return;
    // A palette that was closed leaves no bye behind.
    if (!panel.win || panel.win.closed || !panel.win.parent) {
      disconnect();
      return;
    }
    if (scannedPage && pageKey() !== scannedPage) {
      scannedPage = '';
      regions = [];
      draw();
      post('navigated');
    } else {
      draw();
      rescanSoon();
    }
  }

  function scheduleRefresh() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = 0;
      refresh();
    }, REFRESH_MS);
  }

  // The overlay's own layer is inside a shadow root, but adding it changes <html>.
  function isOwnChange(record) {
    const nodes = [...record.addedNodes, ...record.removedNodes];
    return record.type === 'childList' && nodes.length > 0 && layer && nodes.every((n) => n === layer.host);
  }

  function watchPage() {
    const observer = new MutationObserver((records) => {
      if (!records.every(isOwnChange)) scheduleRefresh();
    });
    observer.observe(document.documentElement, {
      childList: true, subtree: true, attributes: true,
    });
    window.addEventListener('resize', scheduleRefresh);
    // sticky and fixed elements move when the page scrolls
    window.addEventListener('scroll', scheduleRefresh, { passive: true });
    window.addEventListener('popstate', scheduleRefresh);
    if (!historyWrapped) {
      historyWrapped = true;
      ['pushState', 'replaceState'].forEach((name) => {
        const native = window.history[name];
        window.history[name] = function wrapped(...args) {
          const result = native.apply(this, args);
          scheduleRefresh();
          return result;
        };
      });
    }
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', scheduleRefresh);
      window.removeEventListener('scroll', scheduleRefresh);
      window.removeEventListener('popstate', scheduleRefresh);
      clearTimeout(refreshTimer);
      refreshTimer = 0;
    };
  }

  // ---- the connection to the palette ----

  // `since` lets the loader ignore a flag that nobody renewed for an hour.
  function saveRecording(reopen) {
    const flag = {
      record: true, origin: panel.origin, since: Date.now(), reopen,
    };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(flag));
  }

  function connect(win, origin, context) {
    if (panel && panel.win === win && panel.origin === origin) {
      if (context) panel.context = context;
    } else {
      disconnect();
      panel = { win, origin, context: context || {} };
      const stopPage = watchPage();
      const stopPalette = watchPalette(win);
      stopWatching = () => {
        stopPage();
        stopPalette();
      };
    }
    // A palette that is open keeps the recording of this tab alive.
    if (recorderState().on) {
      try {
        saveRecording();
      } catch (e) {
        // The recording goes on for this page; only its renewal failed.
      }
    }
    post('ready', { version: api.version, kinds: kindList(), recorder: recorderState() });
  }

  // The id of the Sidekick plugin whose palette is `panel`, or '' when no Sidekick palette
  // holds it. The Sidekick's shadow roots are open.
  function paletteId() {
    const { win } = panel;
    const roots = [...document.querySelectorAll('aem-sidekick')].map((host) => host.shadowRoot);
    while (roots.length) {
      const root = roots.pop();
      if (root) {
        const frame = [...root.querySelectorAll('iframe')].find((f) => f.contentWindow === win);
        if (frame) return (/^palette-([\w-]+)$/.exec(frame.parentElement?.id || '') || [])[1] || '';
        roots.push(...[...root.querySelectorAll('*')].map((e) => e.shadowRoot));
      }
    }
    return '';
  }

  // The reload closes the palette. The loader opens it again from `reopen`.
  function setRecording(on) {
    try {
      const id = paletteId();
      const reopen = id ? { id, at: Date.now() } : undefined;
      if (on) {
        saveRecording(reopen);
      } else if (reopen) {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify({ record: false, reopen }));
      } else {
        sessionStorage.removeItem(SESSION_KEY);
      }
    } catch (e) {
      post('error', { message: `Could not change recording: ${e.message}` });
      return;
    }
    window.location.reload();
  }

  function onMessage(event) {
    const message = event.data;
    if (!panel || event.source !== panel.win || event.origin !== panel.origin) return;
    if (!message || message.ns !== NS || message.v !== 1) return;
    if (message.type === 'scan') answerScan();
    else if (message.type === 'show') {
      shown = new Set(message.kinds);
      draw();
    } else if (message.type === 'focus') focusRegion(message.id);
    else if (message.type === 'record') setRecording(message.on === true);
    else if (message.type === 'bye') disconnect();
  }

  // ---- loading ----

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Could not load ${src}`));
      document.head.append(script);
    });
  }

  const base = new URL('./', document.currentScript.src).href;
  Object.assign(api, {
    register, configure, connect, scan,
  });
  const [libFile, ...adapterFiles] = SCRIPTS;
  const missing = [];
  api.ready = loadScript(`${base}${libFile}`)
    .then(() => {
      api.lib = window.aemSourceOverlayLib;
      return adapterFiles.reduce(
        (chain, file) => chain.then(() => loadScript(`${base}${file}`).catch(() => missing.push(file))),
        Promise.resolve(),
      );
    }, (error) => {
      // Without lib.js the engine is unusable. Step aside so the loader can inject a new one.
      delete window.aemSourceOverlay;
      window.removeEventListener('message', onMessage);
      throw error;
    })
    .then(() => {
      if (!missing.length) return;
      register({
        id: 'engine',
        order: 0,
        collect: (ctx) => { missing.forEach((file) => ctx.note(`Could not load ${file}`)); return []; },
      });
    });
  window.addEventListener('message', onMessage);
})();
