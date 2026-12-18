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
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../../../tools/deps/rum.js', import.meta.url), 'utf8');

// Runs tools/deps/rum.js with a fake page, and returns that page's `window` and the beacons it
// sent. The page origin differs from the collector origin, so each body is a JSON string.
function loadRum({ search = '', rate } = {}) {
  const beacons = [];
  const window = {
    location: { search, href: 'https://site.example/page' },
    origin: 'https://tools.example',
    SAMPLE_PAGEVIEWS_AT_RATE: rate,
    addEventListener() {},
    performance: { now: () => 5, timeOrigin: 0 },
  };
  const globals = {
    window,
    navigator: { sendBeacon(url, body) { beacons.push({ url, data: JSON.parse(body) }); } },
    document: { querySelector: () => null, head: { appendChild() {} }, dispatchEvent() {} },
    console: { debug() {} },
  };
  // eslint-disable-next-line no-new-func
  new Function(...Object.keys(globals), source)(...Object.values(globals));
  return { window, beacons };
}

describe('tools/deps/rum.js', () => {
  it('samples every load at weight 1 with SAMPLE_PAGEVIEWS_AT_RATE on', () => {
    const { window, beacons } = loadRum({ rate: 'on' });
    assert.equal(window.hlx.rum.weight, 1);
    assert.equal(window.hlx.rum.isSelected, true);
    assert.equal(beacons.length, 1);
    assert.equal(beacons[0].url, 'https://tools.example/.rum/1');
    assert.equal(beacons[0].data.checkpoint, 'top');
    assert.equal(beacons[0].data.weight, 1);
  });

  it('keeps the other sampling rates', () => {
    assert.equal(loadRum({ search: '?rum=on' }).window.hlx.rum.weight, 1);
    assert.equal(loadRum({ rate: 'high' }).window.hlx.rum.weight, 10);
    assert.equal(loadRum({ rate: 'low' }).window.hlx.rum.weight, 1000);
    assert.equal(loadRum().window.hlx.rum.weight, 100);
  });

  it('sends nothing with ?rum=off, also with SAMPLE_PAGEVIEWS_AT_RATE on', () => {
    assert.deepEqual(loadRum({ search: '?rum=off' }).beacons, []);
    assert.deepEqual(loadRum({ search: '?rum=off', rate: 'on' }).beacons, []);
  });

  it('sends one beacon at once with sampleRUM.sendPing', () => {
    const { window, beacons } = loadRum({ search: '?rum=on' });
    window.hlx.rum.sampleRUM.sendPing('click', 7, { source: 's', target: 't' });
    assert.equal(beacons.length, 2);
    assert.equal(beacons[1].url, 'https://tools.example/.rum/1');
    const { id, ...data } = beacons[1].data;
    assert.equal(id, window.hlx.rum.id);
    assert.deepEqual(data, {
      weight: 1,
      referer: 'https://site.example/page',
      checkpoint: 'click',
      t: 7,
      source: 's',
      target: 't',
    });
  });
});
