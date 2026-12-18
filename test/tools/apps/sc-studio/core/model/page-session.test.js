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
  appIsAllowed, channelOrigins, pageRecords, pageSummary, parseSite,
} from '../../../../../../tools/apps/sc-studio/core/model/page-session.js';

const config = {
  channels: {
    data: [
      { label: 'App', url: 'https://my-app.vercel.app/?tier={tier}' },
      { label: 'Page', url: 'https://main--{site}--{org}.aem.{tld}/' },
      { label: 'Broken', url: 'not a url' },
    ],
  },
};

test('parseSite: org/site, as the app names it', () => {
  assert.deepEqual(parseSite('acme/shop'), { org: 'acme', site: 'shop' });
  assert.equal(parseSite('acme'), null);
  assert.equal(parseSite('acme/shop/extra'), null);
  assert.equal(parseSite(undefined), null);
});

test('channelOrigins: the origins of the channels\' URLs, tokens filled, bad rows left out', () => {
  assert.deepEqual(channelOrigins(config, 'acme', 'shop'), [
    'https://my-app.vercel.app', 'https://my-app.vercel.app',
    'https://main--shop--acme.aem.page', 'https://main--shop--acme.aem.live',
  ]);
  assert.deepEqual(channelOrigins({ previews: { data: [{ url: 'https://p.example/' }] } }, 'a', 's'), ['https://p.example', 'https://p.example']);
  assert.deepEqual(channelOrigins(undefined, 'a', 's'), []);
});

test('appIsAllowed: localhost, or an origin a channel lists', () => {
  assert.equal(appIsAllowed(config, 'acme', 'shop', 'https://my-app.vercel.app'), true);
  assert.equal(appIsAllowed(config, 'acme', 'shop', 'https://other.example.com'), false);
  assert.equal(appIsAllowed({}, 'acme', 'shop', 'http://localhost:3000'), true);
  assert.equal(appIsAllowed({}, 'acme', 'shop', 'http://127.0.0.1:3000'), true);
});

test('pageRecords: site paths only, each named as the app labels it, else by its file name', () => {
  const labels = { '/offers/spring': 'Spring sale', '/offers/empty': '' };
  assert.deepEqual(pageRecords(['/offers/spring', '/offers/empty', 'nope', 7, '/a/b'], labels), [
    { path: '/offers/spring', label: 'Spring sale' },
    { path: '/offers/empty', label: 'empty' },
    { path: '/a/b', label: 'b' },
  ]);
  assert.deepEqual(pageRecords(undefined, undefined), []);
});

test('pageSummary: the status line and the address tooltip, singular and plural', () => {
  assert.deepEqual(pageSummary('acme', 'shop', 1, true), {
    title: 'acme/shop · 1 record on this page',
    status: 'acme/shop · 1 record on this page · click anything to edit it',
  });
  assert.equal(pageSummary('acme', 'shop', 3, false).status, 'acme/shop · 3 records on this page · previewing');
});
