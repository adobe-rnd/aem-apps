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
// Built-in adapter, last: what is on the page but not in its source. Whatever the other
// adapters did not cover and page code added, such as banners, consent dialogs and widgets.
(() => {
  const { aemSourceOverlay: overlay, aemSourceOverlayLib: lib } = window;
  const MIN_SIZE = 4;
  const SKIPPED_IN_BODY = ['header', 'main', 'footer', 'script', 'style', 'link', 'meta', 'noscript', 'template'];

  function candidates(document) {
    const body = [...document.querySelectorAll('body > *')]
      .filter((element) => !SKIPPED_IN_BODY.includes(element.tagName.toLowerCase()));
    const main = [...document.querySelectorAll('main > *')]
      .filter((element) => !element.classList.contains('section'));
    const sections = lib.topSections(document);
    return [...body, ...main, ...sections];
  }

  function describe(element) {
    const id = element.id ? `#${element.id}` : '';
    const classes = [...element.classList].slice(0, 3).map((name) => `.${name}`).join('');
    return `${element.tagName.toLowerCase()}${id}${classes}`;
  }

  // A short name for the label: the id, else the tag and first class that says more than "section".
  function shortName(element) {
    if (element.id) return `#${element.id}`;
    const first = [...element.classList].find((name) => name !== 'section') || element.classList[0];
    return `${element.tagName.toLowerCase()}${first ? `.${first}` : ''}`;
  }

  function collect(ctx) {
    const covered = (element) => ctx.regions
      .some((region) => region.element.contains(element) || element.contains(region.element));
    return candidates(ctx.document).filter((element) => {
      if (element.tagName.toLowerCase().startsWith('aem-')) return false;
      if (element.hasAttribute('data-aem-source-overlay')) return false;
      const { width, height } = element.getBoundingClientRect();
      // visually hidden helpers such as skip links are a pixel or two
      return width >= MIN_SIZE && height >= MIN_SIZE && !covered(element);
    }).map((element) => ({
      kind: 'pageCode',
      element,
      label: `Page code: ${shortName(element)}`,
      details: [`Element: ${describe(element)}`],
    }));
  }

  overlay.register({
    id: 'page-code',
    kinds: { pageCode: { label: 'Added by page code', color: '#495057', dashed: true } },
    order: 100,
    collect,
  });
})();
