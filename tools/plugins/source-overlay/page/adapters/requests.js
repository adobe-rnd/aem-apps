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
// Built-in adapter: requests a block made (fragments, spreadsheets, JSON files, APIs).
// With the recorder it knows which block made each request. Without it, it can only
// list what the page requested.
(() => {
  const { aemSourceOverlay: overlay, aemSourceOverlayLib: lib } = window;
  const KINDS = {
    fragment: { label: 'Fragment', color: '#2da44e' },
    sheet: { label: 'Spreadsheet', color: '#0aa2a2' },
    json: { label: 'JSON file', color: '#57606a' },
    api: { label: 'API', color: '#e36209' },
  };
  const PLURALS = {
    fragment: 'Fragments', sheet: 'Spreadsheets', json: 'JSON files', api: 'APIs',
  };
  const MAX_LISTED = 20;
  const MAX_LINKS = 3;

  const unique = (list) => [...new Set(list)];

  function shortUrl(url, origin) {
    const { host, origin: urlOrigin, pathname } = new URL(url);
    return (urlOrigin === origin ? '' : host) + pathname;
  }

  // The palette gets no query strings or fragments: they can carry tokens and ids.
  function withoutQuery(url) {
    const { origin, pathname } = new URL(url);
    return origin + pathname;
  }

  // block -> kind -> request (by method and URL) -> { method, url, status, count }
  function groupByBlock(ctx) {
    const blocks = new Map();
    const loose = new Map();
    ctx.log.forEach((entry) => {
      const kind = lib.kindOfRequest(entry, ctx.origin);
      if (!kind) return;
      const { block, script } = lib.initiator(entry.stack, ctx.origin, ctx.wrappers);
      if (!block) {
        const urls = loose.get(script || 'an unknown script') || [];
        loose.set(script || 'an unknown script', [...urls, shortUrl(entry.url, ctx.origin)]);
        return;
      }
      const kinds = blocks.get(block) || new Map();
      const requests = kinds.get(kind) || new Map();
      const key = `${entry.method} ${entry.url}`;
      const known = requests.get(key);
      requests.set(key, {
        method: entry.method,
        url: entry.url,
        status: entry.status,
        count: known ? known.count + 1 : 1,
      });
      kinds.set(kind, requests);
      blocks.set(block, kinds);
    });
    return { blocks, loose };
  }

  function elementsOf(document, name) {
    const wrapper = ['header', 'footer'].includes(name) ? document.querySelector(name) : null;
    if (wrapper) return [wrapper];
    return [...document.querySelectorAll('.block')]
      .filter((block) => (block.dataset.blockName || block.classList[0]) === name);
  }

  async function editLinks(ctx, kind, requests) {
    if (kind !== 'sheet' && kind !== 'fragment') return [];
    const paths = unique(requests.map((r) => new URL(r.url))
      .filter((url) => url.origin === ctx.origin).map((url) => url.pathname)).slice(0, MAX_LINKS);
    const hrefs = await Promise.all(paths.map((path) => ctx.editUrl(path)));
    return paths.map((path, i) => ({
      label: paths.length > 1 ? `Edit ${path}` : 'Edit', href: hrefs[i],
    })).filter((link) => link.href);
  }

  function describeGroup(ctx, kind, requests) {
    const first = shortUrl(requests[0].url, ctx.origin).replace(/\.plain\.html$/, '');
    return {
      label: requests.length === 1
        ? `${KINDS[kind].label} ${first}`
        : `${requests.length} ${PLURALS[kind]}: ${first}…`,
      details: requests.map((r) => [
        `${r.method} ${withoutQuery(r.url)}`, r.status ? r.status : 'failed', r.count > 1 ? `${r.count}×` : '',
      ].filter(Boolean).join(' · ')),
    };
  }

  async function recorded(ctx) {
    const { blocks, loose } = groupByBlock(ctx);
    loose.forEach((urls, script) => {
      const list = unique(urls);
      const more = list.length > 5 ? ` and ${list.length - 5} more` : '';
      ctx.note(`${script} requested ${list.slice(0, 5).join(', ')}${more}`);
    });
    const perBlock = await Promise.all([...blocks].map(async ([name, kinds]) => {
      const elements = elementsOf(ctx.document, name);
      // The fragment block replaces itself with the fragment; the content adapter boxes that.
      if (!elements.length && name !== 'fragment') {
        ctx.note(`The ${name} block made requests, but it is not on the page`);
      }
      const perKind = await Promise.all([...kinds].map(async ([kind, requests]) => {
        const list = [...requests.values()];
        const links = await editLinks(ctx, kind, list);
        const group = { kind, ...describeGroup(ctx, kind, list), links };
        return elements.map((element) => ({ ...group, element }));
      }));
      return perKind.flat();
    }));
    return perBlock.flat();
  }

  // Requests the page made, from the browser's resource timing. Requests of the overlay
  // itself started after the scan did.
  function unrecorded(ctx) {
    ctx.note('Turn on recording to see which block made each request');
    const entries = ctx.window.performance.getEntriesByType('resource')
      .filter((e) => ['fetch', 'xmlhttprequest'].includes(e.initiatorType) && e.startTime < ctx.started);
    unique(entries.map((e) => e.name)).slice(0, MAX_LISTED).forEach((url) => {
      const kind = lib.kindOfRequest({ kind: 'fetch', url }, ctx.origin);
      if (kind && (kind !== 'api' || new URL(url).origin !== ctx.origin)) {
        ctx.note(`The page requested ${shortUrl(url, ctx.origin)} (${KINDS[kind].label})`);
      }
    });
    return [];
  }

  overlay.register({
    id: 'requests',
    kinds: KINDS,
    order: 20,
    collect: (ctx) => (ctx.log ? recorded(ctx) : unrecorded(ctx)),
  });
})();
