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
// Copy this file into your site's code (for example scripts/source-overlay.js) and call it
// before loadPage():
//
//   import sourceOverlay from './source-overlay.js';
//   sourceOverlay({ adapters: [], config: {} }).then(loadPage, loadPage);
//
// For visitors it does one sessionStorage read and adds one message listener. Scripts
// are only loaded from `origins`, from a fixed path, and only after a message from the
// Sources palette or after someone turned on recording in this tab.

const NS = 'aem-source-overlay';
const KEY = 'aem-source-overlay';
const PAGE_PATH = '/tools/plugins/source-overlay/page/';
const DEFAULT_ORIGINS = [/^https:\/\/main--aem-apps--adobe-rnd\.aem\.(page|live)$/];
const RECORDER_WAIT_MS = 3000;
const RECORDING_MAX_AGE_MS = 60 * 60 * 1000;
const REOPEN_MAX_AGE_MS = 60 * 1000;
const REOPEN_POLL_MS = 250;
const REOPEN_GIVE_UP_MS = 20 * 1000;

function readSession() {
  try {
    return JSON.parse(sessionStorage.getItem(KEY));
  } catch (e) {
    return null;
  }
}

// The pinned button of a Sidekick plugin has the plugin id as its class. The Sidekick
// keeps it in nested open shadow roots.
function findPluginButton(id) {
  const roots = [...document.querySelectorAll('aem-sidekick')].map((host) => host.shadowRoot);
  while (roots.length) {
    const root = roots.pop();
    if (root) {
      const button = [...root.querySelectorAll('sk-action-button')].find((b) => b.classList.contains(id));
      if (button) return button;
      roots.push(...[...root.querySelectorAll('*')].map((e) => e.shadowRoot));
    }
  }
  return null;
}

// "Record and reload" and "Stop recording" reload the page, which closes the palette. The
// engine leaves `reopen` in the flag; click the plugin's button once to open it again.
function reopenPalette(saved) {
  try {
    if (!saved || !saved.reopen) return;
    const { reopen, ...flag } = saved;
    if (saved.record === true) sessionStorage.setItem(KEY, JSON.stringify(flag));
    else sessionStorage.removeItem(KEY);
    const { id, at } = reopen;
    const age = Date.now() - at;
    if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || !(age >= 0 && age <= REOPEN_MAX_AGE_MS)) return;
    let waited = 0;
    const poll = () => {
      waited += REOPEN_POLL_MS;
      try {
        const button = findPluginButton(id);
        if (button) {
          button.click();
          return;
        }
      } catch (e) {
        // Try again until the time is up.
      }
      if (waited < REOPEN_GIVE_UP_MS) setTimeout(poll, REOPEN_POLL_MS);
    };
    setTimeout(poll, REOPEN_POLL_MS);
  } catch (e) {
    // The palette stays closed; the page is not affected.
  }
}

function injectScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.append(script);
  });
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => { setTimeout(resolve, ms); })]);
}

async function loadAdapter(api, url, failures) {
  try {
    const module = await import(url);
    if (typeof module.default === 'function') await module.default(api);
  } catch (e) {
    failures.push(`Could not load the site adapter ${url}: ${e.message}`);
  }
}

export default async function sourceOverlay(options = {}) {
  const { origins = DEFAULT_ORIGINS, adapters = [], config = {} } = options;
  const trusted = (origin) => typeof origin === 'string' && origins.some((re) => re.test(origin));
  let engine = null;

  function loadEngine(origin) {
    if (engine && engine.origin !== origin) {
      throw new Error(`This page loaded the Source overlay from ${engine.origin}. Reload it to use this version.`);
    }
    if (!engine) {
      const promise = (async () => {
        await injectScript(`${origin}${PAGE_PATH}engine.js`);
        const api = window.aemSourceOverlay;
        await api.ready;
        api.configure(config);
        const failures = [];
        await Promise.all(adapters.map((url) => loadAdapter(api, url, failures)));
        if (failures.length) {
          api.register({
            id: 'loader',
            kinds: {},
            order: 0,
            collect: (ctx) => { failures.forEach((text) => ctx.note(text)); return []; },
          });
        }
        return api;
      })();
      // A failed load is tried again on the next hello.
      promise.catch(() => { engine = null; });
      engine = { origin, promise };
    }
    return engine.promise;
  }

  window.addEventListener('message', async (event) => {
    const message = event.data;
    if (!message || message.ns !== NS || message.v !== 1 || message.type !== 'hello') return;
    if (!trusted(event.origin)) return;
    // The Sidekick palette is an iframe of this page. Windows that opened the page, or
    // that frame it, are not.
    const { source } = event;
    if (!source || source === window || source.parent !== window) return;
    try {
      const api = await loadEngine(event.origin);
      api.connect(source, event.origin, message.context);
    } catch (e) {
      const { message: text } = e;
      source.postMessage({
        ns: NS, v: 1, type: 'error', message: text,
      }, event.origin);
    }
  });

  const saved = readSession();
  reopenPalette(saved);
  // A flag that nobody renewed for an hour is stale; one without `since` is too.
  const fresh = saved && Date.now() - saved.since <= RECORDING_MAX_AGE_MS;
  if (saved && saved.record && fresh && trusted(saved.origin)) {
    const recorder = injectScript(`${saved.origin}${PAGE_PATH}recorder.js`).catch(() => {});
    await withTimeout(recorder, RECORDER_WAIT_MS);
  }
}
