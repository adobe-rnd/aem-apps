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
import { publishLocales, readLocales, translateRecord } from '../../../../tools/plugins/sc-locales/site/locales.js';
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
