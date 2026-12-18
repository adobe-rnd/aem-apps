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
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedUrl, channelsFor, fillChannel, resolveDoc,
} from '../../../../../../tools/apps/sc-studio/core/model/channels.js';

test('resolveDoc: Studio\'s own hash first, then DA\'s context', () => {
  assert.deepEqual(resolveDoc({ org: 'x', repo: 'y' }, '#/acme/shop/offers/spring'), { org: 'acme', site: 'shop', path: '/offers/spring' });
  assert.deepEqual(resolveDoc({ path: '/acme/shop/offers/spring.html' }, ''), { org: 'acme', site: 'shop', path: '/offers/spring' });
  assert.deepEqual(resolveDoc({ org: 'acme', repo: 'shop', path: '/acme/shop' }, '#/acme/shop'), { org: 'acme', site: 'shop', path: '/' });
  assert.deepEqual(resolveDoc(undefined, '#/a/b/c.html'), { org: 'a', site: 'b', path: '/c' });
});

test('fillChannel: the record\'s tokens, the tier\'s host, and an index as its folder', () => {
  const doc = { org: 'acme', site: 'shop', path: '/offers/spring' };
  assert.equal(fillChannel('https://x.example/?tier={tier}&p={path}&s={slug}', doc, 'preview'), 'https://x.example/?tier=preview&p=/offers/spring&s=spring');
  assert.equal(fillChannel('https://main--{site}--{org}.aem.{tld}{path}', doc, 'live'), 'https://main--shop--acme.aem.live/offers/spring');
  assert.equal(fillChannel('https://main--{site}--{org}.aem.{tld}{path}', { ...doc, path: '/offers/index' }, 'preview'), 'https://main--shop--acme.aem.page/offers/');
});

test('allowedUrl: https, or localhost http only while Studio runs locally', () => {
  assert.equal(allowedUrl('https://x.example/', false), true);
  assert.equal(allowedUrl('http://x.example/', true), false);
  assert.equal(allowedUrl('http://localhost:3000/', false), false);
  assert.equal(allowedUrl('http://localhost:3000/', true), true);
  assert.equal(allowedUrl(undefined, true), false);
});

test('channelsFor: labelled rows with an allowed URL and a known device, local first, this model\'s', () => {
  const config = {
    channels: {
      data: [
        { label: 'Site', url: 'https://x.example/', device: 'Desktop' },
        { label: 'Local', url: 'http://localhost:3000/', device: 'phone' },
        { label: 'Other model', url: 'https://o.example/', schema: 'offer' },
        { label: 'No device known', url: 'https://d.example/', device: 'watch' },
        { url: 'https://nolabel.example/' },
      ],
    },
  };
  assert.deepEqual(channelsFor(config, 'alert', true).map((c) => c.label), ['Local', 'Site']);
  assert.deepEqual(channelsFor(config, 'alert', false).map((c) => c.label), ['Site']);
  assert.deepEqual(channelsFor(config, 'offer', false).map((c) => c.label), ['Site', 'Other model']);
  assert.equal(channelsFor(config, 'alert', false)[0].device, 'desktop');
  assert.deepEqual(channelsFor({}, '', false), []);
});

test('channelsFor: rows for other models only when none is for this one', () => {
  const config = { previews: { data: [{ label: 'Offer', url: 'https://o.example/', schema: 'offer' }] } };
  assert.deepEqual(channelsFor(config, 'alert', false).map((c) => c.label), ['Offer']);
});
