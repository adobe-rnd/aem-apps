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
import { createRum, entryTarget, linkTarget } from '../../../../tools/plugins/source-overlay/rum.js';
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

describe('entryTarget', () => {
  it('uses the kind id for core and adapter kinds', () => {
    assert.equal(entryTarget('page'), 'entry:page');
    assert.equal(entryTarget('fragment'), 'entry:fragment');
    assert.equal(entryTarget('sheet'), 'entry:sheet');
    assert.equal(entryTarget('json'), 'entry:json');
    assert.equal(entryTarget('api'), 'entry:api');
    assert.equal(entryTarget('target'), 'entry:target');
    assert.equal(entryTarget('ajo'), 'entry:ajo');
    assert.equal(entryTarget('ajoSlot'), 'entry:ajoSlot');
    assert.equal(entryTarget('optimizely'), 'entry:optimizely');
    assert.equal(entryTarget('pageCode'), 'entry:pageCode');
    assert.equal(entryTarget('jet2Test'), 'entry:jet2Test');
    assert.equal(entryTarget('custom-kind'), 'entry:custom-kind');
  });

  it('keeps a kind id of 31 characters but not 32', () => {
    assert.equal(entryTarget('a'.repeat(31)), `entry:${'a'.repeat(31)}`);
    assert.equal(entryTarget('a'.repeat(32)), 'entry:other');
  });

  it('uses other for malformed or non-string kind ids', () => {
    assert.equal(entryTarget(''), 'entry:other');
    assert.equal(entryTarget('a b'), 'entry:other');
    assert.equal(entryTarget('a.b'), 'entry:other');
    assert.equal(entryTarget('<b>'), 'entry:other');
    assert.equal(entryTarget('../x'), 'entry:other');
    assert.equal(entryTarget(undefined), 'entry:other');
    assert.equal(entryTarget(7), 'entry:other');
  });
});

describe('linkTarget', () => {
  it('classifies Edit, Target and AJO links by the first word', () => {
    assert.equal(linkTarget('Edit'), 'link:edit');
    assert.equal(linkTarget('Edit /path'), 'link:edit');
    assert.equal(linkTarget('Target'), 'link:target');
    assert.equal(linkTarget('Target activity'), 'link:target');
    assert.equal(linkTarget('Target activities'), 'link:target');
    assert.equal(linkTarget('AJO'), 'link:ajo');
    assert.equal(linkTarget('AJO campaign'), 'link:ajo');
    assert.equal(linkTarget('AJO campaigns'), 'link:ajo');
  });

  it('uses other for unrecognized labels', () => {
    assert.equal(linkTarget('Editor'), 'link:other');
    assert.equal(linkTarget('Targeted'), 'link:other');
    assert.equal(linkTarget('AJOX'), 'link:other');
    assert.equal(linkTarget('Open Edit'), 'link:other');
    assert.equal(linkTarget('edit'), 'link:other');
    assert.equal(linkTarget(''), 'link:other');
    assert.equal(linkTarget('https://da.live/edit'), 'link:other');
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

function showRegions(palette) {
  palette.message('ready');
  palette.message('result', {
    page: { url: 'https://site.example/', title: '' },
    kinds: [
      { id: 'fragment', label: 'Fragment', count: 1 },
      { id: 'page', label: 'Page', count: 1 },
      { id: 'a b', label: 'Custom kind', count: 1 },
    ],
    regions: [
      {
        id: 'r1', kind: 'fragment', label: 'Fragment', details: [], links: [],
      },
      {
        id: 'r2', kind: 'page', label: 'Page', details: [], links: [],
      },
      {
        id: 'r3', kind: 'a b', label: 'Custom entry', details: [], links: [],
      },
    ],
    notes: [],
    decisions: [],
  });
}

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

  it('sends record:on when Record and reload is clicked', async () => {
    const palette = await openPalette();
    palette.message('ready');
    palette.click({ 'button[data-action]': button('record') });
    assert.deepEqual(palette.targets, ['/acme/web', 'record:on']);
  });

  it('sends record:off when Stop recording is clicked', async () => {
    const palette = await openPalette();
    palette.message('ready', { recorder: { on: true, entries: 0 } });
    palette.click({ 'button[data-action]': button('record') });
    assert.deepEqual(palette.targets, ['/acme/web', 'record:off']);
  });

  it('sends entry:<kind> once for each kind opened', async () => {
    const palette = await openPalette();
    showRegions(palette);
    palette.click({ 'button[data-action]': button('region', 'r1') });
    palette.click({ 'button[data-action]': button('region', 'r2') });
    palette.click({ 'button[data-action]': button('region', 'r1') });
    assert.deepEqual(palette.targets, ['/acme/web', 'entry:fragment', 'entry:page']);
  });

  it('sends entry:other when a region has an invalid kind id', async () => {
    const palette = await openPalette();
    showRegions(palette);
    palette.click({ 'button[data-action]': button('region', 'r3') });
    assert.deepEqual(palette.targets, ['/acme/web', 'entry:other']);
  });

  it('sends nothing when an entry is closed', async () => {
    const palette = await openPalette();
    showRegions(palette);
    palette.message('select', { id: 'r1' });
    palette.click({ 'button[data-action]': button('region', 'r1') });
    assert.deepEqual(palette.targets, ['/acme/web', 'label']);
  });

  it('sends link:<class> from the text of a clicked entry link', async () => {
    const palette = await openPalette();
    palette.message('ready');
    palette.click({ '.links a': { textContent: 'Edit' } });
    palette.click({ '.links a': { textContent: 'AJO campaigns' } });
    palette.click({ '.links a': { textContent: 'Edit /path' } });
    assert.deepEqual(palette.targets, ['/acme/web', 'link:edit', 'link:ajo']);
  });

  it('sends nothing for other controls', async () => {
    const palette = await openPalette();
    palette.message('ready');
    palette.click({ 'button[data-action]': button('refresh') });
    palette.click({ 'button[data-action]': button('boxes') });
    palette.change({ dataset: { action: 'kind', id: 'block' }, checked: false });
    assert.deepEqual(palette.targets, ['/acme/web']);
  });

  it('sends label when a box label in the page is clicked', async () => {
    const palette = await openPalette();
    palette.message('ready');
    palette.message('select', { id: 'r1' });
    assert.deepEqual(palette.targets, ['/acme/web', 'label']);
  });
});
