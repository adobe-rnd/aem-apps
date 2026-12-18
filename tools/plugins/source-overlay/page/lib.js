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
// Pure helpers for the Source overlay. Classic script: no import/export, no DOM side effects.
/* eslint-disable no-underscore-dangle -- `_experience` is the XDM field name */
(() => {
  const OWN_PATH = '/tools/plugins/source-overlay/';
  const EDGE_PATH = /\/ee\/(?:[^/]+\/)?v\d+\/(?:interact|collect)/;
  const FRAME_URL = /https?:\/\/[^\s()]+?\.js(?=[?#:)\s]|$)/;
  const STATIC_FILE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|m?js|woff2?|ttf|otf|eot|mp4|webm)$/i;
  const CODE_PATHS = ['/blocks/', '/scripts/', '/styles/', '/tools/', '/icons/'];
  // "at decorate (", "at async Module.decorate (" or "decorate@" in front of a URL
  const DECORATE = /(?:^|[\s.])decorate(?: \(|@)$/;

  function parseUrl(url, base) {
    try {
      return new URL(url, base);
    } catch (e) {
      return null;
    }
  }

  // The script frames of a stack, in call order. Chrome ("at fn (url:1:2)") and
  // Firefox ("fn@url:1:2") both put the function name and the URL before the position.
  function frames(stack) {
    return String(stack || '').split('\n').map((line) => {
      const match = line.match(FRAME_URL);
      const url = match && parseUrl(match[0]);
      return url && { url, decorate: DECORATE.test(line.slice(0, match.index)) };
    }).filter(Boolean);
  }

  const frameUrls = (stack) => frames(stack).map((frame) => frame.url);

  // Script URLs on the page's own origin are kept as paths. In the browser that origin is
  // the default; elsewhere (tests) pass it in.
  // `wrappers` are scripts that wrapped fetch after the recorder: their frames are skipped.
  // The block is the one whose decorate() made the request, even if the request is in a
  // helper that another block exports (the footer calls fetchChrome() from header.js). Without
  // a decorate() frame it is the innermost block. A block that loads content with the
  // fragment block's loadFragment() is named instead of the fragment block.
  function initiator(stack, pageOrigin = (window.location || {}).origin, wrappers = []) {
    const inPage = frames(stack).filter(({ url }) => !wrappers.includes(url.origin + url.pathname));
    const blockOf = ({ url }) => (url.pathname.match(/\/blocks\/([^/]+)\/[^/]+\.js$/) || [])[1];
    const decorating = inPage.filter((frame) => frame.decorate).map(blockOf);
    const blocks = inPage.map(blockOf).filter(Boolean);
    const notFragment = (name) => name && name !== 'fragment';
    const block = decorating.find(notFragment) || blocks.find(notFragment) || blocks[0] || '';
    const scriptFrame = inPage.find(({ url }) => !url.pathname.startsWith(OWN_PATH));
    let script = '';
    if (scriptFrame) {
      const { origin, pathname } = scriptFrame.url;
      script = (origin === pageOrigin ? '' : origin) + pathname;
    }
    return { block, script };
  }

  function isEdgeUrl(url) {
    const u = parseUrl(url, 'http://localhost');
    return !!u && EDGE_PATH.test(u.pathname);
  }

  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  }

  function parseItem(item) {
    const data = item.data || {};
    let { content } = data;
    if (typeof content === 'string') {
      const parsed = parseJson(content);
      if (parsed !== null) content = parsed;
    }
    return {
      id: item.id,
      schema: item.schema,
      type: data.type,
      selector: data.selector,
      format: data.format,
      content,
      meta: item.meta || {},
    };
  }

  function parseProposition(p) {
    const details = p.scopeDetails || {};
    const activityId = (details.activity && details.activity.id) || '';
    return {
      id: p.id,
      scope: p.scope,
      provider: details.decisionProvider,
      activityId,
      experienceId: details.experience && details.experience.id,
      campaignId: activityId.split('#')[0],
      matchedSurfaces: (details.characteristics && details.characteristics.matchedSurfaces)
        || details.matchedSurfaces || [],
      scopeDetails: details,
      items: (p.items || []).map(parseItem),
    };
  }

  function parseEdgeResponse(json) {
    const handles = (json && json.handle) || [];
    return handles
      .filter((h) => h.type === 'personalization:decisions')
      .flatMap((h) => h.payload || [])
      .map(parseProposition);
  }

  function parseEdgeRequest(body) {
    const out = { scopes: [], displayed: [], interacted: [] };
    const json = typeof body === 'string' ? parseJson(body) : body;
    ((json && json.events) || []).forEach((event) => {
      const query = (event.query && event.query.personalization) || {};
      const { surfaces = [], decisionScopes = [] } = query;
      out.scopes.push(...surfaces, ...decisionScopes);
      const experience = (event.xdm && event.xdm._experience) || {};
      const { decisioning } = experience;
      if (!decisioning) return;
      const ids = (decisioning.propositions || []).map((p) => p.id);
      const type = decisioning.propositionEventType || {};
      if (type.display === 1) out.displayed.push(...ids);
      if (type.interact === 1) out.interacted.push(...ids);
    });
    return out;
  }

  function decisionKey(p) {
    return p.activityId ? [p.provider, p.scope, p.activityId, p.experienceId].join('|') : p.id;
  }

  function edgeSummary(entries) {
    const propositions = new Map();
    const displayed = new Set();
    const edge = (entries || []).filter((entry) => isEdgeUrl(entry.url));
    edge.forEach((entry) => {
      if (entry.json) parseEdgeResponse(entry.json).forEach((p) => propositions.set(p.id, p));
      if (entry.body) parseEdgeRequest(entry.body).displayed.forEach((id) => displayed.add(id));
    });
    // Each Edge call can return the same decision under a new proposition id: keep the latest.
    const decisions = new Map();
    propositions.forEach((p) => {
      const seen = decisions.get(decisionKey(p));
      if (seen && displayed.has(seen.id)) displayed.add(p.id);
      decisions.set(decisionKey(p), p);
    });
    return { propositions: [...decisions.values()], displayed, requests: edge.length };
  }

  // Alloy's selectNodesWithEq: cut after every :eq(n), take the nth match of a part,
  // search the next part inside it. The last part has eq null.
  function splitEqSelector(selector) {
    const parts = [];
    const re = /:eq\((\d+)\)/g;
    let start = 0;
    let match = re.exec(selector);
    while (match) {
      parts.push({ selector: selector.slice(start, match.index).trim() || '*', eq: Number(match[1]) });
      start = match.index + match[0].length;
      match = re.exec(selector);
    }
    const rest = selector.slice(start).trim();
    if (rest || !parts.length) parts.push({ selector: rest, eq: null });
    return parts;
  }

  function surfaceFragment(surface) {
    const i = String(surface || '').indexOf('#');
    return i < 0 ? '' : surface.slice(i);
  }

  // The name of a block element: EDS sets data-block-name, else the first class is the name.
  function blockName(element) {
    return element.dataset.blockName || element.classList[0];
  }

  function docPath(pathname) {
    return pathname.endsWith('/') ? `${pathname}index` : pathname.replace(/\.html$/, '');
  }

  function plainUrl(pathname) {
    return `${docPath(pathname)}.plain.html`;
  }

  function fillPattern(pattern, values) {
    return pattern.replace(/\{\{(org|site|pathname|ref)\}\}/g, (all, key) => values[key] || '');
  }

  // Longest common subsequence of two lists, as [i, j] pairs in order. -1 marks a
  // side with no partner: [i, -1] only in expected, [-1, j] only in actual.
  function alignSections(expected, actual, same) {
    const rows = expected.length;
    const cols = actual.length;
    const matches = (i, j) => same(expected[i], actual[j]);
    const lcs = Array.from({ length: rows + 1 }, () => new Array(cols + 1).fill(0));
    for (let i = rows - 1; i >= 0; i -= 1) {
      for (let j = cols - 1; j >= 0; j -= 1) {
        lcs[i][j] = matches(i, j) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
      }
    }
    const pairs = [];
    let i = 0;
    let j = 0;
    while (i < rows || j < cols) {
      if (i < rows && j < cols && matches(i, j) && lcs[i][j] === lcs[i + 1][j + 1] + 1) {
        pairs.push([i, j]);
        i += 1;
        j += 1;
      } else if (j >= cols || (i < rows && lcs[i + 1][j] >= lcs[i][j + 1])) {
        pairs.push([i, -1]);
        i += 1;
      } else {
        pairs.push([-1, j]);
        j += 1;
      }
    }
    return pairs;
  }

  // The first frame after the recorder is the overlay itself: its own fetch, not the page's.
  // The overlay never calls page code, so a request with one of its frames is its own.
  function isOwnRequest(entry) {
    return frameUrls(entry.stack)
      .some((u) => u.pathname.startsWith(OWN_PATH) && !u.pathname.endsWith('/page/recorder.js'));
  }

  function kindOfRequest(entry, pageOrigin) {
    const u = parseUrl(entry.url);
    if (!u || entry.kind === 'beacon' || isEdgeUrl(entry.url)) return '';
    if (u.pathname.startsWith(OWN_PATH) || isOwnRequest(entry)) return '';
    const sameOrigin = u.origin === pageOrigin;
    if (sameOrigin && u.pathname.endsWith('.plain.html')) return 'fragment';
    if (STATIC_FILE.test(u.pathname)) return '';
    if (sameOrigin && u.pathname.endsWith('.json')) {
      return CODE_PATHS.some((p) => u.pathname.startsWith(p)) ? 'json' : 'sheet';
    }
    return 'api';
  }

  // The outermost sections in main. EDS makes each top-level div of the page a div.section,
  // but page code can wrap them, for example in tab panels.
  function topSections(document) {
    return [...document.querySelectorAll('main div.section')]
      .filter((section) => !section.parentElement.closest('main div.section'));
  }

  window.aemSourceOverlayLib = {
    initiator,
    isEdgeUrl,
    parseEdgeResponse,
    parseEdgeRequest,
    edgeSummary,
    splitEqSelector,
    surfaceFragment,
    blockName,
    plainUrl,
    docPath,
    fillPattern,
    alignSections,
    isOwnRequest,
    kindOfRequest,
    topSections,
  };
})();
