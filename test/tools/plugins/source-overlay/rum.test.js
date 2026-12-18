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
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRum } from '../../../../tools/plugins/source-overlay/rum.js';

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
