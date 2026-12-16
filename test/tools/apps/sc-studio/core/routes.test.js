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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  channelUrl, ewOrigin, pageUrl, schemaEditorUrl, servedUrl, studioPageUrl, studioRecordUrl,
} from '../../../../../tools/apps/sc-studio/core/routes.js';

test('Open goes to the record in Studio, on the code Studio runs now, in the live form', () => {
  const at = (host) => studioRecordUrl('acme', 'demo-site', '/content/items/x', host);
  assert.equal(at('localhost'), 'https://author.aem.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio?ref=local#/acme/demo-site/content/items/x');
  assert.equal(at('main--aem-apps--adobe-rnd.aem.live'), 'https://author.aem.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio#/acme/demo-site/content/items/x');
  assert.equal(at('feat-x--aem-apps--adobe-rnd.aem.page'), 'https://author.aem.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio?ref=feat-x#/acme/demo-site/content/items/x');
});

test('Open record carries the app page it came from, for View on page', () => {
  assert.equal(
    studioRecordUrl('acme', 'demo-site', '/content/alerts/a', 'main--aem-apps--adobe-rnd.aem.live', { from: 'https://app.example/?persona=x' }),
    'https://author.aem.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio?from=https%3A%2F%2Fapp.example%2F%3Fpersona%3Dx#/acme/demo-site/content/alerts/a',
  );
});

test('View on page opens the app in page mode with the record in the rail', () => {
  assert.equal(
    studioPageUrl('https://app.example/', '/content/alerts/a', 'feat-x--aem-apps--adobe-rnd.aem.page'),
    'https://author.aem.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio?ref=feat-x&app=https%3A%2F%2Fapp.example%2F&record=%2Fcontent%2Falerts%2Fa',
  );
  assert.ok(!studioPageUrl('https://a.example/', '/x', 'localhost').includes('#'), 'no record hash: Studio opens in page mode');
});

test('Links go back to the Experience Workspace host that frames Studio', () => {
  assert.equal(ewOrigin(['https://author.aem.live']), 'https://author.aem.live');
  assert.equal(ewOrigin(['https://da.live']), 'https://da.live');
  assert.equal(ewOrigin([], 'https://author.aem.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio'), 'https://author.aem.live', 'referrer when there are no ancestors (Firefox)');
  assert.equal(ewOrigin(['https://evil.example'], 'https://evil.example/'), 'https://author.aem.live', 'only EW hosts, else author.aem.live');
  assert.equal(ewOrigin([], 'not a url'), 'https://author.aem.live');
  assert.equal(ewOrigin(), 'https://author.aem.live', 'no browser: author.aem.live');
});

test('Record and page links use the EW host they are given', () => {
  const ew = 'https://author.aem.live';
  assert.equal(
    studioRecordUrl('acme', 'demo-site', '/content/items/x', 'main--aem-apps--adobe-rnd.aem.live', { ew }),
    'https://author.aem.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio#/acme/demo-site/content/items/x',
  );
  assert.ok(studioPageUrl('https://a.example/', '/x', 'localhost', ew).startsWith('https://author.aem.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio?ref=local&'));
});

test('Edit model opens the model in Experience Workspace\'s schema editor, on the same host', () => {
  assert.equal(
    schemaEditorUrl('acme', 'demo-site', 'hero', 'https://da.live'),
    'https://da.live/app/adobe-rnd/aem-apps/tools/apps/schema-editor/schema-editor#/acme/demo-site/schemas/hero',
  );
  assert.match(schemaEditorUrl('o', 's', 'a b'), /^https:\/\/author\.aem\.live\/.*#\/o\/s\/schemas\/a%20b$/);
  assert.match(schemaEditorUrl('o', 's', '', 'https://da.live'), /schema-editor#\/o\/s$/, 'the site\'s models');
});

test('a page opens in the app at the same path, index as /', () => {
  assert.equal(pageUrl('https://app.example', '/index'), 'https://app.example/');
  assert.equal(pageUrl('https://app.example', '/shop/index'), 'https://app.example/shop/');
  assert.equal(pageUrl('https://app.example', '/about'), 'https://app.example/about');
});

test('a record opens on the page its channel names for this app', () => {
  const rows = [
    { schema: 'offer', url: 'https://other.example/o/{slug}' },
    { schema: 'article', url: 'https://app.example/articles/{slug}?tier={tier}' },
    { schema: '', url: 'https://app.example/all?p={path}' },
  ];
  const at = (schema) => channelUrl(rows, {
    schema, path: '/records/articles/hello', org: 'o', site: 's',
  }, 'https://app.example');
  assert.equal(at('article'), 'https://app.example/articles/hello?tier=preview');
  assert.equal(at('offer'), 'https://app.example/all?p=/records/articles/hello', 'a row with no schema serves any');
  assert.equal(channelUrl(rows.slice(0, 1), {
    schema: 'offer', path: '/a', org: 'o', site: 's',
  }, 'https://app.example'), '', 'no row for this app');
});

test('an index record previews at its folder, and the query keeps the full path', () => {
  assert.equal(servedUrl('https://main--s--o.aem.page/omnichannel/email/index'), 'https://main--s--o.aem.page/omnichannel/email/');
  assert.equal(servedUrl('https://app.example/x/index?p=/x/index#top'), 'https://app.example/x/?p=/x/index#top');
  assert.equal(servedUrl('https://app.example/all?p=/x/index'), 'https://app.example/all?p=/x/index');
  assert.equal(servedUrl('https://app.example/indexes'), 'https://app.example/indexes');
  const rows = [{ schema: 'channel-email', url: 'https://main--{site}--{org}.aem.page{path}' }];
  assert.equal(
    channelUrl(rows, {
      schema: 'channel-email', path: '/omnichannel/email/index', org: 'o', site: 's',
    }, 'https://main--s--o.aem.page'),
    'https://main--s--o.aem.page/omnichannel/email/',
  );
});
