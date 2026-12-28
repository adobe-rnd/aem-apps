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

// The app after a scan of the `stored` pages. Reads, backups and saves fail for the pages in
// `failing`. As on Helix 6, a page is stored in another format than it was sent.
function scan(stored, settings = {}, afterBackup = () => {}) {
  const values = { 'search-type': 'regex', 'search-term': 'Old \\d', ...settings };
  const app = { fileCache: new Map(), selectedFiles: new Set() };
  const failing = { read: [], backup: [], save: [] };
  const versions = [];
  const addVersion = (path, label, content) => {
    const url = versions.length + 1;
    versions.push({
      path, label, content, url, timestamp: url,
    });
  };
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
    REPLACE_LABEL: 'Replace',
    document: { getElementById: (id) => ({ value: values[id], checked: values[id] }) },
    confirm: () => true,
    console: { error: assert.fail }, // So that a swallowed exception shows
    updateProgress() {},
    displayResults: () => {
      list = app.results.map(({ matches }) => Array.from(matches, ({ match }) => match));
    },
    showMessage: (message) => messages.push(message),
    fetchContent: async (path) => {
      await new Promise(setImmediate); // So that a missing await shows
      if (failing.read.includes(path)) return { success: false, error: 'HTTP 500' };
      if (!(path in stored)) return { success: false, error: 'HTTP 404' };
      return { success: true, content: stored[path], etag: stored[path] };
    },
    createVersion: async (path, label = 'Replace') => {
      if (failing.backup.includes(path)) return { success: false };
      addVersion(path, label, stored[path]);
      afterBackup(path);
      return { success: true };
    },
    getVersionList: async (path) => {
      if (!(path in stored)) return null;
      return versions.filter((version) => version.path === path);
    },
    getVersionContentByUrl: async (url) => versions[url - 1].content,
    saveContent: async (path, content, etag = stored[path]) => {
      if (failing.save.includes(path)) return false;
      if (etag !== stored[path]) return null;
      stored[path] = content.replace(/\n\s*/g, '');
      return true;
    },
  });
  app.results = Object.entries(stored).map(([path, content]) => {
    const { matches } = searchInContent(content, values['search-term']);
    matches.forEach((match) => { match.selected = true; });
    const isJsonFile = path.endsWith('.json');
    return {
      file: { path },
      matches,
      selected: true,
      ...(isJsonFile ? { isJsonFile, originalContent: '', storedContent: content } : { originalContent: content }),
    };
  });
  app.results.forEach((result, index) => app.selectedFiles.add(index));
  return {
    results: app.results,
    selectedFiles: app.selectedFiles,
    values,
    failing,
    versions,
    addVersion,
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

it('leaves the pages alone that changed since the scan', async () => {
  const stored = {
    '/org/site/en/a.html': '<p>Old 1</p>', '/org/site/b.html': '<p>Old 2</p>', '/org/site/c.html': '<p>Old 3</p>',
  };
  const app = scan(stored);
  stored['/org/site/en/a.html'] = '<p>Old 1 and an edit</p>';
  delete stored['/org/site/b.html'];
  app.failing.backup.push('/org/site/c.html');
  const skipped = 'Skipped 2 files that changed since the scan. Scan again to include them: en/a.html, b.html.';
  assert.ok((await app.replace('New')).endsWith(`failures. Failed 0 files while saving changes. Created 0 backup versions. ${skipped}`));
  assert.deepEqual(app.results.map(({ selected }) => selected), [false, false, true]);
  assert.deepEqual(app.results.map(({ matches }) => matches[0].selected), [false, false, true]);
  app.failing.backup.pop();
  assert.match(await app.replace('New'), /^Updated 1\/1 files successfully!/);
  app.results.slice(0, 2).forEach((result) => { result.selected = true; });
  app.select('Old 1', 'Old 2');
  assert.equal(await app.replace('New'), `Updated 0/2 files. Created 0 backup versions. ${skipped}`);
  assert.deepEqual(stored, { '/org/site/en/a.html': '<p>Old 1 and an edit</p>', '/org/site/c.html': '<p>New</p>' });
  assert.deepEqual(app.versions.map(({ path }) => path), ['/org/site/c.html']);
});

it('leaves a page alone that changed after the first Replace, also in a Revert', async () => {
  const stored = { '/org/site/a.html': '<p>Old 1 Old 2</p>', '/org/site/b.html': '<p>Old 1 Old 2</p>' };
  const app = scan(stored);
  app.select('Old 1');
  await app.replace('New');
  stored['/org/site/a.html'] += '<p>An edit</p>';
  app.select('Old 2');
  assert.match(await app.replace('New'), /^Updated 1\/2 files. .* Skipped 1 files that changed since the scan/);
  await app.revert();
  assert.deepEqual(stored, { '/org/site/a.html': '<p>New Old 2</p><p>An edit</p>', '/org/site/b.html': '<p>New Old 2</p>' });
});

it('leaves a page alone that changed between the backup and the save', async () => {
  const stored = { '/org/site/page.html': '<p>Old 1</p>' };
  const app = scan(stored, {}, (path) => { stored[path] = '<p>An edit</p>'; });
  assert.match(await app.replace('New'), /^Updated 0\/1 files. .* Skipped 1 files that changed since the scan/);
  assert.equal(stored['/org/site/page.html'], '<p>An edit</p>');
});

it('does not replace in a page that it cannot read again', async () => {
  const stored = { '/page.html': '<p>Old 1</p>' };
  const app = scan(stored);
  app.failing.read.push('/page.html');
  assert.equal(await app.replace('New'), 'Updated 0/1 files. Failed 1 files while saving changes. Created 0 backup versions.');
  app.failing.read.pop();
  assert.match(await app.replace('New'), /^Updated 1\/1 files successfully!/);
});

it('goes on from the page it sent when it cannot read the saved page', async () => {
  const app = scan({ '/page.html': '<p>Old 1 Old 2</p>' }, {}, (path) => app.failing.read.push(path));
  app.select('Old 1');
  await app.replace('New');
  assert.deepEqual(app.list(), [['Old 2']]);
});

it('reverts no page that changed since the app read or saved it last', async () => {
  const stored = {
    '/org/site/en/a.html': '<p>Old 1</p>', '/org/site/b.html': '<p>Old 2</p>', '/org/site/c.html': '<p>Old 3</p>',
  };
  const app = scan(stored);
  await app.replace('New');
  stored['/org/site/en/a.html'] += '<p>An edit</p>';
  delete stored['/org/site/b.html'];
  const skipped = 'Skipped 2 files that changed since the scan. Scan again to include them: en/a.html, b.html.';
  assert.equal(await app.revert(), `Reverted 1/3 files. ${skipped}`);
  assert.deepEqual(app.results.map(({ selected }) => selected), [false, false, true]);
  assert.deepEqual([...app.selectedFiles], [2]);
  assert.deepEqual(stored, { '/org/site/en/a.html': '<p>New</p><p>An edit</p>', '/org/site/c.html': '<p>Old 3</p>' });
  assert.deepEqual(app.versions.slice(3).map(({ path }) => path), ['/org/site/c.html']);
});

it('reverts no page that changed between the backup and the save', async () => {
  const stored = { '/org/site/page.html': '<p>Old 1</p>' };
  const app = scan(stored, {}, (path) => { if (app.versions.length === 2) stored[path] = '<p>An edit</p>'; });
  await app.replace('New');
  assert.match(await app.revert(), /^Reverted 0\/1 files. Skipped 1 files that changed since the scan/);
  app.results[0].selected = true;
  assert.match(await app.revert(), /^Reverted 0\/1 files. Skipped 1 files that changed since the scan/);
  assert.equal(stored['/org/site/page.html'], '<p>An edit</p>');
});

it('backs up no page that changed while Revert listed its versions', async () => {
  const path = '/org/site/page.html';
  const stored = { [path]: '<p>Old 1</p>' };
  const app = scan(stored);
  await app.replace('New');
  Object.defineProperty(app.versions[0], 'path', {
    get: () => { stored[path] = '<p>An edit</p>'; return path; },
  });
  assert.match(await app.revert(), /^Reverted 0\/1 files. Skipped 1 files that changed since the scan/);
  assert.equal(stored[path], '<p>An edit</p>');
  assert.equal(app.versions.length, 1);
});

it('reverts no page that it cannot read again', async () => {
  const stored = { '/org/site/page.html': '<p>Old 1</p>' };
  const app = scan(stored);
  await app.replace('New');
  app.failing.read.push('/org/site/page.html');
  assert.equal(await app.revert(), 'Reverted 0/1 files. Failed 1: page.html.');
  assert.equal(app.versions.length, 1);
  app.failing.read.pop();
  assert.match(await app.revert(), /^Successfully reverted 1 files/);
});

it('restores the right version after Reverts that could not save the files', async () => {
  const stored = { '/org/site/page.html': '<p>New</p>', '/org/site/emptied.json': '' };
  const app = scan(stored);
  Object.keys(stored).forEach((path) => app.addVersion(path, 'Replace', 'Before'));
  app.failing.save.push(...Object.keys(stored));
  await app.revert();
  assert.equal(await app.revert(), 'Reverted 0/2 files. Failed 2: page.html, emptied.json.');
  const reloaded = scan(stored); // Only the versions tell about the Reverts before
  reloaded.versions.push(...app.versions);
  assert.match(await reloaded.revert(), /^Successfully reverted 2 files/);
  assert.deepEqual(Object.values(stored), ['Before', 'Before']);
  assert.equal(reloaded.versions.at(-1).label, 'Revert(Replace)');
});

['save', 'backup'].forEach((failure) => {
  it(`reverts only the failed files when reverting again after a failed ${failure}`, async () => {
    const stored = {
      '/org/site/a.html': '<p>New</p>', '/org/site/b.json': '["New"]', '/org/site/c.html': '<p>New</p>', '/org/site/d.html': '<p>New</p>',
    };
    const app = scan(stored, { 'search-term': 'New' });
    Object.keys(stored).forEach((path) => app.addVersion(path, 'Replace', 'Before'));
    app.failing[failure].push('/org/site/c.html');
    stored['/org/site/d.html'] = '<p>An edit</p>';
    assert.match(await app.revert(), /^Reverted 2\/4 files. Unselected the reverted files; /);
    assert.deepEqual(app.results.map(({ selected }) => selected), [false, false, true, false]);
    assert.ok(!app.results[1].matches.some(({ selected }) => selected));
    assert.deepEqual([...app.selectedFiles], [2]);
    app.failing[failure].pop();
    assert.match(await app.revert(), /^Successfully reverted 1 files/);
    assert.deepEqual(Object.values(stored), ['Before', 'Before', 'Before', '<p>An edit</p>']);
  });
});

it('reverts to the backup of the last Replace, not to a version made after it', async () => {
  const stored = { '/org/site/page.html': '<p>Old 1 Old 2</p>' };
  const app = scan(stored);
  app.select('Old 1');
  await app.replace('New');
  app.addVersion('/org/site/page.html', 'Approved', '<p>Approved</p>');
  assert.equal(await app.revert(), 'Successfully reverted 1 files');
  assert.equal(stored['/org/site/page.html'], '<p>Old 1 Old 2</p>');
  await app.revert();
  assert.equal(stored['/org/site/page.html'], '<p>Old 1 Old 2</p>', 'Reverting again does not bring the replaced text back');
  app.select('Old 2');
  await app.replace('Newer');
  app.addVersion('/org/site/page.html', 'Published', '<p>Published</p>');
  await app.revert();
  assert.equal(stored['/org/site/page.html'], '<p>Old 1 Old 2</p>');
});

it('leaves files without a backup of a Replace alone and names them', async () => {
  const stored = { '/org/site/a.html': '<p>Old 1</p>', '/org/site/b.html': '<p>Old 2</p>', '/org/site/c.html': '<p>Old 3</p>' };
  const app = scan(stored);
  app.addVersion('/org/site/b.html', 'Approved', '<p>Approved</p>');
  app.addVersion('/org/site/c.html', 'Revert(Replace)', '<p>New</p>');
  app.select('Old 1');
  await app.replace('New');
  assert.equal(await app.revert(), 'Reverted 1/3 files. Skipped 2 without a Replace backup: b.html, c.html.');
  assert.deepEqual(Object.values(stored), ['<p>Old 1</p>', '<p>Old 2</p>', '<p>Old 3</p>']);
  assert.equal(app.versions.length, 4, 'Only the reverted file gets a safety backup');
  assert.ok(app.results.every(({ selected }) => selected));
});

it('reverts no page whose Replace backup it cannot read', async () => {
  const app = scan({ '/org/site/a.html': '<p>New</p>' });
  app.addVersion('/org/site/a.html', 'Replace', '<p>Old 1</p>');
  app.addVersion('/org/site/a.html', 'Replace', null);
  assert.equal(await app.revert(), 'Reverted 0/1 files. Failed 1: a.html.');
  assert.equal(app.versions.length, 2);
});

it('restores no older version of a page that Replace backed up but could not save', async () => {
  const stored = { '/page.html': '<p>Old 1 Old 2</p>' };
  const app = scan(stored);
  app.select('Old 1');
  await app.replace('New');
  app.select('Old 2');
  app.failing.save.push('/page.html');
  await app.replace('New');
  app.failing.save.pop();
  assert.match(await app.revert(), /^Successfully reverted 1 files/);
  assert.equal(stored['/page.html'], '<p>New Old 2</p>');
});

it('reverts a JSON file that is as scanned or empty, but not one that changed', async () => {
  const stored = { '/org/site/a.json': '["Old 1"]', '/org/site/b.json': '["Old 2"]', '/org/site/c.json': '["Old 3"]' };
  const app = scan(stored);
  Object.keys(stored).forEach((path) => app.addVersion(path, 'Replace', '["Before"]'));
  stored['/org/site/b.json'] = '';
  stored['/org/site/c.json'] = '["Repaired"]';
  assert.match(await app.revert(), /^Reverted 2\/3 files. Skipped 1 files that changed since the scan.*: c.json.$/);
  assert.deepEqual(Object.values(stored), ['["Before"]', '["Before"]', '["Repaired"]']);
  app.results[1].selected = false;
  assert.match(await app.revert(), /^Successfully reverted 1 files/);
  assert.deepEqual(Object.values(stored), ['["Before"]', '["Before"]', '["Repaired"]']);
  assert.equal(app.results[0].originalContent, '', 'Replace leaves JSON files alone');
});
