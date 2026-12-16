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
import { DOMParser } from 'linkedom';
import { addDnt as addDntNx, removeDnt as removeDntNx } from '../../../../tools/localization-core/translate/dnt/dnt.js';

const ORG = 'org';
const SITE = 'site';

const flows = {
  dnt: {
    add: (html) => addDntNx(html, {}, { DOMParser }),
    remove: (html) => removeDntNx({
      org: ORG, site: SITE, html, DOMParser,
    }),
  },
};

const page = (body) => `<body><header></header><main><div>${body}</div></main><footer></footer></body>`;
const parse = (html) => new DOMParser().parseFromString(html, 'text/html');

const URL_TEXT = 'https://delivery-p1.adobeaemcloud.com/adobe/assets/urn:aaid:aem:1/as/hero.jpg';
const linkImage = (url = URL_TEXT, alt = 'Hero alt') => `<p><a href="${url}" title="${alt}" data-edit-as="image">${url}</a></p>`;

Object.entries(flows).forEach(([name, { add, remove }]) => {
  describe(`link-image alt translation (${name})`, () => {
    it('does not freeze the anchor, so its title stays translatable', async () => {
      const out = parse(await add(page(linkImage())));
      const a = out.querySelector('a[data-edit-as="image"]');
      assert.equal(a.hasAttribute('translate'), false);
      assert.equal(a.getAttribute('title'), 'Hero alt');
    });

    it('protects only the URL text with a DNT span inside the anchor', async () => {
      const out = parse(await add(page(linkImage())));
      const span = out.querySelector('a[data-edit-as="image"] > span[translate="no"]');
      assert.equal(span && span.textContent, URL_TEXT);
      assert.equal(out.querySelector('a[data-edit-as="image"]').textContent, URL_TEXT);
    });

    it('protects a URL that contains an ampersand', async () => {
      const url = 'https://cdn.example.com/a/hero.jpg?w=750&h=500';
      const out = parse(await add(page(linkImage(url))));
      const span = out.querySelector('a[data-edit-as="image"] > span[translate="no"]');
      assert.equal(span && span.textContent, url);
    });

    it('restores the original anchor on removeDnt', async () => {
      const out = parse(await remove(await add(page(linkImage()))));
      const a = out.querySelector('a[data-edit-as="image"]');
      assert.equal(a.outerHTML, `<a href="${URL_TEXT}" title="Hero alt" data-edit-as="image">${URL_TEXT}</a>`);
      assert.equal(out.querySelector('[translate]'), null);
      assert.equal(out.querySelector('.dnt-text'), null);
    });

    it('keeps a translated title through removeDnt', async () => {
      const withDnt = await add(page(linkImage()));
      const translated = withDnt.replace('title="Hero alt"', 'title="Texte alternatif"');
      const out = parse(await remove(translated));
      const a = out.querySelector('a[data-edit-as="image"]');
      assert.equal(a.getAttribute('title'), 'Texte alternatif');
      assert.equal(a.textContent, URL_TEXT);
    });

    it('still freezes a regular link whose text is a URL', async () => {
      const html = page('<p><a href="https://example.com/x" title="Example">https://example.com/x</a></p>');
      const out = parse(await add(html));
      assert.equal(out.querySelector('a').getAttribute('translate'), 'no');
    });
  });
});
