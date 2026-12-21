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
/* eslint-disable import/no-unresolved */
/* eslint-disable no-use-before-define -- the view and its actions call each other */
import { LitElement, html } from 'da-lit';
import { createBridge } from './bridge.js';
import {
  DEVICES, channelsFor, fitScreen,
} from './channels.js';
import {
  daSdkUrl, previewHostUrl, sitePath, waitForEditor,
} from './editor.js';

/**
 * The split-view extension: frames a website next to the structured content editor and keeps it
 * on the author's draft.
 *
 *   1. `editor.js`    DA Live registers the extension: document, port, capabilities.
 *   2. `config.js`    the `sc-live` sheet says which pages preview the record.
 *   3. `bridge.js`    the draft goes from the editor to the framed page, clicks come back.
 *   4. this file      the toolbar, the screen around the page, and the page's status.
 */

const STATUS = {
  waiting: { label: 'Connecting…', tone: 'pending' },
  connecting: { label: 'Connecting…', tone: 'pending' },
  live: { label: 'Live', detail: 'showing your edits', tone: 'live' },
  lagging: { label: 'Catching up…', tone: 'pending' },
  'not-listening': {
    label: 'Not live',
    detail: 'not showing your edits',
    tone: 'off',
    hint: 'This page doesn’t use the preview SDK: it shows the content it loads itself.',
  },
  'no-live-data': {
    label: 'Not live',
    detail: 'not showing your edits',
    tone: 'off',
    hint: 'This editor doesn’t share unsaved edits with extensions.',
  },
};

const icon = (path) => html`
  <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d=${path}/></svg>`;
const RELOAD = 'M15.6 6.1A6.5 6.5 0 1 0 16.5 10h-1.6a4.9 4.9 0 1 1-1-3h-2.4v1.6h5V3.6h-1.6z';
const EXTERNAL = 'M11 3h6v6h-1.6V5.7l-6.3 6.3-1.1-1.1 6.3-6.3H11zM4 5h5v1.6H5.6v7.8h7.8V11H15v5H4z';

const state = {
  editor: null,
  bridge: null,
  createPreviewHost: null,
  rows: [],
  configError: null,
  schema: '',
  channels: [],
  skipped: [],
  channel: 0,
  device: 'fit',
  status: 'waiting',
  selectable: false,
  // 'browse' (the site works as usual), 'select' (Inspect) or 'edit' (Edit).
  mode: 'browse',
  frame: null,
  host: null,
  pane: { width: 0, height: 0 },
  problem: '',
  ready: false,
};

/** The pane. The shared lit bundle has no `render()`, so a light-DOM element does it. */
class LivePreviewPane extends LitElement {
  static properties = { view: { attribute: false } };

  createRenderRoot() { return this; }

  render() { return this.view; }
}
customElements.define('sc-live-pane', LivePreviewPane);
const app = document.body.appendChild(document.createElement('sc-live-pane'));
const SCHEMA_WAIT = 2000;

function screenStyle() {
  const screen = fitScreen(state.device, state.pane);
  if (!screen) return '';
  const { width, height, scale } = screen;
  return `--screen-width: ${width}px; --screen-height: ${height}px; --screen-scale: ${scale}`;
}

/** One page shows as its name; several as a picker. */
function pagePicker(channel) {
  if (state.channels.length < 2) {
    return html`<span class="page-name" title="Page">${channel.label}</span>`;
  }
  return html`
    <select class="picker page" aria-label="Page" title="Page"
      @change=${(e) => selectChannel(Number(e.target.value))}>
      ${state.channels.map((c, i) => html`
        <option value=${i} ?selected=${i === state.channel}>${c.label}</option>`)}
    </select>`;
}

/**
 * The toolbar, in three zones: what the pane shows (page and screen), what a click on the page
 * does (Browse, Inspect, Edit), and the page's status with its actions. A hint about why the
 * page isn't live gets its own line under them.
 */
function toolbar() {
  const channel = state.channels[state.channel];
  const status = STATUS[state.bridge?.live === false ? 'no-live-data' : state.status];
  const full = status.detail ? `${status.label} · ${status.detail}` : status.label;
  return html`
    <header class="toolbar">
      <div class="zone start">
        ${pagePicker(channel)}
        <select class="picker" aria-label="Screen" title="Screen"
          @change=${(e) => { state.device = e.target.value; update(); }}>
          ${Object.entries(DEVICES).map(([id, d]) => html`
            <option value=${id} ?selected=${id === state.device}>${d.label}</option>`)}
        </select>
      </div>
      ${modeControl()}
      <div class="zone end">
        <p class="status" data-tone=${status.tone} role="status" title=${full}>
          <span class="dot" aria-hidden="true"></span><span class="status-text">${status.label}</span>
          ${status.detail ? html`<span class="sr-only"> · ${status.detail}</span>` : ''}
        </p>
        <span class="divider" aria-hidden="true"></span>
        <button type="button" class="icon" title="Reload the page" aria-label="Reload the page"
          @click=${reload}>${icon(RELOAD)}</button>
        <a class="icon" href=${channel.url} target="_blank" rel="noopener"
          title="Open this page in a new tab" aria-label="Open this page in a new tab">${icon(EXTERNAL)}</a>
      </div>
      ${status.hint ? html`<p class="hint">${status.hint}</p>` : ''}
    </header>`;
}

const canUse = (mode) => {
  if (!state.selectable || !state.bridge?.canSelect) return false;
  return mode !== 'edit' || (!!state.host?.editable && state.bridge.canEdit);
};

/** Older hosts only know select mode. */
function applyMode() {
  const { host } = state;
  if (!host) return;
  if (typeof host.setMode === 'function') host.setMode(state.mode);
  else host.setSelectMode(state.mode === 'select');
}

const MODES = [
  { mode: 'browse', label: 'Browse', title: 'Use the page like a visitor' },
  { mode: 'select', label: 'Inspect', title: 'Click a part of the page to go to its field in the form' },
  { mode: 'edit', label: 'Edit', title: 'Click text on the page to edit it there' },
];

/**
 * What a click on the page does: Browse, Inspect or Edit, one at a time. Inspect is offered
 * when the page tags its fields and the editor can select them; Edit also needs the page and
 * the editor to write text. Without Inspect or Edit there is nothing to choose.
 */
function modeControl() {
  const modes = MODES.filter(({ mode }) => mode === 'browse' || canUse(mode));
  if (modes.length < 2) return '';
  const choose = (mode) => {
    if (mode === state.mode) return;
    state.mode = mode;
    applyMode();
    update();
  };
  return html`
    <div class="modes" role="group" aria-label="Clicks on the page">
      ${modes.map(({ mode, label, title }) => html`
        <button type="button" class="mode" title=${title}
          aria-pressed=${state.mode === mode ? 'true' : 'false'} @click=${() => choose(mode)}>
          <span class="mode-text" data-text=${label}>${label}</span>
        </button>`)}
    </div>`;
}

function message(title, body) {
  return html`<section class="message"><h1>${title}</h1><p>${body}</p></section>`;
}

function view() {
  if (state.problem) return message('The preview can’t start', state.problem);
  if (!state.editor) {
    return message(
      'Open this from the structured content editor',
      'This extension previews the record you are editing. Add it to the site’s sc-library sheet, '
        + 'then choose it in the editor.',
    );
  }
  if (!state.ready) return html`<p class="loading" role="status">Loading the preview…</p>`;
  if (['no-sheet', 'no-config'].includes(state.configError)) {
    return message(
      'No preview pages configured',
      'Add an sc-live sheet to the site config, with a row per page: schema (or *), '
        + 'label, url and device.',
    );
  }
  if (state.configError) {
    return message(
      'The site config can’t be read',
      state.configError === 'denied'
        ? 'You don’t have access to this site’s config, which lists the preview pages.'
        : 'Reload to try again. The config lists the preview pages.',
    );
  }
  if (!state.channels.length) {
    const labels = (reason) => state.skipped.filter((s) => s.reason === reason).map((s) => s.label);
    const notes = [
      [labels('url'), 'can’t be framed: use an https URL whose host only {org} and {site} fill in'],
      [labels('same-origin'), 'can’t be framed: the page must not be on this extension’s origin'],
    ].filter(([names]) => names.length).map(([names, why]) => ` ${names.join(', ')} ${why}.`);
    return message(
      'No page previews this record',
      `The sc-live sheet has no page for ${state.schema || 'this'} records.${notes.join('')} `
        + 'Add a row with its schema, or *, a label and the page URL.',
    );
  }
  const style = screenStyle();
  return html`
    ${toolbar()}
    <div class="stage">
      <div class="screen ${style ? 'scaled' : 'fit'}" style=${style}>${state.frame}</div>
    </div>`;
}

const pane = new ResizeObserver(([entry]) => {
  const { width, height } = entry.contentRect;
  if (width === state.pane.width && height === state.pane.height) return;
  state.pane = { width, height };
  update();
});
let observed = null;

async function update() {
  app.view = view();
  await app.updateComplete;
  const stage = app.querySelector('.stage');
  if (stage === observed) return;
  if (observed) pane.unobserve(observed);
  if (stage) pane.observe(stage);
  observed = stage;
}

function connectFrame() {
  state.host?.destroy();
  const channel = state.channels[state.channel];
  const frame = document.createElement('iframe');
  frame.title = `${channel.label} preview`;
  // The page runs as itself, on its own origin, but can't navigate the editor away.
  frame.sandbox = 'allow-scripts allow-same-origin allow-forms allow-popups '
    + 'allow-popups-to-escape-sandbox allow-downloads';
  frame.src = channel.url;
  state.frame = frame;
  state.status = 'connecting';
  state.selectable = false;
  state.host = state.createPreviewHost({
    frame,
    origin: new URL(channel.url).origin,
    onSelect: (selection) => state.bridge.select(selection),
    onEdit: (edit) => state.bridge.edit(edit),
    onStatus: (status) => {
      state.status = status;
      update();
    },
    onSelectable: (selectable) => {
      state.selectable = selectable;
      // A page that can't edit in place (or a reloaded one that can't any more) stays usable.
      if (state.mode !== 'browse' && !canUse(state.mode)) {
        state.mode = canUse('select') ? 'select' : 'browse';
        applyMode();
      }
      update();
    },
  });
  applyMode();
  state.bridge?.attach(state.host);
}

function selectChannel(index) {
  state.channel = index;
  state.device = state.channels[index].device;
  connectFrame();
  update();
}

/** A fresh frame: setting `src` to the same URL with a hash wouldn't reload the page. */
function reload() {
  connectFrame();
  update();
}

/** Picks the pages for the record; reconnects only when they change. */
function chooseChannels() {
  const record = { ...state.editor.context, schema: state.schema };
  const { channels, skipped } = channelsFor(state.rows, record, {
    selfOrigin: window.location.origin,
  });
  state.skipped = skipped;
  const same = channels.length === state.channels.length
    && channels.every((c, i) => c.url === state.channels[i].url);
  if (same) return;
  state.channels = channels;
  if (channels.length) selectChannel(0);
  else {
    state.host?.destroy();
    state.host = null;
    state.frame = null;
  }
}

async function readRows(editor) {
  try {
    state.rows = await editor.readConfig();
  } catch (error) {
    // The pages come from the config only: without it, the pane says what to add.
    state.configError = error.reason ?? 'failed';
    if (!['no-sheet', 'no-config'].includes(state.configError)) {
      // eslint-disable-next-line no-console
      console.warn(error.message);
    }
  }
}

async function load(url, what) {
  try {
    return await import(url);
  } catch (error) {
    throw new Error(`${what} didn’t load from ${url}.`, { cause: error });
  }
}

async function start() {
  const editor = await waitForEditor();
  if (!editor) {
    update();
    return;
  }
  state.editor = editor;
  update();

  try {
    const [{ createHostActions }, { createPreviewHost }] = await Promise.all([
      load(daSdkUrl(window.location.search), 'The DA SDK'),
      load(previewHostUrl(window.location.search), 'The preview SDK'),
      readRows(editor),
    ]);
    state.createPreviewHost = createPreviewHost;
    const actions = createHostActions({ port: editor.port, capabilities: editor.capabilities });
    state.bridge = createBridge({
      actions,
      editor,
      sitePath,
      onRecord: ({ schema }) => {
        if (state.ready && schema === state.schema) return;
        state.schema = schema;
        state.ready = true;
        chooseChannels();
        update();
      },
    });
  } catch (error) {
    state.problem = error.message;
    update();
    return;
  }
  if (state.host) state.bridge.attach(state.host);

  // Without live data the record's schema never arrives: pick the pages for any schema.
  const withoutSchema = () => {
    if (state.ready) return;
    state.ready = true;
    chooseChannels();
    update();
  };
  if (state.bridge.live) setTimeout(withoutSchema, SCHEMA_WAIT);
  else withoutSchema();
}

start();
