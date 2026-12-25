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
import DOMParser from '../../../fixtures/dom-parser.js';
import * as utils from '../../../../tools/apps/findreplace-pro/findreplace-pro-utils.js';

const source = readFileSync(new URL('../../../../tools/apps/findreplace-pro/findreplace-pro.js', import.meta.url), 'utf8');

// The app after a scan of the `stored` pages. Backups and saves fail for the pages in `failing`.
function scan(stored, settings = {}) {
  const values = { 'search-type': 'regex', 'search-term': 'Old \\d', ...settings };
  const app = { fileCache: new Map() };
  const failing = { backup: [], save: [] };
  const versions = [];
  const messages = [];
  let list;
  const { searchInContent, executeReplace, bulkRevertLastReplacement } = vm.runInNewContext([
    source.slice(source.indexOf('async function revertToPreFindReplaceVersion('), source.indexOf('async function scanFiles(')),
    source.slice(source.indexOf('function replaceSelectedMatches('), source.indexOf('async function previewAndPublish(')),
    '({ searchInContent, executeReplace, bulkRevertLastReplacement })',
  ].join('\n'), {
    ...utils,
    DOMParser,
    app,
    document: { getElementById: (id) => ({ value: values[id], checked: values[id] }) },
    confirm: () => true,
    updateProgress() {},
    displayResults: () => {
      list = app.results.map(({ matches }) => Array.from(matches, ({ match }) => match));
    },
    showMessage: (message) => messages.push(message),
    createVersion: async (path, label = 'Replace') => {
      if (failing.backup.includes(path)) return { success: false };
      const url = versions.length + 1;
      versions.push({
        path, label, content: stored[path], url, timestamp: url,
      });
      return { success: true };
    },
    getVersionList: async (path) => versions.filter((version) => version.path === path),
    getVersionContentByUrl: async (url) => versions[url - 1].content,
    saveContent: async (path, content) => {
      if (failing.save.includes(path)) return false;
      stored[path] = content.replace(/\n\s*/g, '');
      return true;
    },
  });
  app.results = Object.entries(stored).map(([path, content]) => {
    const { matches } = searchInContent(content, values['search-term']);
    matches.forEach((match) => { match.selected = true; });
    return {
      file: { path }, matches, originalContent: content, selected: true,
    };
  });
  return {
    results: app.results,
    values,
    failing,
    versions,
    list: () => list,
    select: (...texts) => app.results.forEach(({ matches }) => matches.forEach((match) => {
      match.selected = texts.includes(match.match);
    })),
    replace: async (replacement) => {
      values['replace-term'] = replacement;
      await executeReplace();
      return messages.at(-1);
    },
    revert: async () => {
      await bulkRevertLastReplacement();
      return messages.at(-1);
    },
  };
}

['all', 'main-content'].forEach((target) => {
  it(`keeps the first replacement when replacing again without a scan in ${target}`, async () => {
    const stored = { '/page.html': '<main><p>Old 1 Old 2 Old 3</p><p>Old 4</p></main>' };
    const app = scan(stored, { 'target-type': target });
    app.select('Old 1');
    await app.replace('New');
    assert.deepEqual(app.list(), [['Old 2', 'Old 3', 'Old 4']]);
    app.select('Old 3');
    assert.match(await app.replace('Newer'), /^Updated 1\/1 files successfully!/);
    assert.equal(stored['/page.html'], '<main><p>New Old 2 Newer</p><p>Old 4</p></main>');
    assert.match(app.results[0].updatedContent, /New Old 2 Newer/, 'Export uses the saved page');
  });
});

it('replaces only the selected matches in HTML Mode, also when replacing again', async () => {
  const stored = { '/page.html': '<h1>Old</h1><h1>Old</h1><h1>Old</h1>' };
  const app = scan(stored, { 'html-mode': true, 'search-term': '<h1>(Old)' });
  app.results[0].matches[2].selected = false;
  await app.replace('<h1>$1 and new');
  app.results[0].matches[0].selected = true;
  await app.replace('<h1>$1 and new');
  assert.equal(stored['/page.html'], '<h1>Old and new and new</h1><h1>Old and new</h1><h1>Old</h1>');
});

['<p>Text', '<p>Old'].forEach((changed) => {
  it(`replaces nothing in HTML Mode when the search changed to ${changed} after the scan`, async () => {
    const stored = { '/page.html': '<h1>Old</h1><p>Text</p><p>Old</p>' };
    const app = scan(stored, { 'html-mode': true, 'search-term': 'Old(?=</h1>)' });
    app.values['search-term'] = changed.replace('<p>', '(?<=<p>)');
    assert.match(await app.replace('New'), /^Updated 0\/1 files. Left 1 files incomplete: 1 selected/);
    assert.equal(stored['/page.html'], '<h1>Old</h1><p>Text</p><p>Old</p>');
  });
});

it('selects nothing after a Replace, as the new text can match again', async () => {
  const stored = { '/page.html': '<p>Old 1</p>' };
  const app = scan(stored);
  await app.replace('$& and more');
  assert.deepEqual(app.list(), [['Old 1']]);
  assert.equal(await app.replace('$& and more'), 'No matches selected for replacement');
  assert.equal(stored['/page.html'], '<p>Old 1 and more</p>');
});

['backup', 'save'].forEach((step) => {
  it(`tries only the file again whose ${step} failed`, async () => {
    const stored = { '/a.html': '<p>Old 1</p>', '/b.html': '<p>Old 2</p>' };
    const app = scan(stored);
    app.failing[step].push('/b.html');
    await app.replace('New');
    app.failing[step].pop();
    assert.match(await app.replace('Newer'), /^Updated 1\/1 files successfully!/);
    assert.deepEqual(stored, { '/a.html': '<p>New</p>', '/b.html': '<p>Newer</p>' });
    assert.equal(app.versions.filter(({ path }) => path === '/a.html').length, 1);
    assert.ok(app.results.every(({ selected }) => selected), 'both files stay selected for publishing');
  });
});

it('replaces in the restored page after a Revert', async () => {
  const stored = { '/page.html': '<p>Old 1 Old 2</p>' };
  const app = scan(stored);
  app.select('Old 1');
  await app.replace('New');
  await app.revert();
  assert.deepEqual(app.list(), [['Old 1', 'Old 2']]);
  app.select('Old 2');
  await app.replace('New');
  assert.equal(stored['/page.html'], '<p>Old 1 New</p>');
});

it('reverts with an unfinished regular expression in the search field', async () => {
  const stored = { '/page.html': '<p>Old 1</p>' };
  const app = scan(stored);
  await app.replace('New');
  app.values['search-term'] = '(';
  assert.match(await app.revert(), /^Successfully reverted 1 files/);
  assert.equal(stored['/page.html'], '<p>Old 1</p>');
});
