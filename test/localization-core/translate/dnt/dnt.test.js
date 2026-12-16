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
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import {
  addDnt, removeDnt, resetIcons, makeIconSpans,
} from '../../../../tools/localization-core/translate/dnt/dnt.js';

describe('parseConfig with dnt sheet', () => {
  it('should parse universal columns from dnt sheet', async () => {
    const config = {
      dnt: {
        data: [
          { 'dnt-sheet': '*', 'dnt-columns': 'key, id' },
        ],
      },
    };

    const json = JSON.stringify({
      ':type': 'sheet',
      total: 1,
      offset: 0,
      limit: 1,
      data: [
        { key: 'my-key', id: '123', title: 'Hello World' },
      ],
    });

    const result = await addDnt(json, config, { fileType: 'json', DOMParser });
    const html = new DOMParser().parseFromString(result, 'text/html');

    // Key and id columns should have translate="no"
    const keyCol = html.querySelector('div[key="key"]');
    const idCol = html.querySelector('div[key="id"]');
    const titleCol = html.querySelector('div[key="title"]');

    assert.equal(keyCol.getAttribute('translate'), 'no');
    assert.equal(idCol.getAttribute('translate'), 'no');
    assert.equal(titleCol.getAttribute('translate'), null);
  });

  it('should parse sheet-specific columns from dnt sheet', async () => {
    const config = {
      dnt: {
        data: [
          { 'dnt-sheet': 'products', 'dnt-columns': 'sku' },
        ],
      },
    };

    const json = JSON.stringify({
      ':type': 'multi-sheet',
      ':names': ['products', 'categories'],
      ':version': 1,
      products: {
        total: 1,
        offset: 0,
        limit: 1,
        data: [{ sku: 'ABC123', name: 'Product' }],
      },
      categories: {
        total: 1,
        offset: 0,
        limit: 1,
        data: [{ sku: 'CAT-1', name: 'Category' }],
      },
    });

    const result = await addDnt(json, config, { fileType: 'json', DOMParser });
    const html = new DOMParser().parseFromString(result, 'text/html');

    // SKU in products should be DNT
    const productsSheet = html.querySelector('div[name="products"]');
    const productsSku = productsSheet.querySelector('div[key="sku"]');
    assert.equal(productsSku.getAttribute('translate'), 'no');

    // SKU in categories should NOT be DNT
    const categoriesSheet = html.querySelector('div[name="categories"]');
    const categoriesSku = categoriesSheet.querySelector('div[key="sku"]');
    assert.equal(categoriesSku.getAttribute('translate'), null);
  });

  it('should parse entire sheet DNT from dnt sheet', async () => {
    const config = {
      dnt: {
        data: [
          { 'dnt-sheet': 'config', 'dnt-columns': '*' },
        ],
      },
    };

    const json = JSON.stringify({
      ':type': 'multi-sheet',
      ':names': ['content', 'config'],
      ':version': 1,
      content: {
        total: 1,
        offset: 0,
        limit: 1,
        data: [{ text: 'Hello' }],
      },
      config: {
        total: 1,
        offset: 0,
        limit: 1,
        data: [{ setting: 'value' }],
      },
    });

    const result = await addDnt(json, config, { fileType: 'json', DOMParser });
    const html = new DOMParser().parseFromString(result, 'text/html');

    // Config sheet should have translate="no"
    const configSheet = html.querySelector('div[name="config"]');
    assert.equal(configSheet.getAttribute('translate'), 'no');

    // Content sheet should NOT have translate="no"
    const contentSheet = html.querySelector('div[name="content"]');
    assert.equal(contentSheet.getAttribute('translate'), null);
  });

  it('should combine dnt sheet rules with dnt-sheet-rules', async () => {
    const config = {
      dnt: {
        data: [
          { 'dnt-sheet': '*', 'dnt-columns': 'key' },
        ],
      },
      'dnt-sheet-rules': {
        data: [
          { pattern: 'beginsWith(http://)', action: 'dnt' },
        ],
      },
    };

    const json = JSON.stringify({
      ':type': 'sheet',
      total: 1,
      offset: 0,
      limit: 1,
      data: [
        { key: 'my-key', link: 'http://example.com', title: 'Hello' },
      ],
    });

    const result = await addDnt(json, config, { fileType: 'json', DOMParser });
    const html = new DOMParser().parseFromString(result, 'text/html');

    // Key column should be DNT (from dnt sheet)
    const keyCol = html.querySelector('div[key="key"]');
    assert.equal(keyCol.getAttribute('translate'), 'no');

    // Link column should be DNT (from dnt-sheet-rules pattern)
    const linkCol = html.querySelector('div[key="link"]');
    assert.equal(linkCol.getAttribute('translate'), 'no');

    // Title should NOT be DNT
    const titleCol = html.querySelector('div[key="title"]');
    assert.equal(titleCol.getAttribute('translate'), null);
  });

  it('matches dnt-sheet-rules patterns regardless of case', async () => {
    const config = {
      'dnt-sheet-rules': {
        data: [
          { pattern: 'equals(Adobe Express)', action: 'dnt' },
          { pattern: 'beginsWith(SKU-)', action: 'dnt' },
        ],
      },
    };

    const json = JSON.stringify({
      ':type': 'sheet',
      data: [
        {
          brand: 'ADOBE EXPRESS', sku: 'Sku-123', title: 'Hello', other: 'adobe express app',
        },
      ],
    });

    const result = await addDnt(json, config, { fileType: 'json', DOMParser });
    const html = new DOMParser().parseFromString(result, 'text/html');
    const isDnt = (key) => html.querySelector(`div[key="${key}"]`).getAttribute('translate') === 'no';

    assert.equal(isDnt('brand'), true);
    assert.equal(isDnt('sku'), true);
    assert.equal(isDnt('title'), false);
    assert.equal(isDnt('other'), false);
  });
});

describe('resetIcons', () => {
  let doc;

  beforeEach(() => {
    // Create a fresh document for each test
    doc = new DOMParser().parseFromString('<html><head></head><body></body></html>', 'text/html');
  });

  it('converts single icon span to text format', () => {
    doc.body.innerHTML = '<div><span class="icon icon-adobe"></span></div>';
    resetIcons(doc);
    assert.equal(doc.body.innerHTML, '<div>:adobe:</div>');
  });

  it('converts multiple icon spans to text format', () => {
    doc.body.innerHTML = '<div><span class="icon icon-adobe"></span> and <span class="icon icon-microsoft"></span></div>';
    resetIcons(doc);
    assert.equal(doc.body.innerHTML, '<div>:adobe: and :microsoft:</div>');
  });

  it('handles icon names with hyphens', () => {
    doc.body.innerHTML = '<div><span class="icon icon-hello-world"></span></div>';
    resetIcons(doc);
    assert.equal(doc.body.innerHTML, '<div>:hello-world:</div>');
  });

  it('preserves surrounding text content', () => {
    doc.body.innerHTML = '<div>Before <span class="icon icon-test"></span> After</div>';
    resetIcons(doc);
    assert.equal(doc.body.innerHTML, '<div>Before :test: After</div>');
  });

  it('handles nested icon spans', () => {
    doc.body.innerHTML = '<div>Level 1 <div>Level 2 <span class="icon icon-nested"></span></div></div>';
    resetIcons(doc);
    assert.equal(doc.body.innerHTML, '<div>Level 1 <div>Level 2 :nested:</div></div>');
  });

  it('does nothing when no icons present', () => {
    const html = '<div>No icons here</div>';
    doc.body.innerHTML = html;
    resetIcons(doc);
    assert.equal(doc.body.innerHTML, html);
  });

  it('handles empty icon spans', () => {
    doc.body.innerHTML = '<div><span class="icon"></span></div>';
    assert.doesNotThrow(() => resetIcons(doc));
  });

  it('preserves other spans and elements', () => {
    doc.body.innerHTML = '<div><span>Keep me</span> <span class="icon icon-test"></span> <p>Keep me too</p></div>';
    resetIcons(doc);
    assert.equal(doc.body.innerHTML, '<div><span>Keep me</span> :test: <p>Keep me too</p></div>');
  });
});

describe('makeIconSpans', () => {
  it('converts single icon text to span format', () => {
    const html = '<div>:adobe:</div>';
    const result = makeIconSpans(html);
    assert.equal(result, '<div><span class="icon icon-adobe"></span></div>');
  });

  it('converts multiple icon texts to span format', () => {
    const html = '<div>:adobe: and :microsoft:</div>';
    const result = makeIconSpans(html);
    assert.equal(result, '<div><span class="icon icon-adobe"></span>and <span class="icon icon-microsoft"></span></div>');
  });

  it('handles icon names with hyphens', () => {
    const html = '<div>:hello-world:</div>';
    const result = makeIconSpans(html);
    assert.equal(result, '<div><span class="icon icon-hello-world"></span></div>');
  });

  it('preserves surrounding text content', () => {
    const html = '<div>Before :test: After</div>';
    const result = makeIconSpans(html);
    assert.equal(result, '<div>Before <span class="icon icon-test"></span>After</div>');
  });

  it('handles multiple icons in nested HTML structure', () => {
    const html = '<div>Level 1 <div>Level 2 :nested:</div> :test:</div>';
    const result = makeIconSpans(html);
    assert.equal(result, '<div>Level 1 <div>Level 2 <span class="icon icon-nested"></span></div> <span class="icon icon-test"></span></div>');
  });

  it('returns original HTML when no icons present', () => {
    const html = '<div>No icons here</div>';
    const result = makeIconSpans(html);
    assert.equal(result, html);
  });

  it('handles icons with numbers in names', () => {
    const html = '<div>:icon123:</div>';
    const result = makeIconSpans(html);
    assert.equal(result, '<div><span class="icon icon-icon123"></span></div>');
  });

  it('ignores malformed icon syntax', () => {
    const html = '<div>:incomplete and complete:test:</div>';
    const result = makeIconSpans(html);
    assert.equal(result, '<div>:incomplete and complete<span class="icon icon-test"></span></div>');
  });

  it('handles icons at start and end of text', () => {
    const html = ':start:middle:end:';
    const result = makeIconSpans(html);
    assert.equal(result, '<span class="icon icon-start"></span>middle<span class="icon icon-end"></span>');
  });

  it('Does not modify icons in alt text', () => {
    const html = '<img src="https://a.com" alt="http://a.com | Hello | :play:">';
    const result = makeIconSpans(html);
    assert.equal(result, '<img src="https://a.com" alt="http://a.com | Hello | :play:">');
  });
});

describe('makeIconSpans whitespace', () => {
  it('keeps whitespace after author spans', () => {
    const html = '<body><main><p><span>First</span> last :test:</p></main></body>';
    assert.equal(
      makeIconSpans(html),
      '<body><main><p><span>First</span> last <span class="icon icon-test"></span></p></main></body>',
    );
  });

  it('removes only whitespace following a generated icon span', () => {
    const html = '<p><span>A</span> :x:  <span>B</span> c</p>';
    assert.equal(
      makeIconSpans(html),
      '<p><span>A</span> <span class="icon icon-x"></span><span>B</span> c</p>',
    );
  });
});

describe('code blocks', () => {
  it('adds dnt info to all html code blocks', async () => {
    const html = `<html><head></head><body>
      <main>
        <div><code>console.log("Hello, world!");</code></div>
        <div><code>const x = 1;</code></div>
      </main>
    </body></html>`;
    const result = await addDnt(html, {}, { DOMParser });
    assert.equal(result, `<html><head></head><body>
      <main>
        <div><code translate="no">console.log("Hello, world!");</code></div>
        <div><code translate="no">const x = 1;</code></div>
      </main>
    </body></html>`);

    const removed = await removeDnt({
      html: result, org: 'adobecom', site: 'adobe', DOMParser,
    });
    assert.equal(removed, html);
  });
});

describe('content rules', () => {
  const configFor = (...content) => ({
    'dnt-content-rules': {
      data: content.map((value) => ({ content: value })),
    },
  });

  it('wraps standalone and inline content', async () => {
    const html = '<html><head></head><body><main><p>Example Product</p><p>Use Example Product today.</p></main></body></html>';
    const result = await addDnt(html, configFor('Example Product'), { DOMParser });

    assert.equal(result, '<html><head></head><body><main><p><span translate="no" class="dnt-text">Example Product</span></p><p>Use <span translate="no" class="dnt-text">Example Product</span> today.</p></main></body></html>');
  });

  it('wraps every occurrence in a text node', async () => {
    const html = '<html><head></head><body><main><p>{Discount} plus {Discount}</p></main></body></html>';
    const result = await addDnt(html, configFor('{Discount}'), { DOMParser });

    assert.equal(result, '<html><head></head><body><main><p><span translate="no" class="dnt-text">{Discount}</span> plus <span translate="no" class="dnt-text">{Discount}</span></p></main></body></html>');
  });

  it('preserves markup-like and quoted rule content as text', async () => {
    const html = '<html><head></head><body><main><p>Keep &lt;status-messages&gt; and "Example\'s Service" unchanged.</p></main></body></html>';
    const result = await addDnt(html, configFor('<status-messages>', '"Example\'s Service"'), { DOMParser });

    assert.equal(result, '<html><head></head><body><main><p>Keep <span translate="no" class="dnt-text">&lt;status-messages&gt;</span> and <span translate="no" class="dnt-text">"Example\'s Service"</span> unchanged.</p></main></body></html>');
  });

  it('does not nest wrappers inside existing non-translatable content', async () => {
    const html = '<html><head></head><body><main><p><span translate="no">Example Product</span></p></main></body></html>';
    const result = await addDnt(html, configFor('Example Product'), { DOMParser });

    assert.equal(result, html);
  });

  it('does not wrap content outside the body', async () => {
    const html = '<html><head><title>Example Product</title></head><body><main><p>Example Product</p></main></body></html>';
    const result = await addDnt(html, configFor('Example Product'), { DOMParser });

    assert.equal(result, '<html><head><title>Example Product</title></head><body><main><p><span translate="no" class="dnt-text">Example Product</span></p></main></body></html>');
  });

  it('ignores empty content rules', async () => {
    const html = '<html><head></head><body><main><p>Example Product</p></main></body></html>';
    const result = await addDnt(html, configFor(''), { DOMParser });

    assert.equal(result, html);
  });

  it('restores wrapped content when DNT information is removed', async () => {
    const html = '<html><head></head><body><main><p>Use Example Product with {Discount}.</p></main></body></html>';
    const result = await addDnt(html, configFor('Example Product', '{Discount}'), { DOMParser });
    const removed = await removeDnt({
      html: result, org: 'example', site: 'website', DOMParser,
    });

    assert.equal(removed, html);
  });
});

describe('addDntInfoToHtml', () => {
  it('adds dnt info to html', async () => {
    const metadataTable = `<html><head></head><body>
  <main>
    <div class="metadata">
        <div>
          <div>language</div>
          <div>English</div>
        </div>
        <div>
          <div>style</div>
          <div>M spacing</div>
        </div>
        <div>
          <div>Title</div>
          <div>Welcome to my page</div>
        </div>
        <div>
          <div>pageperf</div>
          <div>on</div>
        </div>
        <div>
          <div>Description</div>
          <div>This is a test</div>
        </div>
      </div>
    </main>
  </body></html>`;

    const config = {
      'custom-doc-rules': {
        total: 2,
        offset: 0,
        limit: 2,
        data: [
          {
            block: 'metadata, section-metadata',
            rule: 'translate col 2 if col 1 equals "title" or "description"',
            action: '',
          },
        ],
      },
      ':version': 3,
      ':names': ['custom-doc-rules'],
      ':type': 'multi-sheet',
    };

    let expectedHtml = `<html><head></head><body>
  <main>
    <div class="metadata">
        <div translate="no">
          <div>language</div>
          <div>English</div>
        </div>
        <div translate="no">
          <div>style</div>
          <div>M spacing</div>
        </div>
        <div>
          <div translate="no">Title</div>
          <div>Welcome to my page</div>
        </div>
        <div translate="no">
          <div>pageperf</div>
          <div>on</div>
        </div>
        <div>
          <div translate="no">Description</div>
          <div>This is a test</div>
        </div>
      </div>
    </main>`;

    // silly space in return value
    expectedHtml += '\n  </body></html>';
    const result = await addDnt(metadataTable, config, { DOMParser });
    assert.equal(result, expectedHtml);

    const removed = await removeDnt({
      html: result, org: 'adobecom', site: 'adobe', DOMParser,
    });
    assert.equal(removed, metadataTable);
  });

  it('adds dnt info to multiple matching blocks', async () => {
    const metadataTable = `<html><head></head><body>
  <main>
    <div>
      <div class="marquee">
        <div>
          <div>title</div>
          <div>Hello World</div>
        </div>
        <div>
          <div>color</div>
          <div>green</div>
        </div>
      </div>
      <div class="section-metadata">
        <div>
          <div>language</div>
          <div>English</div>
        </div>
        <div>
          <div>style</div>
          <div>M spacing</div>
        </div>
      </div>
    </div>
    <div>
      <div class="myblock">
        <div>
          <div>heading</div>
          <div>beepbloop</div>
        </div>
        <div>
          <div>blockiness</div>
          <div>minecruft</div>
        </div>
      </div>
      <div class="section-metadata">
        <div>
          <div>language</div>
          <div>Tagalog</div>
        </div>
        <div>
          <div>style</div>
          <div>yes</div>
        </div>
      </div>
    </div>
  </main>
  </body></html>`;

    const config = {
      'custom-doc-rules': {
        total: 2,
        offset: 0,
        limit: 2,
        data: [
          {
            block: 'metadata, section-metadata',
            rule: 'do-not-translate',
            action: '',
          },
        ],
      },
      ':version': 3,
      ':names': ['custom-doc-rules'],
      ':type': 'multi-sheet',
    };

    let expectedHtml = `<html><head></head><body>
  <main>
    <div>
      <div class="marquee">
        <div>
          <div>title</div>
          <div>Hello World</div>
        </div>
        <div>
          <div>color</div>
          <div>green</div>
        </div>
      </div>
      <div translate="no" class="section-metadata">
        <div>
          <div>language</div>
          <div>English</div>
        </div>
        <div>
          <div>style</div>
          <div>M spacing</div>
        </div>
      </div>
    </div>
    <div>
      <div class="myblock">
        <div>
          <div>heading</div>
          <div>beepbloop</div>
        </div>
        <div>
          <div>blockiness</div>
          <div>minecruft</div>
        </div>
      </div>
      <div translate="no" class="section-metadata">
        <div>
          <div>language</div>
          <div>Tagalog</div>
        </div>
        <div>
          <div>style</div>
          <div>yes</div>
        </div>
      </div>
    </div>
  </main>`;

    // silly space in return value
    expectedHtml += '\n  </body></html>';
    const result = await addDnt(metadataTable, config, { DOMParser });
    assert.equal(result, expectedHtml);

    const removed = await removeDnt({
      html: result, org: 'adobecom', site: 'adobe', DOMParser,
    });
    assert.equal(removed, metadataTable);
  });
});

describe('dnt sheet document path rules', () => {
  const single = JSON.stringify({
    ':type': 'sheet',
    total: 1,
    offset: 0,
    limit: 1,
    data: [{ sku: 'A-1', title: 'Hello' }],
  });
  const multi = JSON.stringify({
    ':type': 'multi-sheet',
    ':names': ['data', 'other'],
    ':version': 1,
    data: {
      total: 1, offset: 0, limit: 1, data: [{ sku: 'A-1', title: 'Hello' }],
    },
    other: {
      total: 1, offset: 0, limit: 1, data: [{ sku: 'B-1', title: 'World' }],
    },
  });
  const cfg = (...rows) => ({ dnt: { data: rows.map(([sheet, cols]) => ({ 'dnt-sheet': sheet, 'dnt-columns': cols })) } });
  const run = async (json, config, path) => new DOMParser()
    .parseFromString(await addDnt(json, config, { fileType: 'json', path, DOMParser }), 'text/html');
  const isDnt = (html, sheet, key) => html.querySelector(`div[name="${sheet}"] div[key="${key}"]`)
    .getAttribute('translate') === 'no';

  it('applies a path rule only to the matching document', async () => {
    const config = cfg(['/products/prices:data', 'sku']);
    assert.equal(isDnt(await run(multi, config, '/products/prices.json'), 'data', 'sku'), true);
    assert.equal(isDnt(await run(multi, config, '/products/other.json'), 'data', 'sku'), false);
  });

  it('scopes the tab within the matching document', async () => {
    const html = await run(multi, cfg(['/products/prices:data', 'sku']), '/products/prices.json');
    assert.equal(isDnt(html, 'other', 'sku'), false);
  });

  it('matches single-tab sheets by default or data in path rules', async () => {
    const path = '/products/prices.json';
    assert.equal(isDnt(await run(single, cfg(['/products/prices:data', 'sku']), path), 'default', 'sku'), true);
    assert.equal(isDnt(await run(single, cfg(['/products/prices:default', 'sku']), path), 'default', 'sku'), true);
  });

  it('does not apply bare tab-name rules to single-tab sheets', async () => {
    const path = '/products/prices.json';
    assert.equal(isDnt(await run(single, cfg(['data', 'sku']), path), 'default', 'sku'), false);
    const whole = await run(single, cfg(['data', '*']), path);
    assert.equal(whole.querySelector('div[name="default"]').getAttribute('translate'), null);
  });

  it('matches a single-tab sheet by its :sheetname', async () => {
    const named = JSON.stringify({ ...JSON.parse(single), ':sheetname': 'prices' });
    const path = '/products/prices.json';
    assert.equal(isDnt(await run(named, cfg(['/products/prices:prices', 'sku']), path), 'default', 'sku'), true);
    assert.equal(isDnt(await run(named, cfg(['/products/prices:data', 'sku']), path), 'default', 'sku'), false);
    assert.equal(isDnt(await run(named, cfg(['default', 'sku']), path), 'default', 'sku'), true);
  });

  it('applies a path rule to every tab when no tab is given', async () => {
    const html = await run(multi, cfg(['/products/prices', 'sku']), '/products/prices.json');
    assert.equal(isDnt(html, 'data', 'sku'), true);
    assert.equal(isDnt(html, 'other', 'sku'), true);
    assert.equal(isDnt(html, 'data', 'title'), false);
  });

  it('marks all tabs DNT for /path with * columns', async () => {
    const html = await run(multi, cfg(['/products/prices', '*']), '/products/prices.json');
    assert.equal(html.querySelector('div[name="data"]').getAttribute('translate'), 'no');
    assert.equal(html.querySelector('div[name="other"]').getAttribute('translate'), 'no');
  });

  it('marks a single tab DNT for /path:tab with * columns', async () => {
    const html = await run(multi, cfg(['/products/prices:other', '*']), '/products/prices.json');
    assert.equal(html.querySelector('div[name="other"]').getAttribute('translate'), 'no');
    assert.equal(html.querySelector('div[name="data"]').getAttribute('translate'), null);
  });

  it('supports * wildcards in the path', async () => {
    const config = cfg(['/products/*:data', 'sku']);
    assert.equal(isDnt(await run(multi, config, '/products/prices.json'), 'data', 'sku'), true);
    assert.equal(isDnt(await run(multi, config, '/blog/prices.json'), 'data', 'sku'), false);
  });

  it('ignores path rules when no path is supplied', async () => {
    const html = await run(multi, cfg(['/products/prices:data', 'sku']));
    assert.equal(isDnt(html, 'data', 'sku'), false);
  });

  it('keeps tab-name rules applying to every document', async () => {
    const html = await run(multi, cfg(['data', 'sku']), '/any/doc.json');
    assert.equal(isDnt(html, 'data', 'sku'), true);
  });

  it('applies a /path rule with a column list to a single-tab sheet', async () => {
    const html = await run(single, cfg(['/products/prices', 'sku']), '/products/prices.json');
    assert.equal(isDnt(html, 'default', 'sku'), true);
    assert.equal(isDnt(html, 'default', 'title'), false);
  });

  it('matches paths written with an extension, .html, or a trailing slash', async () => {
    const paths = ['/products/prices.json', '/products/prices.html', '/products/prices/'];
    const results = await Promise.all(paths.map((path) => run(
      multi,
      cfg(['/products/prices.json:data', 'sku']),
      path,
    )));
    results.forEach((html) => assert.equal(isDnt(html, 'data', 'sku'), true));
  });

  it('combines a path rule with a global rule for the same tab', async () => {
    const config = cfg(['data', 'sku'], ['/products/prices:data', 'title']);
    const html = await run(multi, config, '/products/prices.json');
    assert.equal(isDnt(html, 'data', 'sku'), true);
    assert.equal(isDnt(html, 'data', 'title'), true);
    const other = await run(multi, config, '/products/other.json');
    assert.equal(isDnt(other, 'data', 'sku'), true);
    assert.equal(isDnt(other, 'data', 'title'), false);
  });

  it('combines every path rule that matches a document', async () => {
    const config = cfg(['/products/*:data', 'sku'], ['/products/prices:data', 'title']);
    const html = await run(multi, config, '/products/prices.json');
    assert.equal(isDnt(html, 'data', 'sku'), true);
    assert.equal(isDnt(html, 'data', 'title'), true);
  });

  it('applies a /path:* column rule to every tab of the matching document only', async () => {
    const config = cfg(['/products/prices:*', 'sku']);
    const html = await run(multi, config, '/products/prices.json');
    assert.equal(isDnt(html, 'data', 'sku'), true);
    assert.equal(isDnt(html, 'other', 'sku'), true);
    const other = await run(multi, config, '/products/other.json');
    assert.equal(isDnt(other, 'data', 'sku'), false);
    assert.equal(isDnt(other, 'other', 'sku'), false);
  });

  it('leaves output unchanged for configs without path rules', async () => {
    const config = cfg(['data', 'sku'], ['*', 'id'], ['other', '*']);
    const withPath = await addDnt(multi, config, { fileType: 'json', path: '/products/prices.json', DOMParser });
    const withoutPath = await addDnt(multi, config, { fileType: 'json', DOMParser });
    assert.equal(withPath, withoutPath);
  });

  it('does not apply path rules to HTML documents', async () => {
    const html = '<body><main><div><p>Hello</p></div></main></body>';
    const config = cfg(['/products/prices:data', 'sku']);
    const withPath = await addDnt(html, config, { path: '/products/prices.html', DOMParser });
    const withoutPath = await addDnt(html, config, { DOMParser });
    assert.equal(withPath, withoutPath);
  });

  it('combines a path rule with a * universal column and a row-level :translate', async () => {
    const withRow = JSON.stringify({
      ':type': 'sheet',
      ':sheetname': 'data',
      data: [
        { sku: 'A-1', title: 'Hello', ':translate': 'yes' },
        { sku: 'A-2', title: 'World', ':translate': 'no' },
      ],
    });
    const config = cfg(['*', 'sku'], ['/products/prices:data', 'title']);
    const html = await run(withRow, config, '/products/prices.json');
    const [first, second] = html.querySelectorAll('div[data-type="row"]');
    assert.equal(first.querySelector('[key="sku"]').getAttribute('translate'), 'no');
    assert.equal(first.querySelector('[key="title"]').getAttribute('translate'), 'no');
    assert.equal(second.getAttribute('translate'), 'no');
  });

  it('combines a path rule with dnt-sheet-rules content matching', async () => {
    const lower = JSON.stringify({
      ':type': 'multi-sheet',
      ':names': ['data', 'other'],
      data: { data: [{ sku: 'a-1', title: 'Hello' }] },
      other: { data: [{ sku: 'b-1', title: 'world' }] },
    });
    const config = {
      ...cfg(['/products/prices:data', 'sku']),
      'dnt-sheet-rules': { data: [{ pattern: 'equals(world)' }] },
    };
    const html = await run(lower, config, '/products/prices.json');
    assert.equal(isDnt(html, 'data', 'sku'), true);
    assert.equal(isDnt(html, 'other', 'title'), true);
    assert.equal(isDnt(html, 'other', 'sku'), false);
  });

  it('lets a path * columns rule override column rules on the same tab', async () => {
    const config = cfg(['data', 'sku'], ['/products/prices:data', '*']);
    const html = await run(multi, config, '/products/prices.json');
    assert.equal(html.querySelector('div[name="data"]').getAttribute('translate'), 'no');
    const other = await run(multi, config, '/products/other.json');
    assert.equal(other.querySelector('div[name="data"]').getAttribute('translate'), null);
    assert.equal(isDnt(other, 'data', 'sku'), true);
  });

  it('appends rows for the same path and tab instead of overwriting them', async () => {
    const config = cfg(['/products/prices:data', 'sku'], ['/products/prices:data', 'title']);
    const html = await run(multi, config, '/products/prices.json');
    assert.equal(isDnt(html, 'data', 'sku'), true);
    assert.equal(isDnt(html, 'data', 'title'), true);
  });
});

describe('dnt sheet config backward compatibility', () => {
  const multi = JSON.stringify({
    ':type': 'multi-sheet',
    ':names': ['data', 'other'],
    data: { data: [{ sku: 'A-1', title: 'Hello' }] },
    other: { data: [{ sku: 'B-1', title: 'World' }] },
  });
  const single = JSON.stringify({ ':type': 'sheet', data: [{ sku: 'A-1', title: 'Hello' }] });
  const dntRows = (...rows) => ({ dnt: { data: rows.map(([s, c]) => ({ 'dnt-sheet': s, 'dnt-columns': c })) } });
  const run = async (json, config, path) => new DOMParser()
    .parseFromString(await addDnt(json, config, { fileType: 'json', path, DOMParser }), 'text/html');
  const isDnt = (html, sheet, key) => html.querySelector(`div[name="${sheet}"] div[key="${key}"]`)
    .getAttribute('translate') === 'no';

  it('marks every tab and single-tab sheet for a bare * with * columns', async () => {
    const config = dntRows(['*', '*']);
    const html = await run(multi, config);
    ['data', 'other'].forEach((sheet) => {
      assert.equal(html.querySelector(`div[name="${sheet}"]`).getAttribute('translate'), 'no');
    });
    const singleHtml = await run(single, config);
    assert.equal(singleHtml.querySelector('div[name="default"]').getAttribute('translate'), 'no');
  });

  it('handles configs with no dnt tab, an empty dnt tab, or no data array', async () => {
    const configs = [{}, { dnt: {} }, { dnt: { data: [] } }];
    const outputs = await Promise.all(configs.map((config) => addDnt(multi, config, { fileType: 'json', DOMParser })));
    assert.equal(outputs[1], outputs[0]);
    assert.equal(outputs[2], outputs[0]);
    assert.ok(!outputs[0].includes('translate="no"'));
  });

  it('keeps bare-tab column rules scoped to that tab in multi-sheet documents', async () => {
    const html = await run(multi, dntRows(['other', 'sku']), '/any/doc.json');
    assert.equal(isDnt(html, 'other', 'sku'), true);
    assert.equal(isDnt(html, 'data', 'sku'), false);
  });

  it('keeps * tab with a column list as a universal column', async () => {
    const html = await run(multi, dntRows(['*', 'sku']), '/any/doc.json');
    assert.equal(isDnt(html, 'data', 'sku'), true);
    assert.equal(isDnt(html, 'other', 'sku'), true);
  });

  it('keeps bare-tab * columns marking the whole tab', async () => {
    const html = await run(multi, dntRows(['other', '*']), '/any/doc.json');
    assert.equal(html.querySelector('div[name="other"]').getAttribute('translate'), 'no');
    assert.equal(html.querySelector('div[name="data"]').getAttribute('translate'), null);
  });

  it('trims whitespace around column names', async () => {
    const html = await run(multi, dntRows(['data', ' sku , title ']), '/any/doc.json');
    assert.equal(isDnt(html, 'data', 'sku'), true);
    assert.equal(isDnt(html, 'data', 'title'), true);
  });

  it('still lets the last row win for a repeated bare tab', async () => {
    const html = await run(multi, dntRows(['data', 'sku'], ['data', 'title']), '/any/doc.json');
    assert.equal(isDnt(html, 'data', 'sku'), false);
    assert.equal(isDnt(html, 'data', 'title'), true);
  });

  it('keeps default rules matching any single-tab sheet', async () => {
    const html = await run(single, dntRows(['default', 'sku']), '/any/doc.json');
    assert.equal(isDnt(html, 'default', 'sku'), true);
  });

  it('does not treat bare tab names containing a colon as path rules', async () => {
    const html = await run(multi, dntRows(['data:v2', 'sku']), '/data/v2.json');
    assert.equal(isDnt(html, 'data', 'sku'), false);
  });

  it('produces identical output with and without a path for legacy-only configs', async () => {
    const config = dntRows(['*', 'id'], ['data', 'sku'], ['other', '*'], ['default', 'title']);
    const [withPath, withoutPath] = await Promise.all([
      addDnt(multi, config, { fileType: 'json', path: '/a/b.json', DOMParser }),
      addDnt(multi, config, { fileType: 'json', DOMParser }),
    ]);
    assert.equal(withPath, withoutPath);
  });
});

describe('dnt tab inside a sheet document', () => {
  const withDntTab = (rows) => JSON.stringify({
    ':type': 'multi-sheet',
    ':names': ['data', 'other', 'dnt'],
    data: { data: [{ sku: 'A-1', title: 'Hello' }] },
    other: { data: [{ sku: 'B-1', title: 'World' }] },
    dnt: { data: rows },
  });
  const run = async (json, config, path) => new DOMParser()
    .parseFromString(await addDnt(json, config, { fileType: 'json', path, DOMParser }), 'text/html');
  const isDnt = (html, sheet, key) => html.querySelector(`div[name="${sheet}"] div[key="${key}"]`)
    .getAttribute('translate') === 'no';

  it('marks the dnt tab itself as do-not-translate', async () => {
    const html = await run(withDntTab([{ 'dnt-sheet': 'data', 'dnt-columns': 'sku' }]), {});
    assert.equal(html.querySelector('div[name="dnt"]').getAttribute('translate'), 'no');
  });

  it('applies bare-tab rules from the in-document dnt tab', async () => {
    const json = withDntTab([{ 'dnt-sheet': 'other', 'dnt-columns': 'sku' }]);
    const html = await run(json, {}, '/products/prices.json');
    assert.equal(isDnt(html, 'other', 'sku'), true);
    assert.equal(isDnt(html, 'data', 'sku'), false);
  });

  it('does not parse /path values in the in-document dnt tab', async () => {
    const json = withDntTab([{ 'dnt-sheet': '/products/prices:data', 'dnt-columns': 'sku' }]);
    const html = await run(json, {}, '/products/prices.json');
    assert.equal(isDnt(html, 'data', 'sku'), false);
  });

  it('adds in-document dnt rules on top of site config path rules', async () => {
    const json = withDntTab([{ 'dnt-sheet': 'other', 'dnt-columns': 'sku' }]);
    const config = { dnt: { data: [{ 'dnt-sheet': '/products/prices:data', 'dnt-columns': 'title' }] } };
    const html = await run(json, config, '/products/prices.json');
    assert.equal(isDnt(html, 'other', 'sku'), true);
    assert.equal(isDnt(html, 'data', 'title'), true);
  });
});

describe('dnt system columns', () => {
  const SYSTEM = [':translate', ':rollout', ':uid', ':regional'];
  const row = {
    ':uid': 'u1', ':rollout': 'r', ':regional': 'x', ':translate': 'yes', title: 'Hi',
  };
  const single = JSON.stringify({ ':type': 'sheet', ':sheetname': 'data', data: [row] });
  const multi = JSON.stringify({
    ':type': 'multi-sheet',
    ':names': ['data', 'other'],
    data: { data: [row] },
    other: { data: [row] },
  });
  const run = async (json, config) => new DOMParser()
    .parseFromString(await addDnt(json, config, { fileType: 'json', path: '/a/b.json', DOMParser }), 'text/html');
  const isDnt = (html, key, sheet = 'default') => html
    .querySelector(`div[name="${sheet}"] div[key="${key}"]`).getAttribute('translate') === 'no';

  [
    ['no dnt tab', {}],
    ['a site dnt tab with unrelated rules', { dnt: { data: [{ 'dnt-sheet': 'x', 'dnt-columns': 'y' }] } }],
    ['a site path rule', { dnt: { data: [{ 'dnt-sheet': '/a/b:data', 'dnt-columns': 'z' }] } }],
  ].forEach(([name, config]) => {
    it(`excludes system columns on a single-tab sheet with ${name}`, async () => {
      const html = await run(single, config);
      SYSTEM.forEach((key) => assert.equal(isDnt(html, key), true, key));
      assert.equal(isDnt(html, 'title'), false);
    });

    it(`excludes system columns on every tab of a multi-sheet with ${name}`, async () => {
      const html = await run(multi, config);
      ['data', 'other'].forEach((sheet) => {
        SYSTEM.forEach((key) => assert.equal(isDnt(html, key, sheet), true, `${sheet} ${key}`));
        assert.equal(isDnt(html, 'title', sheet), false);
      });
    });
  });

  it('excludes system columns with an in-document dnt tab', async () => {
    const json = JSON.stringify({
      ':type': 'multi-sheet',
      ':names': ['data', 'dnt'],
      data: { data: [row] },
      dnt: { data: [{ 'dnt-sheet': 'data', 'dnt-columns': 'title' }] },
    });
    const html = await run(json, {});
    SYSTEM.forEach((key) => assert.equal(isDnt(html, key, 'data'), true, key));
    assert.equal(isDnt(html, 'title', 'data'), true);
  });

  it('still skips a whole row when :translate is no', async () => {
    const skipped = JSON.stringify({
      ':type': 'sheet',
      ':sheetname': 'data',
      data: [{ ':translate': 'no', title: 'Hi' }],
    });
    const html = await run(skipped, {});
    assert.equal(html.querySelector('div[data-type="row"]').getAttribute('translate'), 'no');
  });

  it('keeps the system columns when the site config marks other columns', async () => {
    const config = { dnt: { data: [{ 'dnt-sheet': '*', 'dnt-columns': 'title' }] } };
    const html = await run(single, config);
    SYSTEM.forEach((key) => assert.equal(isDnt(html, key), true, key));
    assert.equal(isDnt(html, 'title'), true);
  });
});

describe('body-only DA source HTML', () => {
  const config = { 'dnt-content-rules': { data: [{ content: 'Adobe' }] } };

  it('protects content in a page that has no html element', async () => {
    const result = await addDnt('<body><main><p>Adobe rocks</p></main></body>', config, { DOMParser });
    const doc = new DOMParser().parseFromString(result, 'text/html');
    assert.equal(doc.querySelectorAll('body').length, 1);
    assert.equal(doc.querySelector('main p .dnt-text[translate="no"]')?.textContent, 'Adobe');
  });

  [
    ['a comment that mentions <html>', '<!-- <html> --><body><main><p>Adobe rocks</p></main></body>'],
    ['an attribute that mentions <html>', '<body><main><p title="<html>">Adobe rocks</p></main></body>'],
    ['no body element', '<main><p>Adobe rocks</p></main>'],
    ['sibling fragments', '<p>Intro</p><main><p>Adobe rocks</p></main>'],
  ].forEach(([name, input]) => {
    it(`protects content in a page with ${name}`, async () => {
      const result = await addDnt(input, config, { DOMParser });
      const doc = new DOMParser().parseFromString(result, 'text/html');
      assert.equal(doc.documentElement.tagName.toUpperCase(), 'HTML');
      assert.equal(doc.querySelectorAll('body').length, 1);
      assert.equal(doc.querySelector('main p .dnt-text[translate="no"]')?.textContent, 'Adobe');
    });
  });

  [
    ['head and body', '<head><title>Adobe</title></head><body><main><div><p>Adobe</p></div></main></body>'],
    ['a doctype, head and body', '<!DOCTYPE html><head><title>Adobe</title></head><body><main><div><p>Adobe</p></div></main></body>'],
    ['a comment and body', '<!-- c --><body><main><div><p>Adobe</p></div></main></body>'],
    ['sibling fragments', '<div><p>Adobe</p></div><div><p>Adobe</p></div>'],
  ].forEach(([name, html]) => {
    it(`keeps one head and one body for ${name}`, async () => {
      const result = await addDnt(html, config, { DOMParser });
      const count = (tag) => (result.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length;
      assert.equal(count('head'), 1);
      assert.equal(count('body'), 1);
      const doc = new DOMParser().parseFromString(result, 'text/html');
      assert.ok(doc.querySelector('p .dnt-text[translate="no"]'));
    });
  });

  it('keeps a full document as it is', async () => {
    const result = await addDnt('<html><head></head><body><main><p>Adobe rocks</p></main></body></html>', config, { DOMParser });
    assert.match(result, /^<html><head><\/head><body><main><p><span[^>]*>Adobe<\/span> rocks<\/p><\/main><\/body><\/html>$/);
  });

  it('restores a page that has no html element', async () => {
    const html = '<body><main><p><span class="dnt-text" translate="no">Adobe</span> rockt</p></main></body>';
    const result = await removeDnt({
      org: 'o', site: 's', html, DOMParser,
    });
    const doc = new DOMParser().parseFromString(result, 'text/html');
    assert.equal(doc.querySelector('main p').outerHTML, '<p>Adobe rockt</p>');
  });
});
