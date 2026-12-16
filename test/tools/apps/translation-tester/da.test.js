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
import { addDnt } from '../../../../tools/localization-core/translate/dnt/dnt.js';
import samples, { buildDntConfig } from '../../../../tools/apps/translation-tester/samples.js';
import {
  checkSetup, readOrgConfig, applySetup, samplesPlan, dntPlan, effectiveDntConfig, copySources,
  sourcePath, sourceRoot, copyPath, targetLocations,
} from '../../../../tools/apps/translation-tester/da.js';
import createSource from '../../../../tools/apps/translation-tester/source.js';
import { hintFor, DA_ACCESS_HINT } from '../../../../tools/apps/translation-tester/hints.js';
import { ROOT } from '../../../../tools/apps/translation-tester/util.js';

function fakeDa(initial = {}, {
  backend = 'helix5', org = {}, failRead, failWrite,
} = {}) {
  const store = new Map(Object.entries(initial));
  const calls = [];
  const source = {
    backend: async () => (backend.code ? { error: backend } : { backend }),
    read: async (o, s, path) => {
      calls.push(['read', path]);
      if (failRead) return { error: { code: 'da-error', status: failRead, message: 'x' } };
      return { text: store.has(path) ? store.get(path) : null };
    },
    write: async (o, s, path, content, type) => {
      calls.push(['write', path, type]);
      if (failWrite) return { error: { code: 'da-error', status: failWrite, message: 'x' } };
      store.set(path, content);
      return { ok: true, status: 201 };
    },
  };
  const orgConfig = async () => {
    calls.push(['org']);
    return org.text === undefined ? { status: org.status ?? 404 } : { status: 200, text: org.text };
  };
  return {
    store, calls, source, orgConfig,
  };
}

const base = { org: 'o', site: 's' };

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
const checkArgs = (da) => ({
  ...base, source: da.source, orgConfig: da.orgConfig, samples,
});

test('checkSetup checks only the two samples and both DNT configs', async () => {
  const da = fakeDa({ [sourcePath('page.html')]: 'x', [sourcePath('own.html')]: 'y' });
  const check = await checkSetup(checkArgs(da));
  assert.equal(check.backend, 'helix5');
  assert.deepEqual(
    check.files.map((f) => [f.file, f.state]),
    [['page.html', 'found'], ['data.json', 'missing']],
  );
  assert.deepEqual(check.dnt.map((d) => d.state), ['missing', 'missing']);
});

test('checkSetup reads the org config on Helix 5 and summarizes sheets', async () => {
  const names = ['dnt-content-rules', 'dnt-sheet-rules'];
  const da = fakeDa({}, { org: { text: dntSheet(names) } });
  const check = await checkSetup(checkArgs(da));
  assert.deepEqual(check.dnt.map((d) => d.state), ['missing', 'found']);
  assert.deepEqual(check.dnt[1].sheets, [
    { name: 'dnt-content-rules', rows: 2 }, { name: 'dnt-sheet-rules', rows: 2 },
  ]);
  assert.deepEqual(effectiveDntConfig(check), JSON.parse(dntSheet(names)));
});

test('checkSetup skips the org config on Helix 6', async () => {
  const da = fakeDa({ [SITE_DNT]: dntSheet() }, { backend: 'helix6', org: { text: dntSheet(['x']) } });
  const check = await checkSetup(checkArgs(da));
  assert.equal(check.backend, 'helix6');
  assert.deepEqual(check.dnt.map((d) => [d.scope, d.state]), [['site', 'found'], ['org', 'unavailable']]);
  assert.equal(da.calls.some(([k]) => k === 'org'), false);
  const none = fakeDa({}, { backend: 'helix6' });
  const plan = dntPlan({ check: await checkSetup(checkArgs(none)) });
  assert.equal(plan.at(-1).path, SITE_DNT);
});

test('checkSetup stops with backend-unknown', async () => {
  const da = fakeDa({}, { backend: { code: 'backend-unknown', message: 'ping' } });
  const check = await checkSetup(checkArgs(da));
  assert.equal(check.error.code, 'backend-unknown');
  assert.equal(da.calls.length, 0);
  assert.match(hintFor('backend-unknown'), /Helix 5 or Helix 6/);
});

test('checkSetup prefers the site config and flags unreadable responses', async () => {
  const da = fakeDa({ [SITE_DNT]: dntSheet() }, { org: { text: dntSheet(['other']) } });
  const check = await checkSetup(checkArgs(da));
  assert.equal(Object.keys(effectiveDntConfig(check))[0], 'dnt-content-rules');
  const broken = await checkSetup(checkArgs(fakeDa({}, { failRead: 500 })));
  assert.equal(broken.files[0].state, 'error');
  assert.equal(broken.files[0].status, 500);
  assert.equal(broken.dnt[0].state, 'error');
  assert.deepEqual(effectiveDntConfig(broken), {});
  const offline = { ...da.source, read: async () => { throw new Error('offline'); } };
  const thrown = await checkSetup({ ...checkArgs(da), source: offline });
  assert.equal(thrown.files[0].message, 'offline');
  const orgDown = await checkSetup({ ...checkArgs(da), orgConfig: async () => ({ status: 500 }) });
  assert.equal(orgDown.dnt[1].state, 'error');
});

test('samplesPlan lists only the missing samples and never the DNT config', async () => {
  const da = fakeDa({ [sourcePath('page.html')]: 'mine' });
  const plan = samplesPlan({ check: await checkSetup(checkArgs(da)), samples });
  assert.deepEqual(plan.map((p) => p.path), [sourcePath('data.json')]);
  const broken = await checkSetup(checkArgs(fakeDa({}, { failRead: 500 })));
  assert.deepEqual(samplesPlan({ check: broken, samples }), []);
});

test('dntPlan creates only the site DNT config and only when no config exists', async () => {
  const plan = dntPlan({ check: await checkSetup(checkArgs(fakeDa())) });
  assert.deepEqual(plan.map((p) => p.path), [SITE_DNT]);
  assert.deepEqual(JSON.parse(plan[0].content), buildDntConfig());
  const orgOnly = fakeDa({}, { org: { text: dntSheet() } });
  assert.deepEqual(dntPlan({ check: await checkSetup(checkArgs(orgOnly)) }), []);
  const siteOnly = fakeDa({ [SITE_DNT]: dntSheet() });
  assert.deepEqual(dntPlan({ check: await checkSetup(checkArgs(siteOnly)) }), []);
  const h6 = fakeDa({}, { backend: 'helix6' });
  assert.equal(dntPlan({ check: await checkSetup(checkArgs(h6)) }).length, 1);
  const broken = await checkSetup(checkArgs(fakeDa({}, { failRead: 500 })));
  assert.deepEqual(dntPlan({ check: broken }), []);
});

test('applySetup creates only what is missing, never overwrites and passes file types', async () => {
  const da = fakeDa();
  const check = await checkSetup(checkArgs(da));
  const plan = [...samplesPlan({ check, samples }), ...dntPlan({ check })];
  da.store.set(sourcePath('page.html'), 'created meanwhile');
  da.calls.length = 0;
  const res = await applySetup({ ...base, source: da.source, plan });
  assert.deepEqual(res.skipped, [sourcePath('page.html')]);
  assert.deepEqual(res.created, [sourcePath('data.json'), SITE_DNT]);
  assert.equal(da.store.get(sourcePath('page.html')), 'created meanwhile');
  assert.equal(da.store.get(sourcePath('data.json')), samples['data.json']);
  assert.deepEqual(JSON.parse(da.store.get(SITE_DNT)), buildDntConfig());
  assert.deepEqual(da.calls.filter(([k]) => k === 'write'), [
    ['write', sourcePath('data.json'), 'json'], ['write', SITE_DNT, 'json'],
  ]);
});

test('sample creation writes html with the html file type', async () => {
  const da = fakeDa();
  await applySetup({ ...base, source: da.source, plan: [{ path: sourcePath('page.html'), content: 'p' }] });
  assert.deepEqual(da.calls.at(-1), ['write', sourcePath('page.html'), 'html']);
});

test('applySetup stops on a read or write error', async () => {
  const plan = [{ path: '/a.html', content: 'x' }];
  const failing = await applySetup({ ...base, source: fakeDa({}, { failRead: 500 }).source, plan });
  assert.equal(failing.error.code, 'da-error');
  assert.equal(failing.error.status, 500);
  const res = await applySetup({ ...base, source: fakeDa({}, { failWrite: 403 }).source, plan });
  assert.match(res.error.message, /\/a\.html \(403\)/);
  assert.equal(hintFor('da-error', res.error.status), DA_ACCESS_HINT);
  assert.equal(hintFor('da-error', 500), 'Check the org, site and path, and your DA access.');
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
    ...base, source: da.source, files: ['page.html'], connectorId: 'vendor', sourceLang: 'en',
  });
  assert.equal(res.error.code, 'setup-required');
  assert.match(res.error.message, /page\.html/);
  assert.equal(da.calls.some(([k]) => k === 'write'), false);
  assert.match(hintFor('setup-required'), /Press Run/);
});

test('copySources copies into the connector source language folder and overwrites', async () => {
  const da = fakeDa({
    [sourcePath('page.html')]: 'new',
    [sourcePath('data.json')]: '{}',
    [copyPath('vendor', 'en', 'page.html')]: 'old',
  });
  const res = await copySources({
    ...base, source: da.source, files: ['page.html', 'data.json'], connectorId: 'vendor', sourceLang: 'en',
  });
  assert.deepEqual(res.paths, [`${ROOT}/vendor/en/page.html`, `${ROOT}/vendor/en/data.json`]);
  assert.equal(res.sourceRoot, `${ROOT}/vendor/en`);
  assert.equal(da.store.get(copyPath('vendor', 'en', 'page.html')), 'new');
  assert.deepEqual(da.calls.filter(([k]) => k === 'write'), [
    ['write', copyPath('vendor', 'en', 'page.html'), 'html'],
    ['write', copyPath('vendor', 'en', 'data.json'), 'json'],
  ]);
});

test('copySources errors when the source cannot be read', async () => {
  const res = await copySources({
    ...base, source: fakeDa({}, { failRead: 500 }).source, files: ['page.html'], connectorId: 'vendor', sourceLang: 'en',
  });
  assert.equal(res.error.code, 'da-error');
  assert.match(res.error.message, /500/);
});

test('readOrgConfig reads the org path through the authenticated fetch', async () => {
  const urls = [];
  const fetch = async (url) => { urls.push(url); return new Response('{}'); };
  assert.deepEqual(await readOrgConfig({ fetch, org: 'o' }), { status: 200, text: '{}' });
  assert.deepEqual(urls, ['https://admin.da.live/source/o/.da/translate.json']);
  const missing = await readOrgConfig({ fetch: async () => new Response('', { status: 404 }), org: 'o' });
  assert.deepEqual(missing, { status: 404 });
});

const ping = (hlx6) => async () => new Response('', {
  status: 200, headers: hlx6 ? { 'x-api-upgrade-available': 'true' } : {},
});

test('Setup and copies reach the Source Bus through the app source on Helix 6', async () => {
  const store = new Map();
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push([init.method ?? 'GET', url, init.headers?.['Content-Type']]);
    const path = url.replace('https://api.aem.live/o/sites/h6/source', '');
    if (init.method === 'POST') { store.set(path, init.body); return new Response('', { status: 201 }); }
    return store.has(path) ? new Response(store.get(path)) : new Response('', { status: 404 });
  };
  const source = createSource({ fetch, publicFetch: ping(true) });
  const site = { org: 'o', site: 'h6' };
  const check = await checkSetup({
    ...site, source, orgConfig: async () => assert.fail('org'), samples,
  });
  assert.equal(check.backend, 'helix6');
  const plan = [...samplesPlan({ check, samples }), ...dntPlan({ check })];
  const applied = await applySetup({ ...site, source, plan });
  assert.equal(applied.created.length, 3);
  const copy = await copySources({
    ...site, source, files: ['page.html', 'data.json'], connectorId: 'v', sourceLang: 'en',
  });
  assert.equal(copy.paths.length, 2);
  const posts = calls.filter(([m]) => m === 'POST');
  assert.ok(posts.every(([, url]) => url.startsWith('https://api.aem.live/o/sites/h6/source/')));
  assert.deepEqual(posts.map(([, , type]) => type), [
    'text/html', 'application/json', 'application/json', 'text/html', 'application/json',
  ]);
  assert.equal(store.get(copyPath('v', 'en', 'page.html')), samples['page.html']);
});

test('the app source writes Helix 5 files as multipart data and reads 404 as missing', async () => {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push([init.method ?? 'GET', url, init.body]);
    return new Response('', { status: init.method === 'PUT' ? 201 : 404 });
  };
  const source = createSource({ fetch, publicFetch: ping(false) });
  assert.deepEqual(await source.backend('o', 'h5'), { backend: 'helix5' });
  assert.deepEqual(await source.read('o', 'h5', '/a.html'), { text: null });
  assert.deepEqual(await source.write('o', 'h5', '/a.json', '{}', 'json'), { ok: true, status: 201 });
  assert.equal(calls[1][1], 'https://admin.da.live/source/o/h5/a.json');
  assert.equal(calls[1][0], 'PUT');
  assert.equal(await calls[1][2].get('data').text(), '{}');
  const denied = createSource({ fetch: async () => new Response('', { status: 403 }), publicFetch: ping(false) });
  assert.equal((await denied.read('o', 'h5', '/a.html')).error.status, 403);
  const offline = createSource({ fetch, publicFetch: async () => new Response('', { status: 500 }) });
  assert.equal((await offline.read('o', 'down', '/a.html')).error.code, 'backend-unknown');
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

test('targetLocations are the language folders the job writes to', () => {
  assert.deepEqual(targetLocations('sample', ['de', 'fr']), [`${ROOT}/sample/de`, `${ROOT}/sample/fr`]);
  assert.deepEqual(targetLocations('sample', []), []);
});
