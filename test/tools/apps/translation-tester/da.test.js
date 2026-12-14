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
import samples, { buildDntConfig } from '../../../../tools/apps/translation-tester/samples.js';
import {
  checkSetup, applySetup, setupPlan, effectiveDntConfig, copySources,
  sourcePath, sourceRoot, copyPath,
} from '../../../../tools/apps/translation-tester/da.js';
import { hintFor } from '../../../../tools/apps/translation-tester/hints.js';
import { ROOT } from '../../../../tools/apps/translation-tester/util.js';

function fakeDa(initial = {}) {
  const store = new Map(Object.entries(initial));
  const calls = [];
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace('/source/o/s', '').replace('/source/o/.da', '/../.da');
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
const serverError = async () => new Response('', { status: 500 });

test('path building', () => {
  assert.equal(sourcePath('page.html'), `${ROOT}/source/page.html`);
  assert.equal(sourceRoot('vendor', 'en'), `${ROOT}/vendor/en`);
  assert.equal(copyPath('vendor', 'en', 'a/b.json'), `${ROOT}/vendor/en/a/b.json`);
});

const sheetOf = () => ({
  total: 2, limit: 2, offset: 0, data: [{}, {}],
});
const dntSheet = (names = ['dnt-content-rules']) => JSON.stringify({
  ...Object.fromEntries(names.map((n) => [n, sheetOf()])),
  ':names': names,
  ':type': 'multi-sheet',
});
const SITE_DNT = '/.da/translate.json';
const ORG_DNT = '/../.da/translate.json';
const checkArgs = (da, files = ['page.html', 'data.json']) => ({
  ...base, fetch: da.fetch, files, samples,
});

test('checkSetup reports built-in and extra files and both DNT configs', async () => {
  const da = fakeDa({ [sourcePath('page.html')]: 'x', [sourcePath('own.html')]: 'y' });
  const check = await checkSetup(checkArgs(da, ['page.html', 'own.html', 'gone.html']));
  assert.deepEqual(
    check.files.map((f) => [f.file, f.builtIn, f.state]),
    [
      ['page.html', true, 'found'],
      ['data.json', true, 'missing'],
      ['own.html', false, 'found'],
      ['gone.html', false, 'missing'],
    ],
  );
  assert.deepEqual(check.dnt.map((d) => d.state), ['missing', 'missing']);
});

test('checkSetup reads the org config and summarizes sheets', async () => {
  const names = ['dnt-content-rules', 'dnt-sheet-rules'];
  const da = fakeDa({ [ORG_DNT]: dntSheet(names) });
  const check = await checkSetup(checkArgs(da));
  assert.deepEqual(check.dnt.map((d) => d.state), ['missing', 'found']);
  assert.deepEqual(check.dnt[1].sheets, [
    { name: 'dnt-content-rules', rows: 2 }, { name: 'dnt-sheet-rules', rows: 2 },
  ]);
  assert.deepEqual(effectiveDntConfig(check), JSON.parse(dntSheet(names)));
});

test('checkSetup prefers the site config and flags unreadable responses', async () => {
  const da = fakeDa({ [SITE_DNT]: dntSheet(), [ORG_DNT]: dntSheet(['other']) });
  const check = await checkSetup(checkArgs(da));
  assert.equal(Object.keys(effectiveDntConfig(check))[0], 'dnt-content-rules');
  const broken = await checkSetup({ ...checkArgs(da), fetch: serverError });
  assert.equal(broken.files[0].state, 'error');
  assert.equal(broken.dnt[0].state, 'error');
  assert.deepEqual(effectiveDntConfig(broken), {});
  const offline = async () => { throw new Error('offline'); };
  const thrown = await checkSetup({ ...checkArgs(da), fetch: offline });
  assert.equal(thrown.files[0].message, 'offline');
});

test('setupPlan lists missing built-ins and the DNT config only when both are missing', async () => {
  const da = fakeDa({ [sourcePath('page.html')]: 'mine' });
  const plan = setupPlan({ check: await checkSetup(checkArgs(da)), samples });
  assert.deepEqual(plan.map((p) => p.path), [sourcePath('data.json'), SITE_DNT]);
  assert.deepEqual(JSON.parse(plan[1].content), buildDntConfig());
  const orgOnly = fakeDa({ [ORG_DNT]: dntSheet() });
  const none = setupPlan({ check: await checkSetup(checkArgs(orgOnly)), samples });
  assert.deepEqual(none.map((p) => p.path), [sourcePath('page.html'), sourcePath('data.json')]);
  const broken = await checkSetup({ ...checkArgs(da), fetch: serverError });
  assert.deepEqual(setupPlan({ check: broken, samples }), []);
});

test('applySetup creates only what is missing and never overwrites', async () => {
  const da = fakeDa();
  const check = await checkSetup(checkArgs(da));
  const plan = setupPlan({ check, samples });
  da.store.set(sourcePath('page.html'), 'created meanwhile');
  const res = await applySetup({ ...base, fetch: da.fetch, plan });
  assert.deepEqual(res.skipped, [sourcePath('page.html')]);
  assert.deepEqual(res.created, [sourcePath('data.json'), SITE_DNT]);
  assert.equal(da.store.get(sourcePath('page.html')), 'created meanwhile');
  assert.equal(da.store.get(sourcePath('data.json')), samples['data.json']);
  assert.deepEqual(JSON.parse(da.store.get(SITE_DNT)), buildDntConfig());
  assert.equal(da.calls.filter(([m]) => m === 'PUT').length, 2);
});

test('applySetup stops on a read or write error', async () => {
  const plan = [{ path: '/a.html', content: 'x' }];
  const failing = await applySetup({ ...base, fetch: serverError, plan });
  assert.equal(failing.error.code, 'da-error');
  const noWrite = async (url, init = {}) => new Response('', { status: init.method === 'PUT' ? 403 : 404 });
  const res = await applySetup({ ...base, fetch: noWrite, plan });
  assert.match(res.error.message, /\/a\.html \(403\)/);
});

test('DNT config builder matches the DA multi-sheet shape', () => {
  const config = buildDntConfig();
  assert.equal(config[':type'], 'multi-sheet');
  assert.deepEqual(config[':names'], ['dnt-content-rules']);
  assert.equal(config[':version'], 3);
  assert.deepEqual(config['dnt-content-rules'], {
    total: 1, limit: 1, offset: 0, data: [{ content: '{{product-name}}' }],
  });
});

test('built DNT config protects the product name in the sample page', async () => {
  const config = JSON.parse(JSON.stringify(buildDntConfig()));
  const out = await addDnt(samples['page.html'], config, { fileType: 'html', DOMParser });
  const span = new DOMParser().parseFromString(out, 'text/html').querySelector('span.dnt-text');
  assert.equal(span.textContent, '{{product-name}}');
  assert.equal(span.getAttribute('translate'), 'no');
});

test('copySources reports a missing source as setup-required', async () => {
  const da = fakeDa();
  const res = await copySources({
    ...base, fetch: da.fetch, files: ['page.html'], connectorId: 'vendor', sourceLang: 'en',
  });
  assert.equal(res.error.code, 'setup-required');
  assert.match(res.error.message, /page\.html/);
  assert.equal(da.calls.some(([m]) => m === 'PUT'), false);
  assert.equal(hintFor('setup-required'), 'Run Setup first.');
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
  const res = await copySources({
    ...base, fetch: serverError, files: ['page.html'], connectorId: 'vendor', sourceLang: 'en',
  });
  assert.equal(res.error.code, 'da-error');
  assert.match(res.error.message, /500/);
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
