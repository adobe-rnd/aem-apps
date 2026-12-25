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
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as utils from '../../../../tools/apps/findreplace-pro/findreplace-pro-utils.js';

const source = readFileSync(new URL('../../../../tools/apps/findreplace-pro/findreplace-pro.js', import.meta.url), 'utf8');

const entities = {
  '&amp;': '&', '&#x26;': '&', '&lt;': '<', '&#x3C;': '<', '&gt;': '>',
};

// The part of the DOM that the search uses, for well-formed HTML. It selects tags and classes only.
function DOMParser() {
  this.parseFromString = (html) => {
    const elements = [];
    const querySelectorAll = (selectors) => elements
      .filter(({ names }) => selectors.split(', ').some((selector) => names.includes(selector)));
    const querySelector = (selectors) => querySelectorAll(selectors)[0] ?? null;
    const doc = { textContent: '', querySelectorAll, querySelector };
    const open = [doc];
    Array.from(html.matchAll(/<!--.*?-->|<(\/?)(\w+)((?:"[^"]*"|[^">])*)>|[^<]+/g)).forEach(([text, close, tag, attributes]) => {
      if (text.startsWith('<!--')) return;
      if (!tag) {
        const decoded = text.replace(/&\S+?;/g, (entity) => entities[entity]);
        open.forEach((element) => { element.textContent += decoded; });
      } else if (close) open.pop();
      else {
        const parents = [...open];
        const classes = attributes.match(/ class="([^"]*)"/)?.[1].split(' ') ?? [];
        const element = {
          names: [tag, ...classes.map((name) => `.${name}`)],
          textContent: '',
          querySelector,
          cloneNode: () => element,
          remove: () => parents.forEach((parent) => {
            parent.textContent = parent.textContent.replace(element.textContent, '');
          }),
        };
        elements.push(element);
        if (!['br', 'img'].includes(tag)) open.push(element);
      }
    });
    return Object.assign(doc, { documentElement: doc });
  };
}

// Searches the page in the target and replaces the matches that `select` picks, as the app does
function searchAndReplace(page, target, {
  type = 'contains', search = 'Old', replace = 'New', selector, excludeUrls, select = () => true,
  searchAfterScan = search,
} = {}) {
  const { searchInContent, replaceSelectedMatches } = vm.runInNewContext([
    source.slice(source.indexOf('function filterContentByTarget('), source.indexOf('async function scanFiles(')),
    source.slice(source.indexOf('function replaceSelectedMatches('), source.indexOf('async function executeReplace(')),
    '({ searchInContent, replaceSelectedMatches })',
  ].join('\n'), {
    ...utils,
    DOMParser,
    document: {
      getElementById: (id) => ({
        'target-type': { value: target },
        'custom-selector': { value: selector },
        'search-type': { value: type },
        'exclude-urls': { checked: excludeUrls },
      }[id]),
    },
  });
  const { matches } = searchInContent(page, search);
  matches.forEach((match, i) => { match.selected = select(match, i); });
  const notFound = new Set();
  const updated = replaceSelectedMatches(page, matches, searchAfterScan, replace, notFound);
  return { found: Array.from(matches, ({ match }) => match), updated, notFound: notFound.size };
}

const page = `<body><header></header><main><div><h1>Old 1</h1><p>H<sub>2</sub>O, Old 2 <a href="/old" title="a > Old 0">Old 3</a><!-- Old 0 > --></p>
  <div class="cards old"><div><div>Old 4</div><div><p>Old 5<br>Old 6</p></div></div></div>
  <div class="section-metadata"><div><div>Style</div><div>Old 7</div></div></div></div>
  <div><p>Old 8</p><pre><code>if (old)
    Old 9</code></pre><div class="metadata"><div><div>Title</div><div>Old 10 | Old 11</div></div></div></div></main><footer></footer></body>`;

const replaceNumber = (text, number) => text.replace(new RegExp(`Old ${number}\\b`), 'New');

[
  ['page-metadata', [10, 11]],
  ['section-metadata', [7]],
  ['blocks', [4, 5, 6]],
  ['main-content', [1, 2, 3, 4, 5, 6, 7, 8, 9]],
  ['custom', [1, 2, 3, 4, 5, 6, 8], 'h1, .cards, p'],
].forEach(([target, numbers, selector]) => {
  it(`replaces exactly the selected matches in ${target}`, () => {
    const settings = { type: 'regex', search: 'Old \\d+', selector };
    const { found, updated } = searchAndReplace(page, target, settings);
    assert.deepEqual(found, numbers.map((number) => `Old ${number}`));
    assert.equal(updated, numbers.reduce((text, number) => replaceNumber(text, number), page));
    const last = numbers.at(-1);
    const select = (match) => match.match === `Old ${last}`;
    const one = searchAndReplace(page, target, { ...settings, select });
    assert.equal(one.updated, replaceNumber(page, last));
    assert.equal(one.notFound, 0);
  });
});

it('searches the text of a target as it shows on the page', () => {
  const search = (text) => searchAndReplace(
    '<main><p>Old &amp; &lt;new></p><p>old &#x26; &#x3C;new&gt;</p></main>',
    'main-content',
    { search: text },
  ).updated;
  assert.equal(search('Old & <new>'), '<main><p>New</p><p>New</p></main>');
  assert.equal(search('&'), '<main><p>Old New &lt;new></p><p>old New &#x3C;new&gt;</p></main>');
  assert.equal(search('26'), '<main><p>Old &amp; &lt;new></p><p>old &#x26; &#x3C;new&gt;</p></main>');
});

it('keeps a regex match in a target within its text', () => {
  const { found, updated } = searchAndReplace(
    '<main><h1>Old 1</h1><p>Old 2 &#x26; 3</p></main>',
    'main-content',
    { type: 'regex', search: 'Old .*' },
  );
  assert.deepEqual(found, ['Old 1', 'Old 2 & 3']);
  assert.equal(updated, '<main><h1>New</h1><p>New</p></main>');
});

it('fills the regex groups of a target into the replacement as text', () => {
  const replace = (replacement) => searchAndReplace(
    '<main><p>Old 5 &lt;b>, x</p></main>',
    'main-content',
    { type: 'regex', search: 'Old (?<count>\\d) (.*)(?=,)', replace: replacement },
  ).updated;
  assert.equal(replace('$2 $<count>'), '<main><p>&lt;b> 5, x</p></main>');
  assert.equal(replace('$&'), '<main><p>Old 5 &lt;b>, x</p></main>');
  assert.equal(replace('$<em>$1</em> $$&amp; $4'), '<main><p>$<em>5</em> $&amp; $4, x</p></main>');
});

it('replaces nothing in a target if the search has changed after the scan', () => {
  const { updated, notFound } = searchAndReplace('<main><p>Old name</p></main>', 'main-content', { searchAfterScan: 'name' });
  assert.equal(updated, '<main><p>Old name</p></main>');
  assert.equal(notFound, 1);
});

it('leaves out URLs in a target with "Exclude URLs"', () => {
  const { found, updated } = searchAndReplace(
    '<main><p>Old https://www.example.com/old Old</p></main>',
    'main-content',
    { excludeUrls: true },
  );
  assert.deepEqual(found, ['Old', 'Old']);
  assert.equal(updated, '<main><p>New https://www.example.com/old New</p></main>');
});
