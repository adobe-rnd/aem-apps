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
import { DOMParser } from 'linkedom';
import { translateRecord } from '../../../../../tools/apps/sc-studio/adapters/translate.js';
import {
  createEngine, convertHtmlToJson, convertJsonToHtml,
} from '../../../../../tools/deps/da-sc-sdk/dist/index.js';
import { AEM_API, DA_ADMIN, DA_TRANSLATE } from '../../../../../tools/apps/sc-studio/core/routes.js';
import { createFakeFetch, json, status } from './helpers/fake-fetch.js';

const SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string', maxLength: 30 },
    body: { type: 'string', 'x-semantic-type': 'rich-text' },
    note: { type: 'string' },
    layout: { type: 'string', enum: ['card', 'featured'] },
    url: { type: 'string', pattern: '^https://' },
  },
};
const DATA = {
  headline: 'Spring sale', body: '<p>Save <strong>20%</strong></p>', note: 'A < B\nsee you', layout: 'card', url: 'https://x.test',
};
const recordHtml = (data) => {
  const st = createEngine({
    schema: SCHEMA, document: { metadata: { schemaName: 'offer', title: 'Spring' }, data }, onChange() {},
  }).getState();
  return convertJsonToHtml({ json: st.document, model: st.model }).html;
};
const SRC = `${DA_ADMIN}/source/acme/tr`;
const SCHEMA_HTML = `<body><main><div><pre><code>${JSON.stringify(SCHEMA)}</code></pre></div></main></body>`;

/** EW's site: the source record and its model; the target answers HEAD with `target`. */
const site = ({ target = 404, version = 201, data = DATA } = {}) => createFakeFetch([
  [`${SRC}/.da/forms/schemas/offer.html`, new Response(SCHEMA_HTML)],
  [`${SRC}/en/offers/spring.html`, new Response(recordHtml(data))],
  [`${SRC}/fr/offers/spring.html`, (url, opts) => new Response(null, { status: opts.method === 'POST' ? 201 : target })],
  [`${DA_ADMIN}/versionsource/acme/tr/fr/offers/spring.html`, status(version)],
]);

/** A translation service that prefixes every text node, and records what it was sent. */
const service = (sent = []) => async (url, opts) => {
  const data = opts.body.get('data');
  sent.push({
    url, data, fromlang: opts.body.get('fromlang'), tolang: opts.body.get('tolang'),
  });
  return json({ translated: data.replace(/>([^<]+)</g, '>fr:$1<') });
};

const base = (daFetch, request, more = {}) => ({
  doc: { org: 'acme', site: 'tr' },
  from: { path: '/en/offers/spring', language: 'en' },
  to: { path: '/fr/offers/spring', language: 'fr-CA' },
  daFetch,
  token: 't',
  request,
  parseHtml: (html) => new DOMParser().parseFromString(html, 'text/html'),
  ...more,
});

const savedRecord = async (da) => {
  const post = da.calls.find((c) => c.opts.method === 'POST' && c.url === `${SRC}/fr/offers/spring.html`);
  return post && convertHtmlToJson({ html: await post.opts.body.get('data').text() }).json;
};

test('translateRecord: sends only the text values and saves them into a copy of the source', async () => {
  const da = site();
  const sent = [];
  const out = await translateRecord(base(da.fetch, service(sent)));
  assert.deepEqual(out, { ok: true, path: '/fr/offers/spring', invalid: [] });
  assert.equal(sent.length, 1);
  assert.deepEqual({ ...sent[0], data: undefined }, {
    url: `${DA_TRANSLATE}/translate/google/acme/tr`, data: undefined, fromlang: 'en', tolang: 'fr',
  });
  assert.equal(sent[0].data, '<div id="t0">Spring</div><div id="t1">Spring sale</div>'
    + '<div id="t2"><p>Save <strong>20%</strong></p></div><div id="t3">A &lt; B<br>see you</div>');
  const copy = await savedRecord(da);
  assert.equal(copy.metadata.title, 'fr:Spring');
  assert.deepEqual(copy.data, {
    headline: 'fr:Spring sale',
    body: '<p>fr:Save <strong>fr:20%</strong></p>',
    note: 'fr:A < B\nfr:see you',
    layout: 'card',
    url: 'https://x.test',
  });
});

test('translateRecord: texts over the request size go in several requests, in order', async () => {
  const long = (c) => c.repeat(2900);
  const da = site({
    data: {
      ...DATA, headline: 'Short', note: long('n'), body: long('b'),
    },
  });
  const sent = [];
  const out = await translateRecord(base(da.fetch, service(sent)));
  assert.equal(out.ok, true);
  assert.equal(sent.length, 2); // title, headline and body; then note
  assert.ok(sent.every((r) => r.data.length <= 5000));
  assert.equal((await savedRecord(da)).data.note, `fr:${long('n')}`);
});

test('translateRecord: a translation that breaks a model rule is saved and reported', async () => {
  const da = site();
  const wordy = async (url, opts) => json({ translated: opts.body.get('data').replace('Spring sale', 'Soldes de printemps exceptionnelles !') });
  const out = await translateRecord(base(da.fetch, wordy));
  assert.deepEqual(out, { ok: true, path: '/fr/offers/spring', invalid: ['/data/headline'] });
});

test('translateRecord: nothing is saved when the service drops a field or fails', async () => {
  const dropped = site();
  const lossy = async () => json({ translated: '<div id="t0">Printemps</div>' });
  assert.match((await translateRecord(base(dropped.fetch, lossy))).error, /every field/);
  assert.equal(await savedRecord(dropped), undefined);
  const down = site();
  assert.match((await translateRecord(base(down.fetch, async () => status(503)()))).error, /503/);
  assert.equal(await savedRecord(down), undefined);
});

test('translateRecord: a copy is replaced only when asked, after a version of it is saved', async () => {
  const has = site({ target: 200 });
  assert.match((await translateRecord(base(has.fetch, service()))).error, /already has its own copy/);
  assert.equal(await savedRecord(has), undefined);

  const replace = site({ target: 200 });
  const out = await translateRecord(base(replace.fetch, service(), { overwrite: true }));
  assert.equal(out.ok, true);
  const urls = replace.calls.filter((c) => c.opts.method === 'POST').map((c) => c.url);
  assert.deepEqual(urls, [`${DA_ADMIN}/versionsource/acme/tr/fr/offers/spring.html`, `${SRC}/fr/offers/spring.html`]);

  const noVersion = site({ target: 200, version: 500 });
  const refused = await translateRecord(base(noVersion.fetch, service(), { overwrite: true }));
  assert.match(refused.error, /version/);
  assert.equal(await savedRecord(noVersion), undefined);
});

test('translateRecord: on a Helix 6 site, reads and saves the records\' .json on the Source Bus', async () => {
  const bus = `${AEM_API}/acme/sites/h6/source`;
  const record = { metadata: { schemaName: 'offer', title: 'Spring' }, data: DATA };
  const da = createFakeFetch([
    [/admin\.hlx\.page\/ping\/acme\/h6/, status(200, { 'x-api-upgrade-available': 'true' })],
    [`${bus}/.da/forms/schemas/offer.json`, json(SCHEMA)],
    [`${bus}/en/offers/spring.json`, json(record)],
    [`${bus}/fr/offers/spring.json`, (url, opts) => new Response(null, { status: opts.method === 'POST' ? 201 : 404 })],
  ]);
  const out = await translateRecord({ ...base(da.fetch, service()), doc: { org: 'acme', site: 'h6' } });
  assert.deepEqual(out, { ok: true, path: '/fr/offers/spring', invalid: [] });
  const save = da.calls.find((c) => c.opts.method === 'POST');
  assert.equal(save.url, `${bus}/fr/offers/spring.json`);
  const copy = JSON.parse(save.opts.body);
  assert.equal(copy.metadata.title, 'fr:Spring');
  assert.equal(copy.data.headline, 'fr:Spring sale');
  assert.equal(copy.data.layout, 'card');
});

test('translateRecord: spaces the service adds around a text are dropped (Helix 6 saves text as is)', async () => {
  const bus = `${AEM_API}/acme/sites/h6-spaces/source`;
  const da = createFakeFetch([
    [/admin\.hlx\.page\/ping\/acme\/h6-spaces/, status(200, { 'x-api-upgrade-available': 'true' })],
    [`${bus}/.da/forms/schemas/offer.json`, json(SCHEMA)],
    [`${bus}/en/offers/spring.json`, json({ metadata: { schemaName: 'offer', title: 'Spring' }, data: { ...DATA, note: 'see you ' } })],
    [`${bus}/fr/offers/spring.json`, (url, opts) => new Response(null, { status: opts.method === 'POST' ? 201 : 404 })],
  ]);
  const spaced = async (url, opts) => json({ translated: opts.body.get('data').replace(/>([^<]+)</g, '> fr:$1 <') });
  const out = await translateRecord({ ...base(da.fetch, spaced), doc: { org: 'acme', site: 'h6-spaces' } });
  assert.equal(out.ok, true);
  const copy = JSON.parse(da.calls.find((c) => c.opts.method === 'POST').opts.body);
  assert.equal(copy.metadata.title, 'fr:Spring');
  assert.equal(copy.data.headline, 'fr:Spring sale');
  assert.equal(copy.data.note, 'fr:see you ', 'the source\'s own trailing space stays');
});
