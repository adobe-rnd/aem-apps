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
// Built-in adapter: authored page content and fragments. It compares the plain HTML of
// the page (what authors wrote) with the sections on the page (what the browser has) and
// boxes the sections it can match, naming the document each one comes from.
(() => {
  const { aemSourceOverlay: overlay, aemSourceOverlayLib: lib } = window;
  const MAX_DEPTH = 3;
  const DO_NOT_BLOCK = '#_dnb';
  const PAGE_KIND = { label: 'Page', color: '#1f6feb' };
  const FRAGMENT_KIND = { label: 'Fragment', color: '#2da44e' };

  // The fragment block is replaced by the fragment's content, so it is not a block of the page.
  const names = (list) => new Set(list.filter((name) => name !== 'fragment'));
  const sameSet = (a, b) => a.size === b.size && [...a].every((name) => b.has(name));
  const unique = (list) => [...new Set(list)];
  const blocksText = (blocks) => (blocks.length ? ` · ${unique(blocks).join(', ')}` : '');

  function fragmentPath(text, origin) {
    try {
      return text ? new URL(text, origin).pathname : '';
    } catch (e) {
      return '';
    }
  }

  // One section of a plain HTML document: its blocks, its fragments, and whether it is
  // nothing but one fragment. The page includes a fragment for a fragment block and, with
  // aem-boilerplate's auto-blocking, for a link to /fragments/ in default content (unless
  // it ends in #_dnb). A fragment block replaces its section with the fragment's sections.
  // The section of a link stays, with the fragment's sections in place of the link's
  // paragraph: `onlyLink` is true for a section with nothing else.
  function readSection(div, origin) {
    const children = [...div.children];
    const blockDivs = children.filter((child) => child.tagName === 'DIV' && child.classList.length);
    const isFragment = (child) => child.classList[0] === 'fragment';
    const links = children.filter((child) => !blockDivs.includes(child))
      .flatMap((child) => [...child.querySelectorAll('a[href*="/fragments/"]')])
      .filter((link) => !link.getAttribute('href').includes(DO_NOT_BLOCK));
    const fragments = [
      ...blockDivs.filter(isFragment).map((child) => {
        const link = child.querySelector('a[href]');
        return fragmentPath(link ? link.getAttribute('href') : child.textContent.trim(), origin);
      }),
      ...links.map((link) => fragmentPath(link.getAttribute('href'), origin)),
    ];
    const others = children.filter((child) => !child.classList.contains('fragment')
      && !child.classList.contains('section-metadata')
      && !links.some((link) => link.parentElement === child));
    const only = fragments.length === 1 && !!fragments[0] && others.length === 0;
    return {
      blocks: blockDivs.map((child) => child.classList[0])
        .filter((name) => name !== 'section-metadata' && name !== 'fragment'),
      fragments: fragments.filter(Boolean),
      onlyFragment: only && !links.length,
      onlyLink: only && links.length > 0,
    };
  }

  function topLevelSections(doc) {
    return doc && doc.body ? [...doc.body.children].filter((child) => child.tagName === 'DIV') : null;
  }

  // The sections the page should have, in order, with fragments expanded.
  function createReader(ctx) {
    const missing = new Set();
    async function read(path) {
      const sections = topLevelSections(await ctx.fetchPlain(path));
      if (!sections && !missing.has(path)) {
        missing.add(path);
        ctx.note(`Could not read the content of ${path}`);
      }
      return sections;
    }

    async function fragmentInfo(path) {
      const sections = await read(path);
      const parsed = (sections || []).map((div) => readSection(div, ctx.origin));
      return { path, blocks: parsed.flatMap((s) => s.blocks), sections: parsed.length };
    }

    async function expected(path, via, depth) {
      const divs = (await read(path)) || [];
      const sections = await Promise.all(divs.map(async (div, index) => {
        const {
          blocks, fragments, onlyFragment, onlyLink,
        } = readSection(div, ctx.origin);
        if (onlyFragment && depth < MAX_DEPTH) {
          const inner = await expected(fragments[0], path, depth + 1);
          if (inner.length) return inner;
        }
        const infos = await Promise.all(fragments.map(fragmentInfo));
        return [{
          source: path, via, index, blocks, fragments: infos, onlyLink,
        }];
      }));
      return sections.flat();
    }
    return expected;
  }

  // The sections the page has. `own` leaves out blocks of nested sections (fragments
  // that older code appends as sections inside a section).
  function actualSections(document) {
    return lib.topSections(document).map((element) => {
      const blocks = [...element.querySelectorAll('.block')];
      const own = blocks.filter((block) => block.closest('.section') === element);
      const nested = [...element.querySelectorAll('.section')]
        .filter((section) => section.parentElement.closest('.section') === element);
      return {
        element, own: names(own.map(lib.blockName)), all: names(blocks.map(lib.blockName)), nested,
      };
    });
  }

  function same(expected, actual) {
    const fromFragments = expected.fragments.flatMap((fragment) => fragment.blocks);
    return sameSet(names([...expected.blocks, ...fromFragments]), actual.all)
      || sameSet(names(expected.blocks), actual.own);
  }

  // If the lists are as long as each other, a poor match means the blocks changed
  // on the way, and the position is the better guide.
  function align(expected, actual) {
    const pairs = lib.alignSections(expected, actual, same);
    const matched = pairs.filter(([i, j]) => i >= 0 && j >= 0).length;
    if (expected.length === actual.length && matched * 2 < expected.length) {
      return expected.map((e, i) => [i, i]);
    }
    return pairs;
  }

  // Without a recording, the requests adapter cannot tell which block loaded the nav and
  // footer, so look at what the page says about them.
  async function chromeRegions(ctx, editLink) {
    if (ctx.log) return [];
    const parts = await Promise.all(['header', 'footer'].map(async (tag) => {
      const element = ctx.document.querySelector(tag);
      if (!element || !element.querySelector('.block')) return [];
      const meta = ctx.document.querySelector(`meta[name="${tag === 'header' ? 'nav' : 'footer'}"]`);
      const fallback = tag === 'header' ? '/nav' : '/footer';
      const path = meta && meta.content ? new URL(meta.content, ctx.origin).pathname : fallback;
      if (!(await ctx.fetchPlain(path))) return [];
      return [{
        kind: 'fragment',
        element,
        label: `Fragment ${path}`,
        details: [`Source: ${path}`],
        links: await editLink(path),
      }];
    }));
    return parts.flat();
  }

  function describe(e) {
    const details = [`Source: ${e.source}, section ${e.index + 1}`];
    if (e.via) details.push(`Included by ${e.via}`);
    if (e.blocks.length) details.push(`Blocks: ${unique(e.blocks).join(', ')}`);
    e.fragments.forEach((f) => {
      if (f.blocks.length) details.push(`Blocks from ${f.path}: ${unique(f.blocks).join(', ')}`);
    });
    return details;
  }

  // Sections nested in a section belong to its fragments, a run of sections per fragment.
  function nestedRegions(e, a, editLink) {
    let next = 0;
    return Promise.all(e.fragments.map(async (f) => {
      const mine = a.nested.slice(next, next + f.sections);
      next += f.sections;
      const links = await editLink(f.path);
      return mine.map((element) => ({
        kind: 'fragment',
        element,
        label: `Fragment ${f.path}${blocksText([...element.querySelectorAll('.block')].map(lib.blockName))}`,
        details: [`Source: ${f.path}`, `Included by ${e.source}`],
        links,
      }));
    }));
  }

  async function sectionRegions(ctx, e, a, editLink) {
    const nested = (await nestedRegions(e, a, editLink)).flat();
    // The section around a fragment link has nothing of its own: the fragment's sections are it.
    if (e.onlyLink && nested.length) return nested;
    const fromFragment = e.source !== ctx.docPath;
    const title = fromFragment ? `Fragment ${e.source}` : `Section ${e.index + 1}`;
    const region = {
      kind: fromFragment ? 'fragment' : 'page',
      element: a.element,
      label: title + blocksText(e.blocks),
      details: describe(e),
      links: await editLink(e.source),
    };
    return [region, ...nested];
  }

  async function collect(ctx) {
    const actual = actualSections(ctx.document);
    if (!actual.length) {
      ctx.note('Not an EDS page');
      return [];
    }
    const expected = await createReader(ctx)(ctx.docPath, undefined, 0);
    const links = new Map();
    const editLink = (path) => {
      if (!links.has(path)) {
        links.set(path, ctx.editUrl(path).then((href) => (href ? [{ label: 'Edit', href }] : [])));
      }
      return links.get(path);
    };
    const sections = await Promise.all(align(expected, actual).map(async ([i, j]) => {
      if (j < 0) {
        ctx.note(`Section ${expected[i].index + 1} of ${expected[i].source} is not on the page`);
        return [];
      }
      return i < 0 ? [] : sectionRegions(ctx, expected[i], actual[j], editLink);
    }));
    return [...sections.flat(), ...(await chromeRegions(ctx, editLink))];
  }

  overlay.register({
    id: 'content',
    kinds: { page: PAGE_KIND, fragment: FRAGMENT_KIND },
    order: 10,
    collect,
  });
})();
