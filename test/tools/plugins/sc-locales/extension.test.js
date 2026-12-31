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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  aemAdminUrl, codeBlockText, dataSchemaOf, deliveryAction, lastModifiedOf, listUrl,
  localesSheetJson, msmAppUrl, parseRecordJson, publishStates, recordJson, sourceUrl, versionUrl,
} from '../../../../tools/plugins/sc-locales/core/storage.js';
import { createSiteApi } from '../../../../tools/plugins/sc-locales/site/api.js';
import {
  publishLocales, readLocales, rollOut, translatePage, translateRecord,
} from '../../../../tools/plugins/sc-locales/site/locales.js';
import { parseHandshake } from '../../../../tools/plugins/sc-locales/extension/handshake.js';

const at = { org: 'acme', site: 'shop' };

describe('storage URLs', () => {
  it('points at DA, or at the Source Bus on a Helix 6 site', () => {
    assert.equal(sourceUrl(at, '/en/a.html', false), 'https://admin.da.live/source/acme/shop/en/a.html');
    assert.equal(sourceUrl(at, '/en/a.json', true), 'https://api.aem.live/acme/sites/shop/source/en/a.json');
    assert.equal(listUrl(at, '/en', false), 'https://admin.da.live/list/acme/shop/en');
    assert.equal(listUrl(at, '/en', true), 'https://api.aem.live/acme/sites/shop/source/en/');
    assert.equal(aemAdminUrl('status', { ...at, path: '/en/a' }, false), 'https://admin.hlx.page/status/acme/shop/main/en/a');
    assert.equal(aemAdminUrl('status', { ...at, path: '/en/a' }, true), 'https://api.aem.live/acme/sites/shop/status/en/a.json');
    assert.equal(aemAdminUrl('status', { ...at, path: '/en/a' }, true, true), 'https://api.aem.live/acme/sites/shop/status/en/a');
    assert.equal(aemAdminUrl('status', { ...at, path: '/en/a' }, false, true), 'https://admin.hlx.page/status/acme/shop/main/en/a');
    assert.equal(versionUrl(at, '/fr/a', true, 'Before x', true), 'https://api.aem.live/acme/sites/shop/source/fr/a.html/.versions?comment=Before+x');
    assert.equal(versionUrl(at, '/fr/a', false), 'https://admin.da.live/versionsource/acme/shop/fr/a.html');
    assert.equal(versionUrl(at, '/fr/a', true, 'Before x'), 'https://api.aem.live/acme/sites/shop/source/fr/a.json/.versions?comment=Before+x');
    assert.match(msmAppUrl('acme', 'shop'), /msm-next\?ref=msm-next#\/acme\/shop$/);
  });
});

describe('records and models', () => {
  it('reads a listing, record JSON and a model in a code block', () => {
    const listing = [{ name: 'a', ext: 'json', lastModified: 1 }, { name: 'a', ext: 'html', lastModified: 2 }];
    assert.equal(lastModifiedOf(listing, '/en/a'), 2);
    assert.equal(lastModifiedOf(listing, '/en/a', 'json'), 1);
    assert.equal(lastModifiedOf(listing, '/en/b'), undefined);

    assert.equal(recordJson({ metadata: { schemaName: 'x' }, data: { a: '', b: [null, 'y'], c: {} } }), '{"metadata":{"schemaName":"x"},"data":{"b":["y"]}}');
    assert.deepEqual(parseRecordJson('{"data":{}}'), { data: {} });
    assert.throws(() => parseRecordJson('[]'));

    assert.equal(codeBlockText('<pre><code>{"a":"&lt;b&gt; &amp; &#x41;"}</code></pre>'), '{"a":"<b> & A"}');
  });

  describe('delivery states', () => {
    const t = (iso) => ({ lastModified: iso });

    it('shows both previewed and published when both are current', () => {
      assert.deepEqual(publishStates({
        preview: t('2026-01-02'), live: t('2026-01-02'),
      }, Date.parse('2026-01-01')), [
        { label: 'Previewed', tone: 'ok' },
        { label: 'Published', tone: 'ok' },
      ]);
    });

    it('keeps an older publication visible when a newer preview exists', () => {
      assert.deepEqual(publishStates({
        preview: t('2026-01-03'), live: t('2026-01-02'),
      }, 0), [
        { label: 'Previewed', tone: 'ok' },
        { label: 'Published (out of date)', tone: 'warn' },
      ]);
    });

    it('distinguishes outdated deliveries from ones that never existed', () => {
      assert.deepEqual(publishStates({
        preview: t('2026-01-02'), live: t('2026-01-02'),
      }, Date.parse('2026-01-05')).map((s) => s.label), [
        'Previewed (out of date)', 'Published (out of date)',
      ]);
      assert.deepEqual(
        publishStates({ preview: t('2026-01-02') }, 0).map((s) => s.label),
        ['Previewed', 'Not published'],
      );
      assert.deepEqual(publishStates({}, 0).map((s) => s.label), ['Not previewed', 'Not published']);
      assert.deepEqual(
        publishStates({ live: t('2026-01-02') }, 0).map((s) => s.label),
        ['Not previewed', 'Published'],
      );
    });

    it('turns a badge into the action that changes it: do what is not done, else undo it', () => {
      assert.deepEqual(deliveryAction('preview', 'Not previewed'), { action: 'preview', undo: false });
      assert.deepEqual(deliveryAction('preview', 'Previewed (out of date)'), { action: 'preview', undo: false });
      assert.deepEqual(deliveryAction('preview', 'Previewed'), { action: 'unpreview', undo: true });
      assert.deepEqual(deliveryAction('publish', 'Not published'), { action: 'publish', undo: false });
      assert.deepEqual(deliveryAction('publish', 'Published (out of date)'), { action: 'publish', undo: false });
      assert.deepEqual(deliveryAction('publish', 'Published'), { action: 'unpublish', undo: true });
    });
  });

  it('unwraps a document schema to its data, keeping $defs and annotations', () => {
    const schema = {
      title: 'Offer',
      'x-translatable': true,
      properties: {
        metadata: { $ref: 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0' },
        data: { $ref: '#/$defs/offer' },
      },
      $defs: { offer: { type: 'object', properties: { headline: { type: 'string' } } } },
    };
    const data = dataSchemaOf(schema);
    assert.equal(data.type, 'object');
    assert.deepEqual(Object.keys(data.properties), ['headline']);
    assert.equal(data.title, 'Offer');
    assert.equal(data['x-translatable'], true);
    assert.ok(data.$defs.offer);
    const plain = { type: 'object', properties: {} };
    assert.equal(dataSchemaOf(plain), plain);
  });
});

/** A fetch that answers from a table of `METHOD url` → Response init, and records each call. */
function fakeFetch(routes) {
  const calls = [];
  const request = async (url, opts = {}) => {
    const method = opts.method ?? 'GET';
    calls.push({ method, url, opts });
    const hit = routes[`${method} ${url}`];
    if (!hit) return new Response(null, { status: 404 });
    const { status = 200, body = null, headers } = typeof hit === 'function' ? hit(opts) : hit;
    const text = body === null || typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(method === 'HEAD' ? null : text, { status, headers });
  };
  return { request, calls };
}

const LOCATIONS = {
  locations: {
    data: [
      { path: '/en', language: 'en', label: 'English' },
      {
        path: '/fr', language: 'fr', label: 'French', source: '/en', actions: 'translate',
      },
    ],
  },
};

describe('site API', () => {
  it('signs every request with the token, and reads locations from the DA config', async () => {
    const { request, calls } = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { status: 200 },
      'GET https://admin.da.live/config/acme/shop': { body: LOCATIONS },
    });
    const api = createSiteApi(at, 'tok', { request });
    assert.equal((await api.locationRows()).length, 2);
    assert.ok(calls.every((c) => c.opts.headers.Authorization === 'Bearer tok'));
  });

  it('uses the Source Bus when AEM says the site is on Helix 6', async () => {
    const { request } = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { headers: { 'x-api-upgrade-available': 'true' } },
      'GET https://api.aem.live/acme/sites/shop/config/editor/da.json': { body: { locations: LOCATIONS.locations.data } },
      'GET https://api.aem.live/acme/sites/shop/source/en/a.json': { body: { metadata: { schemaName: 'offer' }, data: { h: 'Hi' } } },
    });
    const api = createSiteApi(at, 'tok', { request });
    assert.equal((await api.locationRows()).length, 2);
    assert.deepEqual(await api.loadRecord('/en/a'), { metadata: { schemaName: 'offer' }, data: { h: 'Hi' } });
  });

  it('tells "no copy" from "can\'t tell"', async () => {
    const { request } = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { status: 200 },
      'HEAD https://admin.da.live/source/acme/shop/en/a.html': { status: 200 },
      'HEAD https://admin.da.live/source/acme/shop/en/c.html': { status: 503 },
    });
    const api = createSiteApi(at, 'tok', { request });
    assert.equal(await api.exists('/en/a'), true);
    assert.equal(await api.exists('/en/b'), false);
    await assert.rejects(api.exists('/en/c'));
  });

  it('tells a normal page from structured content, and addresses a page as HTML', async () => {
    const bus = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { headers: { 'x-api-upgrade-available': 'true' } },
      'HEAD https://api.aem.live/acme/sites/shop/source/en/a.json': { status: 200 },
      'HEAD https://api.aem.live/acme/sites/shop/source/en/legal.html': { status: 200 },
      'HEAD https://api.aem.live/acme/sites/shop/source/fr/legal.html': { status: 200 },
      'POST https://api.aem.live/acme/sites/shop/preview/fr/legal': { status: 200 },
      'GET https://api.aem.live/acme/sites/shop/source/en/legal.html': { body: '<body><main><p>Hi</p></main></body>' },
      'POST https://api.aem.live/acme/sites/shop/source/fr/legal.html': { status: 201 },
    });
    const api = createSiteApi(at, 'tok', { request: bus.request });
    assert.equal(await api.documentKind('/en/a'), 'record');
    assert.equal(await api.documentKind('/en/legal'), 'page');
    assert.equal(await api.documentKind('/en/missing'), 'record');
    assert.equal(await api.pages.exists('/fr/legal'), true);
    assert.equal(await api.exists('/fr/legal'), false, 'as a record it would be /fr/legal.json');
    assert.deepEqual(await api.pages.deliver('/fr/legal', 'preview'), { ok: true });
    assert.equal(await api.pages.loadPage('/en/legal'), '<body><main><p>Hi</p></main></body>');
    assert.deepEqual(await api.pages.savePage('/fr/legal', '<body></body>'), { ok: true, status: 201 });
    assert.equal(bus.calls.at(-1).opts.headers['Content-Type'], 'text/html');

    // DA keeps both as HTML: structured content is the one with a model name
    const da = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { status: 200 },
      'GET https://admin.da.live/source/acme/shop/en/offer.html': { body: 'schema' },
      'GET https://admin.da.live/source/acme/shop/en/legal.html': { body: 'plain' },
      'POST https://admin.da.live/source/acme/shop/fr/legal.html': { status: 201 },
    });
    const loadSdk = async () => ({
      convertHtmlToJson: ({ html }) => ({ json: { metadata: html === 'schema' ? { schemaName: 'offer' } : {} } }),
    });
    const daApi = createSiteApi(at, 'tok', { request: da.request, loadSdk });
    assert.equal(await daApi.documentKind('/en/offer'), 'record');
    assert.equal(await daApi.documentKind('/en/legal'), 'page');
    assert.equal(await daApi.documentKind('/en/missing'), 'record');
    assert.deepEqual(await daApi.pages.savePage('/fr/legal', '<body></body>'), { ok: true, status: 201 });
    assert.equal(await da.calls.at(-1).opts.body.get('data').text(), '<body></body>');
  });

  it('copies a document\'s source file as it is, on DA or the Source Bus', async () => {
    const da = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { status: 200 },
      'GET https://admin.da.live/source/acme/shop/en/a.html': { body: '<body><p>Hi</p></body>' },
      'POST https://admin.da.live/source/acme/shop/en-ca/a.html': { status: 201 },
    });
    const api = createSiteApi(at, 'tok', { request: da.request });
    assert.deepEqual(await api.copy('/en/a', '/en-ca/a'), { ok: true, status: 201 });
    const sent = da.calls.at(-1).opts.body.get('data');
    assert.equal(await sent.text(), '<body><p>Hi</p></body>');
    assert.equal(sent.type, 'text/html');
    await assert.rejects(api.copy('/en/missing', '/en-ca/a'));

    const bus = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { headers: { 'x-api-upgrade-available': 'true' } },
      'GET https://api.aem.live/acme/sites/shop/source/en/a.json': { body: '{"metadata":{},"data":{"h":"Hi"}}' },
      'POST https://api.aem.live/acme/sites/shop/source/en-ca/a.json': { status: 201 },
      'GET https://api.aem.live/acme/sites/shop/source/en/legal.html': { body: '<body>x</body>' },
      'POST https://api.aem.live/acme/sites/shop/source/en-ca/legal.html': { status: 201 },
    });
    const helix6 = createSiteApi(at, 'tok', { request: bus.request });
    assert.deepEqual(await helix6.copy('/en/a', '/en-ca/a'), { ok: true, status: 201 });
    assert.equal(bus.calls.at(-1).opts.headers['Content-Type'], 'application/json');
    assert.equal(bus.calls.at(-1).opts.body, '{"metadata":{},"data":{"h":"Hi"}}');
    assert.deepEqual(await helix6.pages.copy('/en/legal', '/en-ca/legal'), { ok: true, status: 201 });
    assert.equal(bus.calls.at(-1).opts.headers['Content-Type'], 'text/html');
  });

  it('saves a DA record as the SDK\'s HTML', async () => {
    const { request, calls } = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { status: 200 },
      'POST https://admin.da.live/source/acme/shop/fr/a.html': { status: 201 },
    });
    const loadSdk = async () => ({ convertJsonToHtml: ({ json }) => ({ html: `<p>${json.data.h}</p>` }) });
    const api = createSiteApi(at, 'tok', { request, loadSdk });
    assert.deepEqual(await api.saveRecord('/fr/a', { data: { h: 'Salut' } }, {}), { ok: true, status: 201 });
    const body = calls.at(-1).opts.body.get('data');
    assert.equal(body.type, 'text/html');
    assert.equal(await body.text(), '<p>Salut</p>');
  });
});

/** An in-memory site API, as site/api.js answers. */
function fakeApi({ copies = {}, translate = (h) => h, versionOk = true } = {}) {
  const saved = {};
  const calls = [];
  return {
    saved,
    calls,
    hasToken: true,
    locationRows: async () => LOCATIONS.locations.data,
    exists: async (p) => p in copies,
    lastEdited: async (p) => copies[p]?.edited ?? 0,
    status: async (p) => copies[p]?.status ?? null,
    loadRecord: async (p) => structuredClone(copies[p].record),
    loadSchema: async () => ({ type: 'object', properties: { headline: { type: 'string' }, code: { type: 'string', pattern: '^[A-Z]+$' } } }),
    normalize: async (schema, document) => ({ document, model: {}, validation: { errors: {} } }),
    saveRecord: async (p, document) => { saved[p] = document; return { ok: true, status: 201 }; },
    createVersion: async (p, label) => { calls.push(['version', p, label]); return versionOk; },
    translateHtml: async (html, from, to) => { calls.push(['translate', from, to]); return translate(html); },
  };
}

const parseHtml = (html) => {
  // a DOM-less stand-in for the batches' <div id="tN">text</div>
  const els = Object.fromEntries([...html.matchAll(/<div id="(t\d+)">([\s\S]*?)<\/div>/g)].map(([, id, text]) => [id, text]));
  return {
    getElementById: (id) => (id in els
      ? { innerHTML: els[id], textContent: els[id], querySelectorAll: () => [] }
      : null),
    createTextNode: (t) => t,
  };
};

describe('locales', () => {
  const record = { metadata: { schemaName: 'offer', title: 'Spring' }, data: { headline: 'Hello', code: 'AB' } };

  it('lists each location with its state and both delivery badges', async () => {
    const api = fakeApi({
      copies: {
        '/en/a': { record, edited: 100, status: { preview: { lastModified: '2030-01-01' }, live: { lastModified: '2030-01-01' } } },
      },
    });
    const rows = await readLocales(api, '/en/a');
    assert.deepEqual(rows.map((r) => [r.path, r.state, r.publish?.map((s) => s.label)]), [
      ['/en/a', 'own', ['Previewed', 'Published']],
      ['/fr/a', 'missing', undefined],
    ]);
    assert.equal(rows[1].from.path, '/en/a');
    assert.equal(await readLocales(api, '/other/a'), null);
  });

  it('does not report unreadable delivery status as unpreviewed or unpublished', async () => {
    const api = fakeApi({ copies: { '/en/a': { record } } });
    const rows = await readLocales(api, '/en/a');
    assert.equal(rows[0].publish, undefined);
  });

  it('translates a normal page text by text, and refuses to overwrite one', async () => {
    const saved = {};
    const pages = {
      exists: async (p) => p === '/fr/taken',
      createVersion: async (p, label) => { saved.version = [p, label]; return !saved.noVersion; },
      loadPage: async () => '<main><p>Hello</p></main>',
      savePage: async (p, html) => { saved[p] = html; return { ok: true, status: 201 }; },
      translateHtml: async (html) => html.replace('Hello', 'Bonjour'),
    };
    // the page's DOM is the browser's: a stand-in finds its one text
    const parse = (html) => ({
      texts: [{ text: 'Hello', rich: true }],
      apply: (t) => html.replace('Hello', t[0].text),
    });
    const from = { path: '/en/a', language: 'en' };
    const out = await translatePage(pages, {
      from, to: { path: '/fr/a', language: 'fr' }, parse, parseHtml,
    });
    assert.deepEqual(out, { ok: true, path: '/fr/a', invalid: [] });
    assert.equal(saved['/fr/a'], '<main><p>Bonjour</p></main>');

    const taken = await translatePage(pages, {
      from, to: { path: '/fr/taken', language: 'fr' }, parse, parseHtml,
    });
    assert.equal(taken.ok, false);
    assert.equal(saved['/fr/taken'], undefined);

    const again = await translatePage(pages, {
      from, to: { path: '/fr/taken', language: 'fr' }, overwrite: true, parse, parseHtml,
    });
    assert.equal(again.ok, true);
    assert.deepEqual(saved.version, ['/fr/taken', 'Before translating from /en/a']);

    saved.noVersion = true;
    delete saved['/fr/taken'];
    const refused = await translatePage(pages, {
      from, to: { path: '/fr/taken', language: 'fr' }, overwrite: true, parse, parseHtml,
    });
    assert.equal(refused.ok, false);
    assert.equal(saved['/fr/taken'], undefined, 'nothing is replaced without a version');
  });

  it('rolls out where there is no copy, or over one after saving a version of it', async () => {
    const log = [];
    let versioned = true;
    const api = {
      exists: async (p) => p === '/en-ca/taken',
      createVersion: async (p, label) => { log.push(['version', p, label]); return versioned; },
      copy: async (from, to) => { log.push(['copy', from, to]); return { ok: true, status: 201 }; },
    };
    const from = { path: '/en/a', language: 'en' };
    assert.deepEqual(
      await rollOut(api, { from, to: { path: '/en-ca/a', language: 'en-CA' } }),
      { ok: true, path: '/en-ca/a', invalid: [] },
    );
    assert.deepEqual(log, [['copy', '/en/a', '/en-ca/a']]);

    log.length = 0;
    const taken = await rollOut(api, { from, to: { path: '/en-ca/taken', language: 'en-CA' } });
    assert.equal(taken.ok, false);
    assert.deepEqual(log, [], 'a copy is not replaced unless asked');

    const again = await rollOut(api, {
      from, to: { path: '/en-ca/taken', language: 'en-CA' }, overwrite: true,
    });
    assert.equal(again.ok, true);
    assert.deepEqual(log, [
      ['version', '/en-ca/taken', 'Before rolling out from /en/a'],
      ['copy', '/en/a', '/en-ca/taken'],
    ]);

    log.length = 0;
    versioned = false;
    const refused = await rollOut(api, {
      from, to: { path: '/en-ca/taken', language: 'en-CA' }, overwrite: true,
    });
    assert.equal(refused.ok, false);
    assert.deepEqual(log.map(([step]) => step), ['version'], 'nothing is replaced without a version');
  });

  it('translates only text fields into a new copy, and refuses to overwrite one', async () => {
    const api = fakeApi({ copies: { '/en/a': { record } }, translate: (h) => h.replace(/>([^<]+)</g, '>fr:$1<') });
    const out = await translateRecord(api, { from: { path: '/en/a', language: 'en' }, to: { path: '/fr/a', language: 'fr' }, parseHtml });
    assert.deepEqual(out, { ok: true, path: '/fr/a', invalid: [] });
    assert.equal(api.saved['/fr/a'].metadata.title, 'fr:Spring');
    assert.equal(api.saved['/fr/a'].data.headline, 'fr:Hello');
    assert.equal(api.saved['/fr/a'].data.code, 'AB');
    assert.deepEqual(api.calls[0], ['translate', 'en', 'fr']);

    const again = await translateRecord(fakeApi({ copies: { '/en/a': { record }, '/fr/a': { record } } }), {
      from: { path: '/en/a', language: 'en' }, to: { path: '/fr/a', language: 'fr' }, parseHtml,
    });
    assert.equal(again.ok, false);
    assert.match(again.error, /already has its own copy/);
  });

  it('saves a version before retranslating, and replaces nothing when it can\'t', async () => {
    const copies = { '/en/a': { record }, '/fr/a': { record } };
    const ok = fakeApi({ copies });
    const out = await translateRecord(ok, {
      from: { path: '/en/a', language: 'en' }, to: { path: '/fr/a', language: 'fr' }, overwrite: true, parseHtml,
    });
    assert.equal(out.ok, true);
    assert.deepEqual(ok.calls[0], ['version', '/fr/a', 'Before translating from /en/a']);

    const refused = fakeApi({ copies, versionOk: false });
    const no = await translateRecord(refused, {
      from: { path: '/en/a', language: 'en' }, to: { path: '/fr/a', language: 'fr' }, overwrite: true, parseHtml,
    });
    assert.equal(no.ok, false);
    assert.deepEqual(refused.saved, {});
  });
});

describe('handshake', () => {
  it('hands the token to the site API only', () => {
    const parent = {};
    const { port1, port2 } = new MessageChannel();
    const editor = parseHandshake({
      source: parent,
      origin: 'https://da.live',
      data: { ready: true, context: { org: 'acme', site: 'shop', path: 'en/a' }, token: 'secret' },
      ports: [port2],
    }, { parent });
    assert.deepEqual(editor.context, { org: 'acme', site: 'shop', path: '/en/a' });
    assert.equal(editor.api.hasToken, true);
    assert.equal(JSON.stringify(editor).includes('secret'), false);
    assert.equal(parseHandshake({
      source: parent, origin: 'https://evil.test', data: { ready: true }, ports: [port2],
    }, { parent }), null);
    port1.close();
    port2.close();
  });
});

describe('publishing the locales list', () => {
  it('keeps the location columns and drops rows without a language', () => {
    const sheet = JSON.parse(localesSheetJson([
      {
        path: '/ch', language: 'zh-Hans', label: ' 简体中文 ', extra: 'x',
      },
      { path: '/broken' },
    ]));
    assert.equal(sheet[':type'], 'sheet');
    assert.deepEqual(sheet.data, [{
      path: '/ch', language: 'zh-Hans', label: '简体中文', source: '', actions: '', missingPages: '',
    }]);
  });

  it('publishes the locations and the previewed or published locales of the root page', async () => {
    const published = [];
    const t = { lastModified: '2030-01-01' };
    const api = {
      ...fakeApi({
        copies: {
          '/en/a': { edited: 100, status: { preview: t, live: t } },
          '/fr/a': { edited: 100, status: { preview: t } },
          '/de/a': { edited: 100, status: {} },
        },
      }),
      locationRows: async () => [...LOCATIONS.locations.data, {
        path: '/de', language: 'de', label: 'German', source: '/en', actions: 'translate',
      }],
      readSheet: async () => [
        {
          page: '/en/b', language: 'fr', label: 'French', copy: '/fr/b', preview: 'Previewed', publish: 'Not published',
        },
        {
          page: '/en/a', language: 'de', label: 'German', copy: '/de/a', preview: 'Previewed', publish: 'Published',
        },
      ],
      publishSheet: async (path, json) => {
        published.push([path, JSON.parse(json).data]);
        return { ok: true };
      },
    };
    // from the French copy: the rows are still keyed by the English page
    assert.deepEqual(
      await publishLocales(api, '/fr/a'),
      {
        ok: true, count: 3, page: '/en/a', shown: 2,
      },
    );
    assert.deepEqual(published.map(([path]) => path), ['/locations', '/locale-status']);
    assert.deepEqual(published[1][1], [
      {
        page: '/en/b', language: 'fr', label: 'French', copy: '/fr/b', preview: 'Previewed', publish: 'Not published',
      },
      {
        page: '/en/a', language: 'en', label: 'English', copy: '/en/a', preview: 'Previewed', publish: 'Published',
      },
      {
        page: '/en/a', language: 'fr', label: 'French', copy: '/fr/a', preview: 'Previewed', publish: 'Not published',
      },
    ]);
    assert.equal((await publishLocales({ ...api, locationRows: async () => [] }, '/en/a')).ok, false);
    assert.equal((await publishLocales(api, '/other/a')).ok, false);
    const unreadable = { ...api, readSheet: async () => { throw new Error('no'); } };
    assert.equal((await publishLocales(unreadable, '/en/a')).ok, false);
    assert.equal(published.length, 2);
  });

  it('previews, publishes, unpublishes and unpreviews a record, on DA or the Source Bus', async () => {
    const da = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { status: 200 },
      'POST https://admin.hlx.page/preview/acme/shop/main/fr/a': { status: 200 },
      'POST https://admin.hlx.page/live/acme/shop/main/fr/a': { status: 200 },
      'DELETE https://admin.hlx.page/live/acme/shop/main/fr/a': { status: 204 },
    });
    const api = createSiteApi(at, 'tok', { request: da.request });
    assert.deepEqual(await api.deliver('/fr/a', 'preview'), { ok: true });
    assert.deepEqual(await api.deliver('/fr/a', 'publish'), { ok: true });
    assert.deepEqual(await api.deliver('/fr/a', 'unpublish'), { ok: true });
    assert.deepEqual(da.calls.slice(1).map((c) => `${c.method} ${c.url}`), [
      'POST https://admin.hlx.page/preview/acme/shop/main/fr/a',
      'POST https://admin.hlx.page/preview/acme/shop/main/fr/a',
      'POST https://admin.hlx.page/live/acme/shop/main/fr/a',
      'DELETE https://admin.hlx.page/live/acme/shop/main/fr/a',
    ]);
    // AEM's refusal comes back, with its status
    const refused = await api.deliver('/fr/a', 'unpreview');
    assert.equal(refused.ok, false);
    assert.match(refused.error, /unpreview \/fr\/a \(404\)/);
    assert.equal((await api.deliver('/fr/a', 'nope')).ok, false);

    const bus = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { headers: { 'x-api-upgrade-available': 'true' } },
      'POST https://api.aem.live/acme/sites/shop/preview/fr/a.json': { status: 200 },
      'DELETE https://api.aem.live/acme/sites/shop/preview/fr/a.json': { status: 200 },
    });
    const helix6 = createSiteApi(at, 'tok', { request: bus.request });
    assert.deepEqual(await helix6.deliver('/fr/a', 'preview'), { ok: true });
    assert.deepEqual(await helix6.deliver('/fr/a', 'unpreview'), { ok: true });
    assert.ok(bus.calls.slice(1).every((c) => c.opts.headers['x-content-source-authorization'] === 'Bearer tok'));
  });

  it('reads a published sheet, and does not take a broken one for an empty sheet', async () => {
    const { request } = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { status: 200 },
      'GET https://admin.da.live/source/acme/shop/a.json': { body: { data: [{ page: '/en/a' }] } },
      'GET https://admin.da.live/source/acme/shop/b.json': { body: 'nope' },
    });
    const api = createSiteApi(at, 'tok', { request });
    assert.deepEqual(await api.readSheet('/a'), [{ page: '/en/a' }]);
    assert.deepEqual(await api.readSheet('/missing'), []);
    await assert.rejects(api.readSheet('/b'));
  });

  it('saves a sheet at its path, then previews and publishes it', async () => {
    const { request, calls } = fakeFetch({
      'GET https://admin.hlx.page/ping/acme/shop': { status: 200 },
      'POST https://admin.da.live/source/acme/shop/en/a.locales.json': { status: 201 },
      'POST https://admin.hlx.page/preview/acme/shop/main/en/a.locales.json': { status: 200 },
      'POST https://admin.hlx.page/live/acme/shop/main/en/a.locales.json': { status: 200 },
    });
    const api = createSiteApi(at, 'tok', { request });
    assert.deepEqual(await api.publishSheet('/en/a.locales', '{}'), { ok: true });
    assert.deepEqual(calls.slice(1).map((c) => `${c.method} ${c.url}`), [
      'POST https://admin.da.live/source/acme/shop/en/a.locales.json',
      'POST https://admin.hlx.page/preview/acme/shop/main/en/a.locales.json',
      'POST https://admin.hlx.page/live/acme/shop/main/en/a.locales.json',
    ]);
  });
});
