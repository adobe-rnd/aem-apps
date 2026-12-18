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
import { loadClassic, loadLib } from './helpers.js';

const lib = loadLib();
const ORIGIN = 'https://main--site--org.aem.page';

const targetProposition = {
  id: 'TGT-1',
  scope: '__view__',
  scopeDetails: {
    decisionProvider: 'TGT',
    activity: { id: '123456' },
    experience: { id: '0' },
    strategies: [{ algorithmID: '0', trafficType: '0' }],
    characteristics: { eventToken: 'abc' },
  },
  items: [{
    id: '0',
    schema: 'https://ns.adobe.com/personalization/dom-action',
    meta: {
      'activity.id': '123456',
      'activity.name': 'Hero test',
      'experience.id': '0',
      'experience.name': 'Experience A',
    },
    data: {
      type: 'setHtml',
      format: 'application/vnd.adobe.target.dom-action',
      content: '<b>Hi</b>',
      selector: '#hero > H1:nth-of-type(1)',
    },
  }],
};

const ajoProposition = {
  id: 'AJO-1',
  scope: 'web://www.example.com/#infoBar',
  scopeDetails: {
    decisionProvider: 'AJO',
    characteristics: { eventToken: 'x', matchedSurfaces: ['web://www.example.com/#infoBar'] },
    activity: { id: 'cmp123#act456' },
    experience: { id: 'exp1' },
  },
  items: [{
    id: 'item1',
    schema: 'https://ns.adobe.com/personalization/json-content-item',
    data: {
      id: 'item1',
      format: 'application/json',
      content: { text: 'Free delivery', activity: { metadata: { name: 'Spring banner' } } },
    },
  }],
};

const edgeResponse = {
  requestId: 'r1',
  handle: [
    { type: 'state:store', payload: [] },
    { type: 'personalization:decisions', payload: [targetProposition, ajoProposition] },
  ],
};

const displayBody = JSON.stringify({
  events: [{
    xdm: {
      eventType: 'decisioning.propositionDisplay',
      _experience: {
        decisioning: {
          propositions: [{ id: 'AJO-1', scope: ajoProposition.scope }],
          propositionEventType: { display: 1 },
        },
      },
    },
  }],
});

describe('initiator', () => {
  it('reads Chrome stacks', () => {
    const stack = [
      'Error',
      `    at window.fetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:30:9)`,
      `    at loadOffers (${ORIGIN}/blocks/cards/cards.js:12:20)`,
      `    at async decorate (${ORIGIN}/blocks/cards/cards.js:40:5)`,
      `    at async loadBlock (${ORIGIN}/scripts/aem.js:700:3)`,
    ].join('\n');
    assert.deepEqual(lib.initiator(stack, ORIGIN), { block: 'cards', script: '/blocks/cards/cards.js' });
  });

  it('reads Firefox stacks', () => {
    const stack = [
      `fetch@${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:30:9`,
      `loadOffers@${ORIGIN}/blocks/hero/hero.js:12:20`,
      `decorate@${ORIGIN}/blocks/hero/hero.js?v=2:40:5`,
    ].join('\n');
    assert.deepEqual(lib.initiator(stack, ORIGIN), { block: 'hero', script: '/blocks/hero/hero.js' });
  });

  it('names the block that called loadFragment, not the fragment block', () => {
    const stack = [
      `    at window.fetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:30:9)`,
      `    at loadFragment (${ORIGIN}/blocks/fragment/fragment.js:20:26)`,
      `    at decorate (${ORIGIN}/blocks/header/header.js:40:5)`,
    ].join('\n');
    assert.equal(lib.initiator(stack, ORIGIN).block, 'header');
    const own = `    at decorate (${ORIGIN}/blocks/fragment/fragment.js:50:5)`;
    assert.equal(lib.initiator(own, ORIGIN).block, 'fragment');
  });

  it('names the block whose decorate() made the request, not the block that owns the helper', () => {
    // the footer calls fetchChrome() from header.js
    const fetchChrome = [
      `    at window.fetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:120:20)`,
      `    at tryPath (${ORIGIN}/scripts/shared.js:78:24)`,
      `    at fetchFragment (${ORIGIN}/scripts/shared.js:82:10)`,
      `    at fetchChrome (${ORIGIN}/blocks/header/header.js:104:23)`,
    ];
    const aem = `    at ${ORIGIN}/scripts/aem.js:561:32`;
    const footer = [...fetchChrome, `    at Module.decorate (${ORIGIN}/blocks/footer/footer.js:125:26)`, aem];
    assert.deepEqual(lib.initiator(footer.join('\n'), ORIGIN), { block: 'footer', script: '/scripts/shared.js' });
    const header = [...fetchChrome, `    at Module.decorate (${ORIGIN}/blocks/header/header.js:320:26)`, aem];
    assert.equal(lib.initiator(header.join('\n'), ORIGIN).block, 'header');
  });

  it('finds decorate() in async Chrome frames and in Firefox stacks', () => {
    const helper = `    at fetchChrome (${ORIGIN}/blocks/header/header.js:104:23)`;
    const asyncDecorate = `    at async Module.decorate (${ORIGIN}/blocks/footer/footer.js:125:26)`;
    assert.equal(lib.initiator([helper, asyncDecorate].join('\n'), ORIGIN).block, 'footer');
    const objectDecorate = `    at Object.decorate (${ORIGIN}/blocks/footer/footer.js:125:26)`;
    assert.equal(lib.initiator([helper, objectDecorate].join('\n'), ORIGIN).block, 'footer');
    const firefox = [
      `fetchChrome@${ORIGIN}/blocks/header/header.js:104:23`,
      `decorate@${ORIGIN}/blocks/footer/footer.js:125:26`,
    ].join('\n');
    assert.equal(lib.initiator(firefox, ORIGIN).block, 'footer');
  });

  it('names the form, the footer for its newsletter fragment, and the fragment block for the rest', () => {
    const form = [
      `    at window.fetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:120:20)`,
      `    at Module.decorate (${ORIGIN}/blocks/form/form.js:800:24)`,
      `    at ${ORIGIN}/scripts/aem.js:561:32`,
    ];
    assert.equal(lib.initiator(form.join('\n'), ORIGIN).block, 'form');
    const newsletter = [
      `    at tryPath (${ORIGIN}/scripts/shared.js:78:24)`,
      `    at loadFragment (${ORIGIN}/blocks/fragment/fragment.js:26:25)`,
      `    at ${ORIGIN}/blocks/footer/footer.js:168:7`,
      '    at NodeList.forEach (<anonymous>)',
      `    at Module.decorate (${ORIGIN}/blocks/footer/footer.js:162:44)`,
    ];
    assert.equal(lib.initiator(newsletter.join('\n'), ORIGIN).block, 'footer');
    // without the decorate() frame, the innermost block that is not the fragment block
    assert.equal(lib.initiator(newsletter.slice(0, 4).join('\n'), ORIGIN).block, 'footer');
    const campaign = [
      `    at loadFragment (${ORIGIN}/blocks/fragment/fragment.js:26:25)`,
      `    at ${ORIGIN}/scripts/scripts.js:151:26`,
      '    at Array.map (<anonymous>)',
      `    at loadFragments (${ORIGIN}/scripts/scripts.js:148:31)`,
      `    at async loadSection (${ORIGIN}/scripts/aem.js:661:23)`,
    ];
    assert.deepEqual(lib.initiator(campaign.join('\n'), ORIGIN), {
      block: 'fragment', script: '/blocks/fragment/fragment.js',
    });
  });

  it('looks past scripts that wrapped fetch after the recorder', () => {
    const rum = 'https://js-cdn.dynatrace.com/jstag/abc/complete.js';
    const stack = [
      `    at window.fetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:30:9)`,
      `    at x.fetch (${rum}:3:100)`,
      `    at load (${ORIGIN}/scripts/scripts.js:5:1)`,
    ].join('\n');
    assert.equal(lib.initiator(stack, ORIGIN).script, rum);
    assert.equal(lib.initiator(stack, ORIGIN, [rum]).script, '/scripts/scripts.js');
  });

  it('finds the block on any host', () => {
    const stack = '    at f (https://other.example/blocks/map/map.js:1:1)';
    assert.deepEqual(lib.initiator(stack, ORIGIN), { block: 'map', script: 'https://other.example/blocks/map/map.js' });
  });

  it('gives the script when no block is involved and keeps the origin if cross-origin', () => {
    const own = `    at f (${ORIGIN}/scripts/scripts.js:5:1)`;
    assert.deepEqual(lib.initiator(own, ORIGIN), { block: '', script: '/scripts/scripts.js' });
    const launch = '    at f (https://assets.adobedtm.com/launch-abc.min.js:5:1)';
    assert.deepEqual(lib.initiator(launch, ORIGIN), { block: '', script: 'https://assets.adobedtm.com/launch-abc.min.js' });
  });

  it('takes the origin of the page when none is given', () => {
    const inPage = loadClassic('page/lib.js', {
      window: { location: { origin: ORIGIN } },
    }).aemSourceOverlayLib;
    const stack = `    at f (${ORIGIN}/scripts/scripts.js:5:1)\n    at g (https://cdn.example/x.js:1:1)`;
    assert.deepEqual(inPage.initiator(stack), { block: '', script: '/scripts/scripts.js' });
    assert.deepEqual(inPage.initiator('    at g (https://cdn.example/x.js:1:1)'), {
      block: '', script: 'https://cdn.example/x.js',
    });
  });

  it('is empty when nothing is known', () => {
    assert.deepEqual(lib.initiator('', ORIGIN), { block: '', script: '' });
    assert.deepEqual(lib.initiator(undefined, ORIGIN), { block: '', script: '' });
    assert.deepEqual(lib.initiator('Error\n    at <anonymous>:1:1', ORIGIN), { block: '', script: '' });
  });

  it('does not take a .json URL for a script', () => {
    assert.deepEqual(lib.initiator(`    at f (${ORIGIN}/data.json:1:1)`, ORIGIN), { block: '', script: '' });
  });
});

describe('isEdgeUrl', () => {
  it('matches interact and collect, with and without a datastream path part', () => {
    assert.equal(lib.isEdgeUrl('https://edge.adobedc.net/ee/v2/interact?dataStreamId=1'), true);
    assert.equal(lib.isEdgeUrl('https://edge.adobedc.net/ee/or2/v1/collect'), true);
    assert.equal(lib.isEdgeUrl('https://www.example.com/ee/v1/interact'), true);
  });

  it('rejects other URLs', () => {
    assert.equal(lib.isEdgeUrl('https://edge.adobedc.net/ee/v2/other'), false);
    assert.equal(lib.isEdgeUrl('https://example.com/api/interact'), false);
    assert.equal(lib.isEdgeUrl('/ee/v1/interact'), true);
    assert.equal(lib.isEdgeUrl(''), false);
  });
});

describe('parseEdgeResponse', () => {
  const [target, ajo] = lib.parseEdgeResponse(edgeResponse);

  it('reads a Target dom-action with response tokens', () => {
    assert.equal(target.id, 'TGT-1');
    assert.equal(target.provider, 'TGT');
    assert.equal(target.scope, '__view__');
    assert.equal(target.activityId, '123456');
    assert.equal(target.experienceId, '0');
    assert.equal(target.campaignId, '123456');
    assert.deepEqual(target.matchedSurfaces, []);
    assert.deepEqual(target.items, [{
      id: '0',
      schema: 'https://ns.adobe.com/personalization/dom-action',
      type: 'setHtml',
      selector: '#hero > H1:nth-of-type(1)',
      format: 'application/vnd.adobe.target.dom-action',
      content: '<b>Hi</b>',
      meta: targetProposition.items[0].meta,
    }]);
  });

  it('reads AJO code-based json-content with a surface scope', () => {
    assert.equal(ajo.provider, 'AJO');
    assert.equal(ajo.scope, 'web://www.example.com/#infoBar');
    assert.equal(ajo.activityId, 'cmp123#act456');
    assert.equal(ajo.campaignId, 'cmp123');
    assert.deepEqual(ajo.matchedSurfaces, ['web://www.example.com/#infoBar']);
    assert.equal(ajo.items[0].selector, undefined);
    assert.equal(ajo.items[0].format, 'application/json');
  });

  it('keeps the offer content so site adapters can read names from it', () => {
    assert.equal(ajo.items[0].content.activity.metadata.name, 'Spring banner');
  });

  it('parses string content that is JSON and leaves other strings alone', () => {
    const [p] = lib.parseEdgeResponse({
      handle: [{
        type: 'personalization:decisions',
        payload: [{
          id: 'p',
          items: [
            { data: { content: '{"activity":{"metadata":{"name":"From string"}}}' } },
            { data: { content: '<b>html</b>' } },
            { data: { content: '' } },
            { data: {} },
          ],
        }],
      }],
    });
    assert.equal(p.items[0].content.activity.metadata.name, 'From string');
    assert.equal(p.items[1].content, '<b>html</b>');
    assert.equal(p.items[2].content, '');
    assert.equal(p.items[3].content, undefined);
  });

  it('keeps the raw scopeDetails', () => {
    assert.deepEqual(target.scopeDetails, targetProposition.scopeDetails);
    assert.deepEqual(ajo.scopeDetails, ajoProposition.scopeDetails);
  });

  it('handles empty and foreign payloads', () => {
    assert.deepEqual(lib.parseEdgeResponse(null), []);
    assert.deepEqual(lib.parseEdgeResponse({}), []);
    assert.deepEqual(lib.parseEdgeResponse({ handle: [{ type: 'state:store', payload: [{}] }] }), []);
    const [bare] = lib.parseEdgeResponse({ handle: [{ type: 'personalization:decisions', payload: [{ id: 'x' }] }] });
    assert.equal(bare.campaignId, '');
    assert.deepEqual(bare.items, []);
  });
});

describe('parseEdgeRequest', () => {
  it('reads display notifications', () => {
    assert.deepEqual(lib.parseEdgeRequest(displayBody), { scopes: [], displayed: ['AJO-1'], interacted: [] });
  });

  it('reads surfaces and decision scopes, and interact events', () => {
    const body = JSON.stringify({
      events: [{
        query: { personalization: { surfaces: ['web://x/#a'], decisionScopes: ['__view__'] } },
      }, {
        xdm: { _experience: { decisioning: { propositions: [{ id: 'T' }], propositionEventType: { interact: 1 } } } },
      }],
    });
    assert.deepEqual(lib.parseEdgeRequest(body), {
      scopes: ['web://x/#a', '__view__'],
      displayed: [],
      interacted: ['T'],
    });
  });

  it('survives bad input', () => {
    const empty = { scopes: [], displayed: [], interacted: [] };
    assert.deepEqual(lib.parseEdgeRequest('not json'), empty);
    assert.deepEqual(lib.parseEdgeRequest(undefined), empty);
    assert.deepEqual(lib.parseEdgeRequest('{}'), empty);
  });
});

describe('edgeSummary', () => {
  const url = 'https://edge.adobedc.net/ee/v2/interact';

  it('collects propositions and displayed ids from edge entries only', () => {
    const summary = lib.edgeSummary([
      { url: 'https://example.com/api', json: edgeResponse },
      { url, json: edgeResponse },
      { url, body: displayBody },
    ]);
    assert.equal(summary.requests, 2);
    assert.deepEqual(summary.propositions.map((p) => p.id), ['TGT-1', 'AJO-1']);
    assert.deepEqual([...summary.displayed], ['AJO-1']);
  });

  it('dedupes by id and the latest response wins', () => {
    const later = {
      handle: [{
        type: 'personalization:decisions',
        payload: [{ ...targetProposition, items: [] }],
      }],
    };
    const summary = lib.edgeSummary([{ url, json: edgeResponse }, { url, json: later }]);
    assert.equal(summary.propositions.length, 2);
    assert.equal(summary.propositions[0].items.length, 0);
  });

  it('shows a decision that two responses return under new ids once, displayed if either was', () => {
    const again = (id) => ({
      handle: [{ type: 'personalization:decisions', payload: [{ ...targetProposition, id }] }],
    });
    const shown = {
      events: [{
        xdm: {
          _experience: {
            decisioning: { propositions: [{ id: 'TGT-a' }], propositionEventType: { display: 1 } },
          },
        },
      }],
    };
    const summary = lib.edgeSummary([
      { url, json: again('TGT-a') },
      { url, body: shown },
      { url, json: again('TGT-b') },
    ]);
    assert.deepEqual(summary.propositions.map((p) => p.id), ['TGT-b']);
    assert.ok(summary.displayed.has('TGT-b'));
  });

  it('copes with no entries', () => {
    const summary = lib.edgeSummary([]);
    assert.deepEqual(summary.propositions, []);
    assert.equal(summary.displayed.size, 0);
    assert.equal(summary.requests, 0);
  });
});

describe('splitEqSelector', () => {
  it('returns one part without :eq', () => {
    assert.deepEqual(lib.splitEqSelector('#a > .b'), [{ selector: '#a > .b', eq: null }]);
  });

  it('cuts after each :eq(n)', () => {
    assert.deepEqual(lib.splitEqSelector('DIV#a > UL:eq(1) > LI:eq(2) > A'), [
      { selector: 'DIV#a > UL', eq: 1 },
      { selector: '> LI', eq: 2 },
      { selector: '> A', eq: null },
    ]);
  });

  it('has no trailing part when the selector ends in :eq', () => {
    assert.deepEqual(lib.splitEqSelector('UL > LI:eq(0)'), [{ selector: 'UL > LI', eq: 0 }]);
  });

  it('uses * for a part with no selector', () => {
    assert.deepEqual(lib.splitEqSelector(':eq(3)'), [{ selector: '*', eq: 3 }]);
  });
});

describe('blockName', () => {
  it('prefers data-block-name and falls back to the first class', () => {
    assert.equal(lib.blockName({ dataset: { blockName: 'cards' }, classList: ['block', 'x'] }), 'cards');
    assert.equal(lib.blockName({ dataset: {}, classList: ['hero', 'block'] }), 'hero');
  });
});

describe('surfaceFragment', () => {
  it('returns the fragment of a surface', () => {
    assert.equal(lib.surfaceFragment('web://www.example.com/path#infoBar'), '#infoBar');
  });

  it('is empty for a page surface', () => {
    assert.equal(lib.surfaceFragment('web://www.example.com/path'), '');
    assert.equal(lib.surfaceFragment(undefined), '');
  });
});

describe('plainUrl and docPath', () => {
  it('maps the root, folders and pages', () => {
    assert.equal(lib.plainUrl('/'), '/index.plain.html');
    assert.equal(lib.plainUrl('/a/'), '/a/index.plain.html');
    assert.equal(lib.plainUrl('/a'), '/a.plain.html');
    assert.equal(lib.plainUrl('/a.html'), '/a.plain.html');
    assert.equal(lib.docPath('/'), '/index');
    assert.equal(lib.docPath('/a/'), '/a/index');
    assert.equal(lib.docPath('/a/b'), '/a/b');
    assert.equal(lib.docPath('/a.html'), '/a');
  });
});

describe('fillPattern', () => {
  it('fills the Sidekick edit URL tokens', () => {
    const values = {
      org: 'acme', site: 'www', pathname: '/en/home', ref: 'main',
    };
    assert.equal(
      lib.fillPattern('https://da.live/edit#/{{org}}/{{site}}{{pathname}}', values),
      'https://da.live/edit#/acme/www/en/home',
    );
    assert.equal(lib.fillPattern('{{ref}}--{{site}}--{{org}}', values), 'main--www--acme');
  });

  it('leaves unknown tokens and empties missing values', () => {
    assert.equal(lib.fillPattern('{{other}}|{{ref}}|', { org: 'a' }), '{{other}}||');
  });
});

describe('alignSections', () => {
  const same = (a, b) => a === b;

  it('pairs equal lists one to one', () => {
    assert.deepEqual(lib.alignSections(['a', 'b'], ['a', 'b'], same), [[0, 0], [1, 1]]);
  });

  it('marks a section the page has extra', () => {
    assert.deepEqual(lib.alignSections(['a', 'c'], ['a', 'b', 'c'], same), [[0, 0], [-1, 1], [1, 2]]);
  });

  it('marks a section missing from the page', () => {
    assert.deepEqual(lib.alignSections(['a', 'b', 'c'], ['a', 'c'], same), [[0, 0], [1, -1], [2, 1]]);
  });

  it('handles empty sides', () => {
    assert.deepEqual(lib.alignSections([], ['a'], same), [[-1, 0]]);
    assert.deepEqual(lib.alignSections(['a'], [], same), [[0, -1]]);
    assert.deepEqual(lib.alignSections([], [], same), []);
  });

  it('aligns a page whose fragment section expanded into several', () => {
    const expected = [{ n: 'hero' }, { n: 'cards' }, { n: 'cta' }, { n: 'footer-note' }];
    const actual = [{ n: 'hero' }, { n: 'cards' }, { n: 'extra' }, { n: 'cta' }, { n: 'footer-note' }];
    const pairs = lib.alignSections(expected, actual, (e, a) => e.n === a.n);
    assert.deepEqual(pairs, [[0, 0], [1, 1], [-1, 2], [2, 3], [3, 4]]);
  });

  it('keeps order when nothing matches', () => {
    assert.deepEqual(lib.alignSections(['a'], ['b'], same), [[0, -1], [-1, 0]]);
  });
});

describe('kindOfRequest', () => {
  const kind = (url, extra = {}) => lib.kindOfRequest({ kind: 'fetch', url, ...extra }, ORIGIN);
  const table = [
    [`${ORIGIN}/nav.plain.html`, 'fragment'],
    [`${ORIGIN}/fragments/offer.plain.html?x=1`, 'fragment'],
    [`${ORIGIN}/data/offers.json`, 'sheet'],
    [`${ORIGIN}/data/offers.json?limit=10`, 'sheet'],
    [`${ORIGIN}/blocks/cards/cards.json`, 'json'],
    [`${ORIGIN}/scripts/config.json`, 'json'],
    [`${ORIGIN}/icons/list.json`, 'json'],
    ['https://other.example/data/offers.json', 'api'],
    ['https://api.example.com/prices?id=1', 'api'],
    [`${ORIGIN}/graphql`, 'api'],
    ['https://other.example/nav.plain.html', 'api'],
    ['https://edge.adobedc.net/ee/v2/interact', ''],
    [`${ORIGIN}/media_abc.png?width=750`, ''],
    [`${ORIGIN}/styles/styles.css`, ''],
    [`${ORIGIN}/scripts/aem.js`, ''],
    [`${ORIGIN}/tools/plugins/source-overlay/page/engine.js`, ''],
    ['not a url', ''],
  ];

  table.forEach(([url, expected]) => {
    it(`${url} -> '${expected}'`, () => {
      assert.equal(kind(url), expected);
    });
  });

  it('ignores beacons', () => {
    assert.equal(kind('https://rum.hlx.page/.rum/1', { kind: 'beacon' }), '');
  });

  it('ignores requests of the overlay behind a fetch wrapper', () => {
    const stack = [
      `    at window.fetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:30:9)`,
      '    at x.fetch (https://js-cdn.dynatrace.com/jstag/abc/complete.js:3:100)',
      '    at fetchPlain (https://source-overlay--aem-apps--adobe-rnd.aem.page/tools/plugins/source-overlay/page/engine.js:80:5)',
    ].join('\n');
    assert.equal(kind(`${ORIGIN}/a.plain.html`, { stack }), '');
  });

  it('ignores requests the overlay made itself', () => {
    const stack = [
      'Error',
      `    at window.fetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:30:9)`,
      `    at fetchPlain (${ORIGIN}/tools/plugins/source-overlay/page/engine.js:80:5)`,
      `    at decorate (${ORIGIN}/blocks/cards/cards.js:1:1)`,
    ].join('\n');
    assert.equal(kind(`${ORIGIN}/a.plain.html`, { stack }), '');
  });

  it('keeps requests the page made', () => {
    const stack = [
      `    at window.fetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:30:9)`,
      `    at decorate (${ORIGIN}/blocks/cards/cards.js:1:1)`,
    ].join('\n');
    assert.equal(kind(`${ORIGIN}/a.plain.html`, { stack }), 'fragment');
  });
});

describe('isOwnRequest', () => {
  const stackOf = (script) => [
    `    at window.fetch (${ORIGIN}/tools/plugins/source-overlay/page/recorder.js:30:9)`,
    `    at load (${ORIGIN}${script}:1:1)`,
  ].join('\n');

  it('is true for a request with a frame of the overlay, and false for the page\'s own', () => {
    assert.equal(lib.isOwnRequest({ stack: stackOf('/tools/plugins/source-overlay/page/engine.js') }), true);
    assert.equal(lib.isOwnRequest({ stack: stackOf('/blocks/cards/cards.js') }), false);
    assert.equal(lib.isOwnRequest({}), false);
  });
});

describe('topSections', () => {
  it('keeps the outermost sections in main, also when page code wrapped them', () => {
    const outer = { id: 'outer' };
    const wrapped = { id: 'wrapped' };
    const nested = { id: 'nested' };
    outer.parentElement = { closest: () => null };
    wrapped.parentElement = { closest: () => null }; // inside a tab panel, not a section
    nested.parentElement = { closest: () => outer };
    const document = {
      querySelectorAll: (selector) => (selector === 'main div.section' ? [outer, wrapped, nested] : []),
    };
    assert.deepEqual(lib.topSections(document), [outer, wrapped]);
  });
});
