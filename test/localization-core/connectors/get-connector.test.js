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
import { readFile } from 'node:fs/promises';
import { DOMParser } from 'linkedom';
import createLocalizationCore from '../../../tools/localization-core/index.js';
import { connectorBase } from '../../../tools/localization-core/connectors/load.js';
import { fakeTime, json, setup } from '../helpers.js';

const FIXTURES = new URL('../fixtures/', import.meta.url);
const JSDELIVR = 'https://cdn.jsdelivr.net/npm/@adobe/aem-translation-connector-vendor@1.0.0/dist/';

async function sha384(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-384', bytes));
  return `sha384-${btoa(String.fromCharCode(...digest))}`;
}

async function bundle({ manifestPatch = {}, code } = {}) {
  const js = code ?? await readFile(new URL('connector.js', FIXTURES), 'utf8');
  const integrity = await sha384(new TextEncoder().encode(js));
  const manifest = { ...JSON.parse(await readFile(new URL('connector.json', FIXTURES), 'utf8')), integrity, ...manifestPatch };
  return { js, manifest, integrity };
}

function make({ files = {}, entries = {}, deps = {} } = {}) {
  const seen = [];
  const lists = [];
  const time = fakeTime();
  const core = createLocalizationCore({
    ...time,
    org: 'o',
    fetch: async () => new Response('', { status: 404 }),
    publicFetch: async (url, init) => {
      seen.push([url, init?.cache]);
      const name = url.split('/').pop();
      return name in files ? new Response(files[name]) : new Response('', { status: 404 });
    },
    importText: async (text) => ({ default: Object.fromEntries(['languages', 'submit', 'status', 'fetch'].map((m) => [m, () => text])) }),
    gateway: {
      egress: async () => ({}),
      connectors: async () => {
        lists.push(1);
        return { connectors: entries };
      },
    },
    dom: { DOMParser },
    ...deps,
  });
  return {
    core, seen, lists, time,
  };
}

test('construction throws without an org, a fetch or a DOMParser', () => {
  const fetch = async () => new Response('');
  const dom = { DOMParser };
  assert.throws(() => createLocalizationCore({ fetch, dom }), /org/);
  assert.throws(() => createLocalizationCore({ org: 'o', dom }), /fetch/);
  assert.throws(() => createLocalizationCore({ org: 'o', fetch }), /DOMParser/);
  assert.equal(typeof createLocalizationCore({ org: 'o', fetch, dom }).getConnector, 'function');
});

test('connectorBase uses the url folder or the exact jsDelivr version', () => {
  assert.equal(connectorBase('x', { version: '1', url: 'http://localhost:3000' }), 'http://localhost:3000/');
  assert.equal(
    connectorBase('smartling', { version: '1.2.3', integrity: 'sha384-a' }),
    'https://cdn.jsdelivr.net/npm/@adobe/aem-translation-connector-smartling@1.2.3/dist/',
  );
});

test('getConnector checks a jsDelivr bundle against the allow-list integrity', async () => {
  const { js, manifest, integrity } = await bundle();
  const files = { 'connector.json': JSON.stringify(manifest), 'connector.js': js };
  const entries = { vendor: { version: '1.0.0', integrity } };
  const { core, seen } = make({ files, entries });
  const res = await core.getConnector({ site: 's', connector: 'vendor' });
  assert.equal(res.ok, true);
  assert.equal(res.connector.id, 'vendor');
  assert.equal(res.connector.version, '1.0.0');
  assert.equal(res.connector.manifest.name, 'Vendor');
  assert.deepEqual(seen[0], [`${JSDELIVR}connector.json`, undefined]);
  const tampered = await make({ files: { ...files, 'connector.js': `${js};` }, entries })
    .core.getConnector({ site: 's', connector: 'vendor' });
  assert.deepEqual([tampered.ok, tampered.error.code], [false, 'integrity-mismatch']);
  const stale = await make({ files: { ...files, 'connector.json': JSON.stringify({ ...manifest, integrity: 'sha384-other' }) }, entries })
    .core.getConnector({ site: 's', connector: 'vendor' });
  assert.equal(stale.error.code, 'integrity-mismatch');
});

test('getConnector keeps the allow list for 5 minutes and checked bundles per version', async () => {
  const { js, manifest, integrity } = await bundle();
  const files = { 'connector.json': JSON.stringify(manifest), 'connector.js': js };
  const {
    core, seen, lists, time,
  } = make({ files, entries: { vendor: { version: '1.0.0', integrity } } });
  await core.getConnector({ site: 's', connector: 'vendor' });
  await core.getConnector({ site: 't', connector: 'vendor' });
  assert.deepEqual([lists.length, seen.length], [1, 2]);
  await time.sleep(5 * 60 * 1000);
  await core.getConnector({ site: 's', connector: 'vendor' });
  assert.deepEqual([lists.length, seen.length], [2, 2]);
});

test('getConnector loads a url entry without the browser cache every time in dev mode', async () => {
  const { js, manifest } = await bundle();
  const files = { 'connector.json': JSON.stringify(manifest), 'connector.js': js };
  const entries = { vendor: { version: '1.0.0', url: 'http://localhost:3000/' }, other: { version: '1.0.0', url: 'http://localhost:3000/' } };
  const { core, seen } = make({ files, entries, deps: { dev: true } });
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).ok, true);
  await core.getConnector({ site: 's', connector: 'vendor' });
  assert.deepEqual(seen.slice(0, 2), [['http://localhost:3000/connector.json', 'no-store'], ['http://localhost:3000/connector.js', 'no-store']]);
  assert.equal(seen.length, 4);
  const other = await core.getConnector({ site: 's', connector: 'other' });
  assert.match(other.error.message, /connector id vendor/);
  const gone = await make({ files: { 'connector.json': files['connector.json'] }, entries, deps: { dev: true } })
    .core.getConnector({ site: 's', connector: 'vendor' });
  assert.equal(gone.error.code, 'not-found');
});

test('getConnector refuses url entries outside dev mode without fetching them', async () => {
  const { core, seen } = make({ entries: { vendor: { version: '1.0.0', url: 'http://localhost:3000/' } } });
  const res = await core.getConnector({ site: 's', connector: 'vendor' });
  assert.deepEqual([res.ok, res.error.code], [false, 'dev-only']);
  assert.equal(seen.length, 0);
});

test('getConnector reads the allow list on every load in dev mode', async () => {
  const { js, manifest, integrity } = await bundle();
  const files = { 'connector.json': JSON.stringify(manifest), 'connector.js': js };
  const { core, seen, lists } = make({ files, entries: { vendor: { version: '1.0.0', integrity } }, deps: { dev: true } });
  await core.getConnector({ site: 's', connector: 'vendor' });
  await core.getConnector({ site: 's', connector: 'vendor' });
  assert.deepEqual([lists.length, seen.length], [2, 2]);
});

test('getConnector refuses connectors the gateway does not allow and bad entries', async () => {
  const { core } = make({ entries: { bad: { version: '1.0.0' } } });
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).error.code, 'not-allowed');
  assert.equal((await core.getConnector({ site: 's', connector: 'toString' })).error.code, 'not-allowed');
  assert.equal((await core.getConnector({ site: 's', connector: 'bad' })).error.code, 'invalid-connector');
  assert.equal((await core.getConnector({ connector: 'vendor' })).error.code, 'invalid-input');
  assert.equal((await core.getConnector({ site: 's' })).error.code, 'invalid-input');
});

test('getConnector reports a gateway error and loads again after it', async () => {
  let fail = true;
  const { js, manifest, integrity } = await bundle();
  const { core } = make({
    files: { 'connector.json': JSON.stringify(manifest), 'connector.js': js },
    deps: {
      gateway: {
        egress: async () => ({}),
        connectors: async () => (fail
          ? { error: { code: 'gateway-unreachable', message: 'down' } }
          : { connectors: { vendor: { version: '1.0.0', integrity } } }),
      },
    },
  });
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).error.code, 'gateway-unreachable');
  fail = false;
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).ok, true);
});

test('getConnector checks a bundle again when the allow list changes its integrity', async () => {
  const first = await bundle();
  const second = await bundle({ code: 'export default { languages() {}, submit() {}, status() {}, fetch() {} };' });
  const files = { 'connector.json': JSON.stringify(first.manifest), 'connector.js': first.js };
  let { integrity } = first;
  const { core, time } = make({
    files,
    deps: {
      gateway: {
        egress: async () => ({}),
        connectors: async () => ({ connectors: { vendor: { version: '1.0.0', integrity } } }),
      },
    },
  });
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).ok, true);
  integrity = second.integrity;
  await time.sleep(5 * 60 * 1000);
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).error.code, 'integrity-mismatch');
});

test('getConnector turns a thrown or malformed allow list into a result and retries', async () => {
  const { js, manifest, integrity } = await bundle();
  let answer = () => { throw new Error('boom'); };
  const { core } = make({
    files: { 'connector.json': JSON.stringify(manifest), 'connector.js': js },
    deps: { gateway: { egress: async () => ({}), connectors: async () => answer() } },
  });
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).error.code, 'gateway-error');
  const nothing = null;
  answer = () => Promise.reject(nothing);
  const rejected = await core.getConnector({ site: 's', connector: 'vendor' });
  assert.deepEqual([rejected.error.code, rejected.error.message], ['gateway-error', 'could not read the connector allow list: null']);
  answer = () => ({});
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).error.code, 'gateway-error');
  answer = () => ({ connectors: { vendor: { version: '1.0.0', integrity } } });
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).ok, true);
});

test('getConnector needs a gateway', async () => {
  const core = createLocalizationCore({ org: 'o', fetch: async () => new Response(''), dom: { DOMParser } });
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).error.code, 'no-gateway');
});

test('getConnector imports checked bundles through a data: URL by default', async () => {
  const { js, manifest, integrity } = await bundle({ code: 'export default { languages() {}, submit() {}, status() {}, fetch() {} };' });
  const core = createLocalizationCore({
    org: 'o',
    fetch: async () => new Response(''),
    publicFetch: async (url) => new Response(url.endsWith('.json') ? JSON.stringify(manifest) : js),
    gateway: { egress: async () => ({}), connectors: async () => ({ connectors: { vendor: { version: '1.0.0', integrity } } }) },
    dom: { DOMParser },
  });
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).ok, true);
});

test('loadConnector supplies the bundle instead of the allow list and is checked', async () => {
  const manifest = JSON.parse(await readFile(new URL('connector.json', FIXTURES), 'utf8'));
  const module = { languages() {}, submit() {}, status() {} };
  const calls = [];
  const loadConnector = async (args) => {
    calls.push(args);
    return { manifest, module: { ...module, fetch() {} } };
  };
  const { core, lists } = make({ deps: { loadConnector } });
  assert.equal((await core.getConnector({ site: 's', connector: 'vendor' })).ok, true);
  assert.deepEqual(calls, [{ org: 'o', site: 's', id: 'vendor' }]);
  assert.equal(lists.length, 0);
  const missing = make({ deps: { loadConnector: async () => ({ manifest, module }) } });
  assert.match((await missing.core.getConnector({ site: 's', connector: 'vendor' })).error.message, /fetch/);
  const thrown = make({ deps: { loadConnector: async () => { throw new Error('nope'); } } });
  assert.equal((await thrown.core.getConnector({ site: 's', connector: 'vendor' })).error.code, 'not-found');
  const other = await make({ deps: { loadConnector } }).core.getConnector({ site: 's', connector: 'other' });
  assert.equal(other.error.code, 'invalid-connector');
});

test('getLanguages calls the connector with the bound site and options', async () => {
  const env = setup({ vendor: () => json({ pairs: [{ source: 'en', targets: ['de'] }] }) });
  let seen;
  const fixture = setup({ module: { languages: (input) => { seen = input; return { pairs: 'any' }; } } });
  const { connector } = await fixture.core.getConnector({ site: 's', connector: 'vendor', options: { k: 1 } });
  assert.deepEqual(await connector.getLanguages(), { ok: true, languages: 'any' });
  assert.deepEqual(seen, { options: { k: 1 }, site: { org: 'o', site: 's' } });
  const real = await env.core.getConnector({ site: 's', connector: 'vendor' });
  assert.deepEqual(await real.connector.getLanguages(), { ok: true, languages: [{ source: 'en', targets: ['de'] }] });
  assert.deepEqual(env.egressCalls[0].scope, { org: 'o', site: 's', locations: [] });
  assert.deepEqual(env.egressCalls[0].connector, { id: 'vendor', version: '1.0.0' });
});

test('getLanguages returns connector errors as results', async () => {
  const env = setup({ module: { languages: () => ({ error: { code: 'vendor-sign-in-required', message: 'sign in' } }) } });
  const { connector } = await env.core.getConnector({ site: 's', connector: 'vendor' });
  assert.deepEqual(await connector.getLanguages(), { ok: false, error: { code: 'vendor-sign-in-required', message: 'sign in' } });
});

test('getChoices passes the field, scope and options to the connector', async () => {
  let seen;
  const choices = (input) => {
    seen = input;
    return { items: [{ value: 'p1', label: 'Project 1' }], incomplete: true };
  };
  const env = setup({ module: { choices } });
  const { connector } = await env.core.getConnector({ site: 's', connector: 'vendor', options: { a: 1 } });
  const res = await connector.getChoices({ submitOptions: { b: 2 }, scope: 'submit', field: 'projectId' });
  assert.deepEqual(res, { ok: true, choices: [{ value: 'p1', label: 'Project 1' }], incomplete: true });
  assert.deepEqual(seen, {
    options: { a: 1 }, submitOptions: { b: 2 }, scope: 'submit', field: 'projectId', site: { org: 'o', site: 's' },
  });
});

test('getChoices is unsupported without the method and rejects non-array items', async () => {
  const plain = await setup().core.getConnector({ site: 's', connector: 'vendor' });
  assert.equal((await plain.connector.getChoices({ scope: 'site', field: 'x' })).error.code, 'unsupported-message');
  const bad = await setup({ module: { choices: () => ({ items: {} }) } }).core.getConnector({ site: 's', connector: 'vendor' });
  assert.equal((await bad.connector.getChoices({ scope: 'site', field: 'x' })).error.code, 'vendor-error');
});

test('thrown values that are not errors become results', async () => {
  const missing = undefined;
  const thrown = make({ deps: { loadConnector: async () => { throw missing; } } });
  const res = await thrown.core.getConnector({ site: 's', connector: 'vendor' });
  assert.deepEqual([res.error.code, res.error.message], ['not-found', 'could not load connector vendor: undefined']);
  const nothing = null;
  const choices = () => { throw nothing; };
  const env = setup({ module: { choices } });
  const { connector } = await env.core.getConnector({ site: 's', connector: 'vendor' });
  assert.equal((await connector.getChoices({ scope: 'site', field: 'x' })).error.message, 'connector choices threw: null');
});
