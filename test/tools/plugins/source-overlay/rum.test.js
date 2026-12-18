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
/* global globalThis */
import { readFileSync } from 'node:fs';
import {
  afterEach, beforeEach, describe, it, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import { createRum } from '../../../../tools/plugins/source-overlay/rum.js';
import { FakeElement } from './helpers.js';

// Stubs /tools/deps/rum.js on a sampled load: `sampleRUM.sendPing` records each beacon, and
// `sampleRUM` itself records any checkpoint queued for the enhancer. Delete `globalThis.window`
// after the test.
function stubSendPing() {
  const queued = [];
  const pings = [];
  const sampleRUM = (...args) => queued.push(args);
  sampleRUM.sendPing = (checkpoint, time, data) => pings.push({ checkpoint, time, data });
  globalThis.window = { hlx: { rum: { sampleRUM } } };
  return { queued, pings };
}

describe('createRum', () => {
  afterEach(() => { delete globalThis.window; });

  it('sends each target one time, as a click with source source-overlay', () => {
    const { queued, pings } = stubSendPing();
    const send = createRum();
    send('/acme/web');
    send('/acme/web');
    send('record');
    assert.deepEqual(pings.map(({ checkpoint, data }) => [checkpoint, data]), [
      ['click', { source: 'source-overlay', target: '/acme/web' }],
      ['click', { source: 'source-overlay', target: 'record' }],
    ]);
    assert.equal(typeof pings[0].time, 'number');
    assert.deepEqual(queued, []);
  });

  it('sends nothing, and doesn\'t fail, without RUM, on an unsampled load or when RUM fails', () => {
    assert.doesNotThrow(() => createRum()('/acme/web'));
    const queued = [];
    globalThis.window = { hlx: { rum: { sampleRUM: (...args) => queued.push(args) } } };
    assert.doesNotThrow(() => createRum()('/acme/web'));
    assert.deepEqual(queued, []);
    const sampleRUM = () => {};
    sampleRUM.sendPing = () => { throw new Error('rum'); };
    globalThis.window = { hlx: { rum: { sampleRUM } } };
    assert.doesNotThrow(() => createRum()('/acme/web'));
  });
});

describe('source-overlay.html', () => {
  it('is sampled at weight 1, and loads rum.js before the palette', () => {
    const page = readFileSync(new URL('../../../../tools/plugins/source-overlay/source-overlay.html', import.meta.url), 'utf8');
    const rate = page.indexOf('window.SAMPLE_PAGEVIEWS_AT_RATE = \'on\'');
    const rum = page.indexOf('src="/tools/deps/rum.js"');
    const palette = page.indexOf('src="/tools/plugins/source-overlay/source-overlay.js"');
    assert.ok(rate > -1 && rate < rum);
    assert.ok(rum < palette);
  });
});

let loads = 0;

// Loads a fresh palette with fake globals, and returns the RUM targets it sends and ways to
// drive it: page messages, clicks and changes in the palette.
async function openPalette(search = '?owner=acme&repo=web') {
  const targets = [];
  const listeners = {};
  const sampleRUM = () => {};
  sampleRUM.sendPing = (checkpoint, time, { target }) => targets.push(target);
  const app = new FakeElement('main', { querySelectorAll: () => [] });
  globalThis.window = {
    location: { search },
    parent: { postMessage: mock.fn() },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    hlx: { rum: { sampleRUM } },
  };
  // FakeElement can't take text children, so built elements only take what h() does.
  globalThis.document = {
    getElementById: () => app,
    createElement: () => ({
      dataset: {}, setAttribute() {}, addEventListener() {}, append() {},
    }),
    body: { dataset: {} },
    activeElement: null,
  };
  loads += 1;
  await import(`../../../../tools/plugins/source-overlay/source-overlay.js?${loads}`);
  return {
    targets,
    message: (type, data = {}) => listeners.message({
      source: globalThis.window.parent,
      origin: 'https://site.example',
      data: {
        ns: 'aem-source-overlay', v: 1, type, ...data,
      },
    }),
    // a click on an element that matches only these selectors
    click: (matches) => app.listeners.click({
      target: { closest: (selector) => matches[selector] || null },
    }),
    change: (target) => app.listeners.change({ target }),
  };
}

const button = (action, id) => ({ dataset: { action, id } });

describe('the palette', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setInterval', 'setTimeout'] }));
  afterEach(() => {
    mock.timers.reset();
    delete globalThis.window;
    delete globalThis.document;
  });

  it('sends the site when it opens, and nothing without owner or repo', async () => {
    assert.deepEqual((await openPalette()).targets, ['/acme/web']);
    assert.deepEqual((await openPalette('?owner=acme')).targets, []);
    assert.deepEqual((await openPalette('?repo=web')).targets, []);
  });

  it('sends record when Record and reload is clicked, not Stop recording', async () => {
    const palette = await openPalette();
    palette.message('ready');
    palette.click({ 'button[data-action]': button('record') });
    assert.deepEqual(palette.targets, ['/acme/web', 'record']);
    const recording = await openPalette();
    recording.message('ready', { recorder: { on: true, entries: 0 } });
    recording.click({ 'button[data-action]': button('record') });
    assert.deepEqual(recording.targets, ['/acme/web']);
  });

  it('sends entry when an entry is opened, not when it is closed', async () => {
    const palette = await openPalette();
    palette.message('ready');
    palette.click({ 'button[data-action]': button('region', 'r1') });
    assert.deepEqual(palette.targets, ['/acme/web', 'entry']);
    const open = await openPalette();
    open.message('ready');
    open.message('select', { id: 'r1' });
    open.click({ 'button[data-action]': button('region', 'r1') });
    assert.deepEqual(open.targets, ['/acme/web', 'label']);
  });

  it('sends link when a link of an entry is clicked, nothing for other controls', async () => {
    const palette = await openPalette();
    palette.message('ready');
    palette.click({ 'button[data-action]': button('refresh') });
    palette.click({ 'button[data-action]': button('boxes') });
    palette.change({ dataset: { action: 'kind', id: 'block' }, checked: false });
    assert.deepEqual(palette.targets, ['/acme/web']);
    palette.click({ '.links a': {} });
    assert.deepEqual(palette.targets, ['/acme/web', 'link']);
  });

  it('sends label when a box label in the page is clicked', async () => {
    const palette = await openPalette();
    palette.message('ready');
    palette.message('select', { id: 'r1' });
    assert.deepEqual(palette.targets, ['/acme/web', 'label']);
  });
});
