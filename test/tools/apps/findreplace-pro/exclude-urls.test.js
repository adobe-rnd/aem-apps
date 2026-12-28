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

// Searches the pages for "Old" and replaces it with "New", as the app does. `change` can change
// the selection and the settings in between.
async function searchAndReplace(pages, { settings, change = () => {} } = {}) {
  const elements = {
    'search-term': { value: 'Old' },
    'replace-term': { value: 'New' },
    'exclude-urls': { checked: true },
    ...settings,
  };
  const app = { fileCache: new Map() };
  const saved = [];
  const messages = [];
  const { searchInContent, executeReplace } = vm.runInNewContext([
    source.slice(source.indexOf('function filterContentByTarget('), source.indexOf('async function scanFiles(')),
    source.slice(source.indexOf('function replaceSelectedMatches('), source.indexOf('async function previewAndPublish(')),
    '({ searchInContent, executeReplace })',
  ].join('\n'), {
    ...utils,
    app,
    document: { getElementById: (id) => elements[id] },
    confirm: () => true,
    updateProgress() {},
    displayResults() {},
    showMessage: (...args) => messages.push(args),
    fetchContent: async (path) => ({ success: true, content: pages[path.match(/\d/)] }),
    createVersion: async () => ({ success: true }),
    saveContent: async (path, content) => {
      saved.push(content.replace(/\n\s*/g, ''));
      return true;
    },
  });
  app.results = pages.map((page, index) => {
    const { matches } = searchInContent(page, elements['search-term'].value);
    matches.forEach((match) => { match.selected = true; });
    return {
      file: { path: `/org/site/${index}.html` }, matches, originalContent: page, selected: true,
    };
  });
  const found = app.results.map(({ matches }) => matches.length);
  change(app.results, elements);
  await executeReplace();
  return { found, saved, messages };
}

const page = '<main><div><p>Old 1 <a href="/old">Old link</a></p><p>Old 2, data-driven</p>'
  + '<p><a href="https://www.example.com/old">Old link</a> Old 3 https://www.example.com/old Old 4</p>'
  + '<p><a href="/old"><strong>Old 5</strong></a></p><p><img class="old" src="/old.png" alt="Old 6"></p>'
  + '<p>Old 7</p></div></main>';

it('replaces every match outside URLs and plain links with "Exclude URLs"', async () => {
  const { found, saved, messages } = await searchAndReplace([page]);
  assert.deepEqual(found, [7]);
  assert.deepEqual(saved, [page.replace(/Old (\d)/g, 'New $1')]);
  assert.deepEqual(messages, [['Updated 1/1 files successfully! Created 1 backup versions.', 'success']]);
});

it('replaces only the selected matches with "Exclude URLs"', async () => {
  const { saved } = await searchAndReplace([page], {
    change: ([{ matches }]) => matches.forEach((match, i) => { match.selected = i % 2 === 1; }),
  });
  assert.deepEqual(saved, [page.replace(/Old ([246])/g, 'New $1')]);
});

it('leaves out regex matches that touch a URL with "Exclude URLs"', async () => {
  const { found, saved } = await searchAndReplace(['<p>Old https://www.example.com/old</p><p>Old</p>'], {
    settings: { 'search-type': { value: 'regex' }, 'search-term': { value: 'Old[^<]*|(?=/old)' } },
  });
  assert.deepEqual(found, [1]);
  assert.deepEqual(saved, ['<p>Old https://www.example.com/old</p><p>New</p>']);
});

it('hides URLs, attributes with URLs, data-*, class and id', () => {
  [
    'href="/old"', 'src="/old.png"', 'srcset="/old.png 2x"', 'action="/old"', 'media="/old.mp4"', 'data-src="/old.png"',
    'data-old="Old"', 'class="old"', 'id="old"', 'url(old.png)', 'https://www.example.com/old', '<a href="/old">Old</a>',
  ].forEach((text) => {
    assert.equal(utils.hideUrls(`Old ${text} Old`), `Old ${'\0'.repeat(text.length)} Old`);
  });
});

it('says so when a selected match was not replaced', async () => {
  const { saved, messages } = await searchAndReplace(['<p>Old</p><p>old</p><p>OLD</p>', '<p>Old</p>'], {
    change: (results, elements) => { elements['case-sensitive'] = { checked: true }; },
  });
  assert.deepEqual(saved, ['<p>New</p><p>old</p><p>OLD</p>', '<p>New</p>']);
  assert.deepEqual(messages, [['Updated 1/2 files. Left 1 files incomplete: 2 selected matches were not found and not replaced. Created 2 backup versions.', 'warning']]);
});
