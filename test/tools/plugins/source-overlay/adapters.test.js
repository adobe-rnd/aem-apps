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
  loadClassic, loadLib, parseHtml, rect,
} from './helpers.js';

const lib = loadLib();
const ORIGIN = 'https://main--site--org.aem.page';

function adapterOf(file, extra = {}) {
  const registered = [];
  const win = {
    aemSourceOverlay: { register: (adapter) => registered.push(adapter) },
    aemSourceOverlayLib: lib,
    ...extra,
  };
  loadClassic(`page/adapters/${file}`, { window: win });
  return registered[0];
}

function makeCtx(props = {}) {
  const notes = [];
  return {
    origin: ORIGIN,
    config: {},
    log: null,
    edge: null,
    regions: [],
    decisions: [],
    notes,
    note: (text) => notes.push(text),
    select: () => ({ elements: [], problem: 'none' }),
    editUrl: async () => null,
    ...props,
  };
}

// A page element with just what the adapters ask for.
function node(tag, props = {}) {
  const classes = props.classes || [];
  const element = {
    tagName: tag.toUpperCase(),
    id: props.id || '',
    classList: Object.assign([...classes], { contains: (name) => classes.includes(name) }),
    attrs: props.attrs || {},
    dataset: props.dataset || {},
    box: props.box || rect(0, 0, 100, 50),
    contains: (other) => other === element || (props.children || []).includes(other),
    getAttribute: (name) => (props.attrs || {})[name],
    hasAttribute: (name) => name in (props.attrs || {}),
    getBoundingClientRect: () => element.box,
    parentElement: { closest: () => null },
  };
  return element;
}

function propositionsOf(...payload) {
  return lib.parseEdgeResponse({ handle: [{ type: 'personalization:decisions', payload }] });
}

const target = (items, extra = {}) => ({
  id: 'TGT-1',
  scope: '__view__',
  scopeDetails: { decisionProvider: 'TGT', activity: { id: '123' }, experience: { id: '0' } },
  items,
  ...extra,
});

const domItem = (selector, meta = {}, type = 'setHtml') => ({
  id: '0',
  schema: 'https://ns.adobe.com/personalization/dom-action',
  meta,
  data: { type, selector, content: '<b>x</b>' },
});

const ajo = (items, scope = 'web://www.example.com/#infoBar') => ({
  id: 'AJO-1',
  scope,
  scopeDetails: { decisionProvider: 'AJO', activity: { id: 'cmp1#act2' }, experience: { id: 'e1' } },
  items,
});

describe('web-sdk adapter', () => {
  const adapter = adapterOf('web-sdk.js');
  const withEdge = (propositions, props = {}) => makeCtx({
    edge: { propositions, displayed: new Set(props.displayed || []), requests: 1 },
    ...props,
  });

  it('registers after the requests adapter with its kinds', () => {
    assert.equal(adapter.id, 'web-sdk');
    assert.equal(adapter.order, 30);
    assert.deepEqual(Object.keys(adapter.kinds), ['target', 'ajo', 'ajoSlot']);
    assert.equal(adapter.kinds.ajoSlot.dashed, true);
  });

  it('asks for recording when there is no edge data, and says when there is nothing', () => {
    const ctx = makeCtx();
    assert.deepEqual(adapter.collect(ctx), []);
    assert.deepEqual(ctx.notes, ['Turn on recording to see Target and Journey Optimizer decisions']);
    const none = withEdge([]);
    adapter.collect(none);
    assert.match(none.notes[0], /hold no Target or Journey Optimizer decisions/);
    const noRequests = makeCtx({ edge: { propositions: [], displayed: new Set(), requests: 0 } });
    adapter.collect(noRequests);
    assert.equal(noRequests.notes[0], 'No Web SDK requests were recorded');
  });

  describe('Target', () => {
    const hero = { tag: 'hero' };
    const meta = { 'activity.name': 'Hero test', 'experience.name': 'Experience A' };
    const run = (items, props = {}) => {
      const ctx = withEdge(propositionsOf(target(items)), {
        select: (selector) => (selector === '#hero H1:eq(0)' ? { elements: [hero], problem: '' } : { elements: [], problem: 'none' }),
        ...props,
      });
      return { ctx, regions: adapter.collect(ctx) };
    };

    it('notes click metrics instead of boxing them', () => {
      const { ctx, regions } = run([domItem('#hero H1:eq(0)', meta, 'click'), domItem('#hero H1:eq(0)', meta, 'click')]);
      assert.deepEqual(regions, []);
      assert.deepEqual(ctx.notes, ['Target "Hero test" / "Experience A": 2 click metrics, not content, not boxed']);
    });

    it('boxes at most 20 elements of one selector and says so', () => {
      const many = Array.from({ length: 25 }, (_, i) => ({ tag: `card${i}` }));
      const ctx = withEdge(propositionsOf(target([domItem('.card', meta)])), {
        select: () => ({ elements: many, problem: '' }),
      });
      assert.equal(adapter.collect(ctx).length, 20);
      assert.deepEqual(ctx.notes, ['Target "Hero test" / "Experience A": ".card" matches 25 elements, boxed the first 20']);
    });

    it('boxes the selector of an item, named from the response tokens', () => {
      const { ctx, regions } = run([domItem('#hero H1:eq(0)', meta)], { displayed: ['TGT-1'] });
      assert.deepEqual(regions, [{
        kind: 'target',
        element: hero,
        label: 'Target "Hero test" / "Experience A"',
        details: ['Type: setHtml', 'Selector: #hero H1:eq(0)', 'Scope: __view__', 'Displayed: yes'],
        links: [],
      }]);
      assert.deepEqual(ctx.decisions, [{
        provider: 'TGT',
        scope: '__view__',
        activityId: '123',
        experienceId: '0',
        names: ['Hero test', 'Experience A'],
        displayed: true,
        items: 1,
        boxed: 1,
      }]);
    });

    it('names a Target box by the activity id without response tokens, and by the activity alone', () => {
      assert.equal(run([domItem('#hero H1:eq(0)')]).regions[0].label, 'Target activity 123');
      const named = run([domItem('#hero H1:eq(0)', { 'activity.name': 'Only activity' })]);
      assert.equal(named.regions[0].label, 'Target "Only activity"');
      assert.equal(run([domItem('#hero H1:eq(0)')]).regions[0].details.at(-1), 'Displayed: no');
    });

    it('notes selectors that match nothing or are invalid', () => {
      const { ctx, regions } = run([domItem('#gone', meta), domItem('BAD[')], {
        select: (selector) => ({ elements: [], problem: selector === 'BAD[' ? 'invalid' : 'none' }),
      });
      assert.deepEqual(regions, []);
      assert.deepEqual(ctx.notes, [
        'Target "Hero test" / "Experience A": "#gone" matches nothing on this page',
        'Target activity 123: "BAD[" is not a valid selector',
      ]);
    });

    it('does not box custom code on head or items without a selector', () => {
      const { ctx, regions } = run([
        domItem('head', meta, 'customCode'),
        domItem('', meta, 'redirect'),
      ]);
      assert.deepEqual(regions, []);
      assert.equal(ctx.notes.length, 2);
      assert.match(ctx.notes[0], /custom code without a place on the page, not boxed/);
      assert.equal(ctx.decisions[0].boxed, 0);
    });

    it('links to the Target activities of the tenant', () => {
      const { regions } = run([domItem('#hero H1:eq(0)', meta)], { config: { target: { tenant: 'acme' } } });
      assert.deepEqual(regions[0].links, [{
        label: 'Target activities', href: 'https://experience.adobe.com/#/@acme/target/activities',
      }]);
    });

    it('prefers config.target.activityUrl, and no link when it returns null', () => {
      const seen = [];
      const config = { target: { tenant: 'acme', activityUrl: (p) => { seen.push(p.activityId); return 'https://t.example/a/123'; } } };
      const { regions } = run([domItem('#hero H1:eq(0)', meta)], { config });
      assert.deepEqual(regions[0].links, [{ label: 'Target activity', href: 'https://t.example/a/123' }]);
      assert.deepEqual(seen, ['123']);
      const none = run([domItem('#hero H1:eq(0)', meta)], { config: { target: { tenant: 'acme', activityUrl: () => null } } });
      assert.deepEqual(none.regions[0].links, []);
      const broken = run([domItem('#hero H1:eq(0)', meta)], {
        config: { target: { activityUrl: () => { throw new Error('x'); } } },
      });
      assert.deepEqual(broken.regions[0].links, []);
    });
  });

  describe('Journey Optimizer', () => {
    const banner = node('div', { attrs: { 'data-ajo-surface': '#infoBar' } });
    const doc = (elements = [banner], byId = null) => ({
      querySelectorAll: () => elements,
      getElementById: (id) => (id === 'infoBar' ? byId : null),
    });
    const item = { id: 'i1', schema: 'https://ns.adobe.com/personalization/json-content-item', data: { content: { a: 1 } } };
    const run = (proposition, props = {}) => {
      const ctx = withEdge(propositionsOf(proposition), { document: doc(), ...props });
      return { ctx, regions: adapter.collect(ctx) };
    };

    it('boxes the element of a code-based surface by data-ajo-surface', () => {
      const { ctx, regions } = run(ajo([item]));
      assert.deepEqual(regions, [{
        kind: 'ajo',
        element: banner,
        label: 'AJO campaign cmp1',
        details: ['Surface: web://www.example.com/#infoBar', 'Offer items: 1', 'Displayed: no'],
        links: [],
      }]);
      assert.equal(ctx.decisions[0].boxed, 1);
      assert.deepEqual(ctx.decisions[0].names, []);
    });

    it('marks an empty answer as a slot', () => {
      assert.equal(run(ajo([])).regions[0].kind, 'ajoSlot');
    });

    it('falls back to the element id and the full surface, without duplicates', () => {
      const byId = node('div');
      const full = node('div', { attrs: { 'data-ajo-surface': 'web://www.example.com/#infoBar' } });
      const ctx = withEdge(propositionsOf(ajo([item])), { document: doc([full], byId) });
      assert.deepEqual(adapter.collect(ctx).map((r) => r.element), [full, byId]);
      const same = withEdge(propositionsOf(ajo([item])), { document: doc([banner], banner) });
      assert.equal(adapter.collect(same).length, 1);
    });

    it('notes when there is no element', () => {
      const { ctx, regions } = run(ajo([item]), { document: doc([]) });
      assert.deepEqual(regions, []);
      assert.equal(ctx.notes[0], 'AJO campaign cmp1: no element found for web://www.example.com/#infoBar');
    });

    it('asks config.ajo.resolveSurface with surface, document and proposition, and uses only its answer', () => {
      const mine = node('section');
      const calls = [];
      const config = { ajo: { resolveSurface: (...args) => { calls.push(args); return [mine]; } } };
      const { ctx, regions } = run(ajo([item]), { config });
      assert.deepEqual(regions.map((r) => r.element), [mine]);
      assert.equal(calls.length, 1);
      assert.equal(calls[0][0], 'web://www.example.com/#infoBar');
      assert.equal(calls[0][1], ctx.document);
      assert.equal(calls[0][2].campaignId, 'cmp1');
    });

    it('uses the built-in lookup when resolveSurface finds nothing', () => {
      const config = { ajo: { resolveSurface: () => [] } };
      assert.deepEqual(run(ajo([item]), { config }).regions.map((r) => r.element), [banner]);
    });

    it('takes the label and names from config.ajo.describe', () => {
      const config = { ajo: { describe: (p) => `Spring banner (${p.campaignId})` } };
      const { ctx, regions } = run(ajo([item]), { config });
      assert.equal(regions[0].label, 'AJO Spring banner (cmp1)');
      assert.deepEqual(ctx.decisions[0].names, ['Spring banner (cmp1)']);
    });

    it('boxes AJO items that have selectors, like Target', () => {
      const hit = node('div');
      const proposition = ajo([domItem('#promo', {}, 'setHtml')]);
      const ctx = withEdge(propositionsOf(proposition), {
        select: () => ({ elements: [hit], problem: '' }),
      });
      const [region] = adapter.collect(ctx);
      assert.equal(region.kind, 'ajo');
      assert.equal(region.element, hit);
      assert.equal(region.label, 'AJO campaign cmp1');
    });

    describe('links', () => {
      const linksOf = (config) => run(ajo([item]), { config }).regions[0].links;

      it('deep links the campaign with tenant and sandbox', () => {
        assert.deepEqual(linksOf({ ajo: { tenant: 'acme', sandbox: 'prod' } }), [{
          label: 'AJO campaign',
          href: 'https://experience.adobe.com/#/@acme/sname:prod/journey-optimizer/campaigns/summary/cmp1',
        }]);
      });

      it('links the campaigns list with only a tenant', () => {
        assert.deepEqual(linksOf({ ajo: { tenant: 'acme' } }), [{
          label: 'AJO campaigns', href: 'https://experience.adobe.com/#/@acme/journey-optimizer/campaigns',
        }]);
      });

      it('has no link without a tenant', () => {
        assert.deepEqual(linksOf({}), []);
        assert.deepEqual(linksOf({ ajo: { sandbox: 'prod' } }), []);
      });

      it('prefers config.ajo.campaignUrl, a string or null', () => {
        const config = { ajo: { tenant: 'acme', sandbox: 'prod', campaignUrl: (p) => `https://c.example/${p.campaignId}` } };
        assert.deepEqual(linksOf(config), [{ label: 'AJO campaign', href: 'https://c.example/cmp1' }]);
        assert.deepEqual(linksOf({ ajo: { tenant: 'acme', campaignUrl: () => null } }), []);
      });
    });
  });

  it('notes decisions of other providers and still lists them', () => {
    const other = {
      id: 'X', scope: 's', scopeDetails: { decisionProvider: 'OTHER' }, items: [],
    };
    const ctx = withEdge(propositionsOf(other));
    assert.deepEqual(adapter.collect(ctx), []);
    assert.equal(ctx.notes[0], 'Left out a OTHER decision for s');
    assert.equal(ctx.decisions[0].provider, 'OTHER');
  });
});

describe('content adapter', () => {
  const adapter = adapterOf('content.js');
  const CAMPAIGN = '/fragments/campaigns/member-week-dec39';
  const link = `<a href="${CAMPAIGN}">${ORIGIN}${CAMPAIGN}</a>`;
  // Sections of a plain HTML document, with a block as the plain HTML has it, and the same
  // block on the page after decoration.
  const plain = (...sections) => sections.map((html) => `<div>${html}</div>`).join('');
  const plainBlock = (name) => `<div class="${name}"><div><div>${name}</div></div></div>`;
  const section = (html) => `<div class="section">${html}</div>`;
  const pageBlock = (name) => section(
    `<div class="${name}-wrapper"><div class="${name} block"><div><div>${name}</div></div></div></div>`,
  );
  const campaign = { [CAMPAIGN]: plain(plainBlock('cards'), plainBlock('quote')) };

  // `docs` is the plain HTML of each path, `page` the main element the browser made of it.
  async function collect(docs, page) {
    const parsed = Object.fromEntries(Object.entries(docs)
      .map(([path, html]) => [path, parseHtml(html)]));
    const document = parseHtml(`<main>${page}</main>`);
    const ctx = makeCtx({
      log: [],
      docPath: '/en/index',
      document,
      fetchPlain: async (path) => parsed[path] || null,
      editUrl: async (path) => `https://da.live/edit#/org/site${path}`,
    });
    const sections = document.querySelectorAll('main div.section');
    const regions = await adapter.collect(ctx);
    const summary = regions.map((r) => [r.kind, r.label, sections.indexOf(r.element)]);
    return { ctx, regions, summary };
  }

  it('registers the page and fragment kinds', () => {
    assert.equal(adapter.order, 10);
    assert.deepEqual(Object.keys(adapter.kinds), ['page', 'fragment']);
  });

  it('boxes the sections of the page by their blocks, with the document they come from', async () => {
    const { regions, summary } = await collect(
      { '/en/index': plain(plainBlock('hero'), plainBlock('cards')) },
      pageBlock('hero') + pageBlock('cards'),
    );
    assert.deepEqual(summary, [['page', 'Section 1 · hero', 0], ['page', 'Section 2 · cards', 1]]);
    assert.deepEqual(regions[1].details, ['Source: /en/index, section 2', 'Blocks: cards']);
    assert.deepEqual(regions[1].links, [{ label: 'Edit', href: 'https://da.live/edit#/org/site/en/index' }]);
  });

  it('boxes the sections of a fragment block, which replaces its section', async () => {
    const { regions, summary } = await collect(
      { '/en/index': plain(`<div class="fragment"><div><div>${link}</div></div></div>`), ...campaign },
      pageBlock('cards') + pageBlock('quote'),
    );
    assert.deepEqual(summary, [
      ['fragment', `Fragment ${CAMPAIGN} · cards`, 0],
      ['fragment', `Fragment ${CAMPAIGN} · quote`, 1],
    ]);
    assert.deepEqual(regions[0].details, [
      `Source: ${CAMPAIGN}, section 1`, 'Included by /en/index', 'Blocks: cards',
    ]);
  });

  it('boxes the sections of a fragment that a link brings in, not the section around them', async () => {
    const { regions, summary } = await collect(
      { '/en/index': plain(`<p>${link}</p>`), ...campaign },
      section(`<div class="default-content-wrapper">${pageBlock('cards')}${pageBlock('quote')}</div>`),
    );
    assert.deepEqual(summary, [
      ['fragment', `Fragment ${CAMPAIGN} · cards`, 1],
      ['fragment', `Fragment ${CAMPAIGN} · quote`, 2],
    ]);
    assert.deepEqual(regions[0].details, [`Source: ${CAMPAIGN}`, 'Included by /en/index']);
    assert.deepEqual(regions[0].links, [{ label: 'Edit', href: `https://da.live/edit#/org/site${CAMPAIGN}` }]);
  });

  it('keeps the section of a fragment link that has other content', async () => {
    const { summary } = await collect(
      { '/en/index': plain(`<p>Intro</p><p>${link}</p>`), ...campaign },
      section(`<div class="default-content-wrapper"><p>Intro</p>${pageBlock('cards')}${pageBlock('quote')}</div>`),
    );
    assert.deepEqual(summary, [
      ['page', 'Section 1', 0],
      ['fragment', `Fragment ${CAMPAIGN} · cards`, 1],
      ['fragment', `Fragment ${CAMPAIGN} · quote`, 2],
    ]);
  });

  it('keeps the section of a fragment link when the fragment cannot be read', async () => {
    const { ctx, summary } = await collect(
      { '/en/index': plain(`<p>${link}</p>`) },
      section(`<div class="default-content-wrapper"><p>${link}</p></div>`),
    );
    assert.deepEqual(summary, [['page', 'Section 1', 0]]);
    assert.deepEqual(ctx.notes, [`Could not read the content of ${CAMPAIGN}`]);
  });

  it('leaves a link with #_dnb and a link in a block alone', async () => {
    const dnb = await collect(
      { '/en/index': plain(`<p><a href="${CAMPAIGN}#_dnb">Campaign</a></p>`), ...campaign },
      section(`<div class="default-content-wrapper"><p>${link}</p></div>`),
    );
    assert.deepEqual(dnb.summary, [['page', 'Section 1', 0]]);
    assert.deepEqual(dnb.ctx.notes, []);
    const inBlock = await collect(
      { '/en/index': plain(`<div class="columns"><div><div>${link}</div></div></div>`), ...campaign },
      pageBlock('columns'),
    );
    assert.deepEqual(inBlock.summary, [['page', 'Section 1 · columns', 0]]);
    assert.deepEqual(inBlock.ctx.notes, []);
  });
});

describe('requests adapter', () => {
  const adapter = adapterOf('requests.js');
  const stackOf = (path) => `Error\n    at recordedFetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:1:1)\n    at load (${ORIGIN}${path}:1:1)`;
  const entry = (url, path, extra = {}) => ({
    kind: 'fetch', method: 'GET', url, status: 200, stack: stackOf(path), ...extra,
  });
  const block = (name) => node('div', { dataset: { blockName: name } });

  it('registers the request kinds', () => {
    assert.equal(adapter.order, 20);
    assert.deepEqual(Object.keys(adapter.kinds), ['fragment', 'sheet', 'json', 'api']);
  });

  it('boxes the blocks that made requests, one region per kind', async () => {
    const cards = block('cards');
    const other = block('cards');
    const ctx = makeCtx({
      log: [
        entry(`${ORIGIN}/data/offers.json`, '/blocks/cards/cards.js'),
        entry(`${ORIGIN}/data/offers.json`, '/blocks/cards/cards.js'),
        entry('https://api.example.com/prices?id=1', '/blocks/cards/cards.js', { status: 0 }),
        entry('https://api.example.com/rates', '/blocks/cards/cards.js', { method: 'POST' }),
        entry('https://edge.adobedc.net/ee/v2/interact', '/blocks/cards/cards.js'),
      ],
      document: { querySelectorAll: () => [cards, other, block('hero')] },
      editUrl: async (path) => `https://da.live/edit#/org/site${path}`,
    });
    const regions = await adapter.collect(ctx);
    assert.deepEqual(regions.map((r) => [r.kind, r.element, r.label]), [
      ['sheet', cards, 'Spreadsheet /data/offers.json'],
      ['sheet', other, 'Spreadsheet /data/offers.json'],
      ['api', cards, '2 APIs: api.example.com/prices…'],
      ['api', other, '2 APIs: api.example.com/prices…'],
    ]);
    assert.deepEqual(regions[0].details, [`GET ${ORIGIN}/data/offers.json · 200 · 2×`]);
    assert.deepEqual(regions[0].links, [{ label: 'Edit', href: 'https://da.live/edit#/org/site/data/offers.json' }]);
    assert.deepEqual(regions[2].details, [
      'GET https://api.example.com/prices · failed',
      'POST https://api.example.com/rates · 200',
    ]);
    assert.deepEqual(regions[2].links, []);
  });

  it('puts header and footer requests on the header and footer element', async () => {
    const header = node('header');
    const nav = block('header');
    const ctx = makeCtx({
      log: [entry(`${ORIGIN}/nav.plain.html`, '/blocks/header/header.js')],
      document: {
        querySelector: (tag) => (tag === 'header' ? header : null),
        querySelectorAll: () => [nav],
      },
    });
    const regions = await adapter.collect(ctx);
    assert.deepEqual(regions.map((r) => [r.kind, r.element, r.label]), [
      ['fragment', header, 'Fragment /nav'],
    ]);
  });

  it('notes requests without a block by script, and blocks that are not on the page', async () => {
    const ctx = makeCtx({
      log: [
        entry(`${ORIGIN}/placeholders.json`, '/scripts/scripts.js'),
        entry(`${ORIGIN}/placeholders.json`, '/scripts/scripts.js'),
        entry('https://api.example.com/x', '/scripts/delayed.js'),
        entry('https://api.example.com/y', '/blocks/gone/gone.js'),
        {
          kind: 'fetch', method: 'GET', url: 'https://api.example.com/z', status: 200, stack: '',
        },
        entry(`${ORIGIN}/media_1.png`, '/scripts/scripts.js'),
      ],
      document: { querySelectorAll: () => [] },
    });
    assert.deepEqual(await adapter.collect(ctx), []);
    assert.deepEqual(ctx.notes, [
      '/scripts/scripts.js requested /placeholders.json',
      '/scripts/delayed.js requested api.example.com/x',
      'an unknown script requested api.example.com/z',
      'The gone block made requests, but it is not on the page',
    ]);
  });

  it('ignores the overlay\'s own requests', async () => {
    const own = entry(`${ORIGIN}/en.plain.html`, '/tools/plugins/source-overlay/page/engine.js');
    const ctx = makeCtx({ log: [own], document: { querySelectorAll: () => [] } });
    assert.deepEqual(await adapter.collect(ctx), []);
    assert.deepEqual(ctx.notes, []);
  });

  it('without a recording, asks for it and lists what the page requested before the scan', async () => {
    const resources = [
      { name: `${ORIGIN}/data/offers.json`, initiatorType: 'fetch', startTime: 10 },
      { name: `${ORIGIN}/data/offers.json`, initiatorType: 'fetch', startTime: 20 },
      { name: `${ORIGIN}/nav.plain.html`, initiatorType: 'xmlhttprequest', startTime: 30 },
      { name: 'https://api.example.com/x', initiatorType: 'fetch', startTime: 40 },
      { name: `${ORIGIN}/graphql`, initiatorType: 'fetch', startTime: 50 },
      { name: `${ORIGIN}/styles/styles.css`, initiatorType: 'link', startTime: 5 },
      { name: `${ORIGIN}/own.plain.html`, initiatorType: 'fetch', startTime: 900 },
    ];
    const ctx = makeCtx({
      started: 800,
      window: { performance: { getEntriesByType: () => resources } },
    });
    assert.deepEqual(await adapter.collect(ctx), []);
    assert.deepEqual(ctx.notes, [
      'Turn on recording to see which block made each request',
      'The page requested /data/offers.json (Spreadsheet)',
      'The page requested /nav.plain.html (Fragment)',
      'The page requested api.example.com/x (API)',
    ]);
  });
});

describe('optimizely adapter', () => {
  const adapter = adapterOf('optimizely.js');
  const el = { tag: 'cta' };
  const optimizely = (experiments, active, variations) => ({
    get: (what) => (what === 'data'
      ? { experiments }
      : { getActiveExperimentIds: () => active, getVariationMap: () => variations }),
  });
  const experiments = {
    100: {
      name: 'CTA test',
      variations: [{
        id: 'v1',
        name: 'Green',
        actions: [{
          changes: [
            { type: 'attribute', selector: '.cta' },
            { type: 'custom_code', selector: 'head' },
            { type: 'custom_code' },
          ],
        }],
      }, { id: 'v2', name: 'Other', actions: [] }],
    },
  };

  it('does nothing without Optimizely', () => {
    assert.deepEqual(adapter.collect(makeCtx({ window: {} })), []);
    assert.deepEqual(adapter.collect(makeCtx({ window: { optimizely: {} } })), []);
  });

  it('boxes changes with a selector and notes the others', () => {
    const ctx = makeCtx({
      window: { optimizely: optimizely(experiments, ['100'], { 100: { id: 'v1' } }) },
      select: (selector) => ({ elements: selector === '.cta' ? [el] : [], problem: '' }),
    });
    assert.deepEqual(adapter.collect(ctx), [{
      kind: 'optimizely',
      element: el,
      label: 'Optimizely "CTA test" / "Green"',
      details: ['Type: attribute', 'Selector: .cta', 'Experiment: 100'],
    }]);
    assert.equal(ctx.notes.length, 2);
    assert.match(ctx.notes[0], /custom_code without a place on the page, not boxed/);
  });

  it('survives a broken Optimizely', () => {
    const ctx = makeCtx({ window: { optimizely: { get: () => { throw new Error('nope'); } } } });
    assert.deepEqual(adapter.collect(ctx), []);
    assert.deepEqual(ctx.notes, ['Could not read Optimizely: nope']);
  });
});

describe('page-code adapter', () => {
  const adapter = adapterOf('page-code.js');
  const consent = node('div', { id: 'consent', classes: ['banner', 'dark'] });

  function page({ body = [], main = [], sections = [] }) {
    return {
      querySelectorAll: (selector) => ({
        'body > *': body, 'main > *': main, 'main div.section': sections,
      })[selector],
    };
  }

  it('runs last and has one dashed kind', () => {
    assert.equal(adapter.order, 100);
    assert.equal(adapter.kinds.pageCode.dashed, true);
  });

  it('boxes what is not in the source and skips what belongs elsewhere', () => {
    const skipped = ['header', 'main', 'footer', 'script', 'style', 'link', 'meta', 'noscript', 'template']
      .map((tag) => node(tag));
    const sidekick = node('aem-sidekick');
    const overlay = node('div', { attrs: { 'data-aem-source-overlay': '' } });
    const empty = node('div', { box: rect(0, 0, 0, 0) });
    const covered = node('div');
    const holder = node('div');
    const inside = node('div');
    const parent = node('div', { children: [inside] });
    const stray = node('p');
    const section = node('div', { classes: ['section', 'offers-container'] });
    const ctx = makeCtx({
      document: page({
        body: [...skipped, sidekick, overlay, empty, consent, covered, holder, parent],
        main: [stray, section],
        sections: [section],
      }),
      regions: [{ element: covered }, { element: inside }, { element: holder }],
    });
    // holder is covered by itself, parent contains the region element `inside`
    assert.deepEqual(adapter.collect(ctx).map((r) => [r.element, r.label, r.details]), [
      [consent, 'Page code: #consent', ['Element: div#consent.banner.dark']],
      [stray, 'Page code: p', ['Element: p']],
      [section, 'Page code: div.offers-container', ['Element: div.section.offers-container']],
    ]);
  });
});
