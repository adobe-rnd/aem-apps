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
// The Sources palette. It runs in an iframe of the Sidekick, so it cannot touch the page.
// It talks to the engine on the page with postMessage: it says hello until the page's
// loader answers, asks for a scan and shows what comes back.

import revealBlock from './reveal.js';
import { createRum, entryTarget, linkTarget } from './rum.js';

const NS = 'aem-source-overlay';
const HELLO_EVERY_MS = 250;
const HELLO_FOR_MS = 4000;
const README = 'https://github.com/adobe-rnd/aem-apps/blob/main/tools/plugins/source-overlay/README.md';
const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;
const FLASH_MS = 2000;
const CONTEXT_KEYS = ['ref', 'repo', 'owner', 'host', 'previewHost', 'liveHost', 'project', 'referrer'];

const params = new URLSearchParams(window.location.search);
const context = Object.fromEntries(CONTEXT_KEYS.map((key) => [key, params.get(key) || '']));

const state = {
  phase: 'connecting', // connecting, scanning, ready, missing or failed
  origin: '',
  message: '',
  page: null,
  kinds: [],
  regions: [],
  notes: [],
  decisions: [],
  recorder: { on: false, entries: 0 },
  hidden: new Set(),
  boxes: true,
  selected: '',
  flash: '', // the entry of a box label that was just clicked in the page
};

let flashTimer = 0;
const rum = createRum();

const app = document.getElementById('app');

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (value === true) element.setAttribute(key, '');
    else if (value !== false && value != null) element.setAttribute(key, value);
  });
  element.append(...children.flat().filter((child) => child != null && child !== false));
  return element;
}

function send(type, payload = {}) {
  if (!state.origin) return;
  window.parent.postMessage({
    ns: NS, v: 1, type, ...payload,
  }, state.origin);
}

function sendShow() {
  const visible = (kind) => kind.count > 0 && !state.hidden.has(kind.id);
  send('show', { kinds: state.boxes ? state.kinds.filter(visible).map((kind) => kind.id) : [] });
}

function scan() {
  state.phase = 'scanning';
  send('scan');
}

// ---- views ----

const isWebLink = (href) => {
  try {
    return ['https:', 'http:'].includes(new URL(href).protocol);
  } catch (e) {
    return false;
  }
};

function viewMissing() {
  return h(
    'section',
    { class: 'message' },
    h('h2', {}, 'This site doesn\'t load the Source overlay yet'),
    h('p', {}, 'Copy loader.js into the site\'s code and call it before loadPage().'),
    h('p', {}, h('a', { href: README, target: '_blank', rel: 'noopener' }, 'Read how to set it up')),
  );
}

function viewHeader() {
  const path = state.page ? new URL(state.page.url).pathname : '';
  return h(
    'header',
    {},
    h('h1', {}, 'Sources'),
    h('p', { class: 'path' }, path),
    h(
      'div',
      { class: 'bar' },
      h('button', { type: 'button', 'data-action': 'refresh' }, 'Refresh'),
      h('button', { type: 'button', 'data-action': 'boxes', 'aria-pressed': String(state.boxes) }, 'Boxes'),
    ),
  );
}

function viewRecorder() {
  const { on, entries } = state.recorder;
  return h(
    'section',
    { class: 'recorder' },
    h('p', {}, on ? `Recording requests: on · ${entries} requests` : 'Recording requests: off'),
    h('button', { type: 'button', 'data-action': 'record' }, on ? 'Stop recording' : 'Record and reload'),
  );
}

// the colour comes from the page, so it is checked before it goes into a style
const safeColor = (color) => (HEX_COLOR.test(color) ? color : '#6e7781');

function viewLegend() {
  const kinds = state.kinds.filter((kind) => kind.count > 0);
  if (!kinds.length) return null;
  return h(
    'section',
    {},
    h('h2', {}, 'Legend'),
    h('ul', { class: 'legend' }, kinds.map((kind) => h(
      'li',
      {},
      h(
        'label',
        {},
        h('input', {
          type: 'checkbox',
          'data-action': 'kind',
          'data-id': kind.id,
          checked: !state.hidden.has(kind.id),
        }),
        h('span', {
          class: kind.dashed ? 'swatch dashed' : 'swatch',
          style: `--c: ${safeColor(kind.color)}`,
        }),
        `${kind.label} (${kind.count})`,
      ),
    ))),
  );
}

function viewRegion(region, kinds) {
  const open = state.selected === region.id;
  const kind = kinds.find((k) => k.id === region.kind);
  const flash = state.flash === region.id;
  return h(
    'li',
    {
      class: flash ? 'flash' : false,
      style: flash && kind ? `--c: ${safeColor(kind.color)}` : false,
    },
    h('button', {
      type: 'button',
      class: 'region',
      'data-action': 'region',
      'data-id': region.id,
      'aria-expanded': String(open),
    }, region.label, region.drawn ? null : h('span', { class: 'muted' }, ' · not visible')),
    open && h(
      'div',
      { class: 'detail' },
      h('ul', {}, region.details.map((line) => h('li', {}, line))),
      h('ul', { class: 'links' }, region.links.filter((link) => isWebLink(link.href)).map((link) => h(
        'li',
        {},
        h('a', { href: link.href, target: '_blank', rel: 'noopener' }, link.label),
      ))),
    ),
  );
}

function viewRegions() {
  return state.kinds.filter((kind) => kind.count > 0).map((kind) => h(
    'section',
    {},
    h('h2', {}, `${kind.label} (${kind.count})`),
    h('ul', { class: 'regions' }, state.regions.filter((r) => r.kind === kind.id).map((r) => viewRegion(r, state.kinds))),
  ));
}

const PROVIDERS = { TGT: 'Target', AJO: 'Journey Optimizer' };

function viewDecisions() {
  if (!state.decisions.length) return null;
  return h(
    'section',
    {},
    h('h2', {}, 'Web SDK decisions'),
    h('ul', { class: 'decisions' }, state.decisions.map((d) => h(
      'li',
      {},
      h('strong', {}, PROVIDERS[d.provider] || d.provider),
      ` ${d.names.length ? d.names.join(' / ') : d.scope} · `,
      d.displayed ? 'displayed' : 'not displayed',
      ` · ${d.boxed} ${d.boxed === 1 ? 'box' : 'boxes'}`,
    ))),
  );
}

function viewNotes() {
  const adapters = [...new Set(state.notes.map((note) => note.adapter))];
  if (!adapters.length) return null;
  return h(
    'section',
    {},
    h('h2', {}, 'Notes'),
    adapters.map((adapter) => h(
      'div',
      {},
      h('h3', {}, adapter),
      h('ul', { class: 'notes' }, state.notes.filter((n) => n.adapter === adapter).map((n) => h('li', {}, n.text))),
    )),
  );
}

function control(action, id = '') {
  return [...app.querySelectorAll('[data-action]')]
    .find((element) => element.dataset.action === action && (element.dataset.id || '') === id);
}

function render() {
  const { activeElement } = document;
  const focused = activeElement && activeElement.dataset.action
    ? [activeElement.dataset.action, activeElement.dataset.id || ''] : null;
  let views;
  if (state.phase === 'missing') views = [viewMissing()];
  else if (state.phase === 'connecting') views = [h('p', { role: 'status' }, 'Connecting to the page…')];
  else if (state.phase === 'failed') views = [h('p', { role: 'alert' }, state.message)];
  else {
    views = [
      viewHeader(),
      state.message && h('p', { role: 'alert' }, state.message),
      state.phase === 'scanning' && h('p', { role: 'status' }, 'Scanning the page…'),
      viewRecorder(),
      viewLegend(),
      viewRegions(),
      viewDecisions(),
      viewNotes(),
    ];
  }
  app.replaceChildren(...views.flat().filter(Boolean));
  const again = focused && control(...focused);
  if (again) again.focus();
}

// ---- the user ----

app.addEventListener('click', (event) => {
  const link = event.target.closest('.links a');
  if (link) rum(linkTarget(link.textContent));
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const { action, id } = button.dataset;
  if (action === 'refresh') {
    scan();
  } else if (action === 'boxes') {
    state.boxes = !state.boxes;
    sendShow();
  } else if (action === 'record') {
    const on = !state.recorder.on;
    rum(on ? 'record:on' : 'record:off');
    send('record', { on });
  } else if (action === 'region') {
    state.selected = state.selected === id ? '' : id;
    if (state.selected) {
      const region = state.regions.find((r) => r.id === id);
      rum(entryTarget(region?.kind));
    }
    send('focus', { id });
  }
  render();
});

app.addEventListener('change', (event) => {
  const box = event.target;
  if (box.dataset.action !== 'kind') return;
  if (box.checked) state.hidden.delete(box.dataset.id);
  else state.hidden.add(box.dataset.id);
  sendShow();
  render();
});

// ---- messages from the page ----

// A click on a box label in the page: scroll to the entry, unless it is already fully
// visible, and flash it for a moment.
function revealEntry(id) {
  const entry = control('region', id)?.closest('li');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    state.flash = '';
    control('region', id)?.closest('li').classList.remove('flash');
  }, FLASH_MS);
  if (!entry) return;
  const { top, bottom } = entry.getBoundingClientRect();
  const block = revealBlock(top, bottom, window.innerHeight);
  if (block) entry.scrollIntoView({ block });
}

function onMessage(event) {
  const message = event.data;
  if (event.source !== window.parent || !message || message.ns !== NS || message.v !== 1) return;
  if (message.type === 'error' && state.phase !== 'ready' && state.phase !== 'scanning') {
    state.phase = 'failed';
    state.message = message.message;
    render();
    return;
  }
  if (message.type === 'ready' && !state.origin) {
    state.origin = event.origin;
    state.recorder = message.recorder || state.recorder;
    scan();
    render();
    return;
  }
  if (event.origin !== state.origin) return;
  if (message.type === 'result') {
    // The page scans again by itself when it made requests. A scan numbers the regions anew:
    // the open entry stays open by what it is (kind and label), not by its number.
    const open = state.regions.find((r) => r.id === state.selected);
    const isOpen = (r) => !!open && r.kind === open.kind && r.label === open.label;
    Object.assign(state, {
      phase: 'ready',
      message: '',
      page: message.page,
      kinds: message.kinds,
      regions: message.regions,
      notes: message.notes,
      decisions: message.decisions,
      recorder: message.recorder || state.recorder,
    });
    const found = state.regions.find((r) => r.id === state.selected && isOpen(r))
      || state.regions.find(isOpen);
    state.selected = found ? found.id : '';
    sendShow();
    render();
  } else if (message.type === 'error') {
    state.message = message.message;
    render();
  } else if (message.type === 'navigated') {
    scan();
    render();
  } else if (message.type === 'select') {
    rum('label');
    state.selected = message.id;
    state.flash = message.id;
    render();
    revealEntry(message.id);
  }
}

// ---- start ----

function connect() {
  const started = Date.now();
  const hello = () => window.parent.postMessage({
    ns: NS, v: 1, type: 'hello', context,
  }, '*');
  hello();
  const timer = setInterval(() => {
    if (state.origin) {
      clearInterval(timer);
    } else if (Date.now() - started >= HELLO_FOR_MS) {
      clearInterval(timer);
      state.phase = 'missing';
      render();
    } else {
      hello();
    }
  }, HELLO_EVERY_MS);
}

document.body.dataset.theme = params.get('theme') === 'dark' ? 'dark' : 'light';
window.addEventListener('message', onMessage);
window.addEventListener('pagehide', () => send('bye'));
if (context.owner && context.repo) rum(`/${context.owner}/${context.repo}`);
render();
connect();
