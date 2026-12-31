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
/*
 * Which texts of a normal page are translated, and putting them back. A text block (a paragraph,
 * a heading, a cell, a link's parent…) with only inline content goes as one piece of HTML, so its
 * links and emphasis keep their place; where a block holds other blocks or media, each text of
 * its own is translated. Code, `section-metadata` and the metadata that is not a title or
 * description are left as they are, as are numbers, URLs and everything that isn't a text:
 * attributes (alt, href), image files and the page's structure.
 */

/** Elements whose content is never translated. */
const SKIPPED = 'script, style, noscript, code, pre, svg, .section-metadata';

/** Blocks and media: a text block holding any of them is translated text by text. */
const COMPLEX = 'address, article, aside, blockquote, dd, details, div, dl, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, section, table, tbody, td, tfoot, th, thead, tr, ul, picture, img, video, iframe, svg, script, style, noscript, code, pre';

/** The `metadata` block's keys whose value is text for readers. */
const META_KEYS = new Set(['title', 'description', 'og:title', 'og:description', 'twitter:title', 'twitter:description']);

const URLISH = /^(https?:)?\/\/\S+$|^\/\S*$/;

/** Whether a text is words: it has a letter and is not an address. */
const isText = (text) => /\p{L}/u.test(text) && !URLISH.test(text.trim());

function collect(el, out) {
  if (el.matches(SKIPPED)) return;
  if (el.matches('.metadata')) {
    [...el.children].forEach((row) => {
      const [key, value] = row.children;
      if (value && META_KEYS.has(key.textContent.trim().toLowerCase())) collect(value, out);
    });
    return;
  }
  if (!el.querySelector(COMPLEX)) {
    if (isText(el.textContent)) out.push({ el, text: el.innerHTML, rich: true });
    return;
  }
  [...el.childNodes].forEach((child) => {
    if (child.nodeType === 1) collect(child, out);
    else if (child.nodeType === 3 && isText(child.nodeValue)) {
      out.push({ node: child, text: child.nodeValue, rich: false });
    }
  });
}

/**
 * The texts of a page's HTML to translate, and a way to put the translations back.
 * @param {string} html
 * @param {(html: string) => Document} [parse]
 * @returns {{ texts: { text: string, rich: boolean }[],
 *   apply: (translated: { text: string }[]) => string }}
 *   `apply` returns the page's HTML with each text replaced by its translation.
 */
// eslint-disable-next-line import/prefer-default-export
export function parsePage(html, parse = (h) => new DOMParser().parseFromString(h, 'text/html')) {
  const doc = parse(html);
  const found = [];
  collect(doc.body, found);
  return {
    texts: found.map(({ text, rich }) => ({ text, rich })),
    apply(translated) {
      found.forEach((unit, i) => {
        if (unit.el) unit.el.innerHTML = translated[i].text;
        else unit.node.nodeValue = translated[i].text;
      });
      // a page stored as a bare <body> stays one
      return /<head[\s>]/i.test(html)
        ? `<!DOCTYPE html>${doc.documentElement.outerHTML}`
        : doc.body.outerHTML;
    },
  };
}
