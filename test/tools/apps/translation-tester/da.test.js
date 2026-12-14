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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { addDnt } from '../../../../tools/translation-core/dnt/dnt.js';
import samples from '../../../../tools/apps/translation-tester/samples.js';
import {
  ensureSamples, copySources, sourcePath, sourceRoot, copyPath,
} from '../../../../tools/apps/translation-tester/da.js';
import { ROOT } from '../../../../tools/apps/translation-tester/util.js';

function fakeDa(initial = {}) {
  const store = new Map(Object.entries(initial));
  const calls = [];
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace('/source/o/s', '');
    calls.push([init.method ?? 'GET', path]);
    if (init.method === 'PUT') {
      store.set(path, await init.body.get('data').text());
      return new Response('', { status: 201 });
    }
    return store.has(path) ? new Response(store.get(path)) : new Response('', { status: 404 });
  };
  return { store, calls, fetch };
}

const base = { org: 'o', site: 's' };

test('path building', () => {
  assert.equal(sourcePath('page.html'), `${ROOT}/source/page.html`);
  assert.equal(sourceRoot('vendor', 'en'), `${ROOT}/vendor/en`);
  assert.equal(copyPath('vendor', 'en', 'a/b.json'), `${ROOT}/vendor/en/a/b.json`);
});

test('ensureSamples creates missing samples and never overwrites', async () => {
  const da = fakeDa({ [sourcePath('page.html')]: 'mine' });
  const logs = [];
  const res = await ensureSamples({
    ...base, fetch: da.fetch, files: ['page.html', 'data.json'], samples, log: (k, d) => logs.push([k, d]),
  });
  assert.equal(res.ok, true);
  assert.equal(da.store.get(sourcePath('page.html')), 'mine');
  assert.equal(da.store.get(sourcePath('data.json')), samples['data.json']);
  assert.deepEqual(da.calls.filter(([m]) => m === 'PUT'), [['PUT', sourcePath('data.json')]]);
  assert.deepEqual(logs.map(([, d]) => d.action), ['exists', 'created']);
});

test('ensureSamples errors for a missing file that is not built in', async () => {
  const da = fakeDa();
  const res = await ensureSamples({
    ...base, fetch: da.fetch, files: ['custom.html'], samples,
  });
  assert.equal(res.error.code, 'da-error');
  assert.match(res.error.message, /custom\.html/);
  assert.equal(da.calls.some(([m]) => m === 'PUT'), false);
});

test('copySources copies into the connector source language folder and overwrites', async () => {
  const da = fakeDa({
    [sourcePath('page.html')]: 'new',
    [copyPath('vendor', 'en', 'page.html')]: 'old',
  });
  const res = await copySources({
    ...base, fetch: da.fetch, files: ['page.html'], connectorId: 'vendor', sourceLang: 'en',
  });
  assert.deepEqual(res, { paths: [`${ROOT}/vendor/en/page.html`], sourceRoot: `${ROOT}/vendor/en` });
  assert.equal(da.store.get(copyPath('vendor', 'en', 'page.html')), 'new');
});

test('copySources errors when the source cannot be read', async () => {
  const da = fakeDa();
  const res = await copySources({
    ...base, fetch: da.fetch, files: ['page.html'], connectorId: 'vendor', sourceLang: 'en',
  });
  assert.match(res.error.message, /404/);
});

test('built-in data sample is a three row sheet', () => {
  const sheet = JSON.parse(samples['data.json']);
  assert.equal(sheet[':type'], 'sheet');
  assert.equal(sheet.data.length, 3);
});

test('built-in page gets translate="no" on code and token through the core DNT', async () => {
  const config = { 'dnt-content-rules': { data: [{ content: '{{product-name}}' }] } };
  const out = await addDnt(samples['page.html'], config, { fileType: 'html', DOMParser });
  const document = new DOMParser().parseFromString(out, 'text/html');
  assert.equal(document.querySelector('code').getAttribute('translate'), 'no');
  assert.equal(document.querySelector('span.dnt-text').textContent, '{{product-name}}');
  assert.equal(document.querySelector('span.dnt-text').getAttribute('translate'), 'no');
  assert.ok(document.querySelector('main > div > .metadata'));
  assert.equal(document.querySelector('.da-metadata'), null);
  assert.ok(document.querySelector('span.icon-adobe'));
  assert.ok(document.querySelector('a[href="/drafts/translation-tester/other"]'));
});
