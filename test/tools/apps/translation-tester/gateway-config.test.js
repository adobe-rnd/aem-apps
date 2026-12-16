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
import {
  TRANSLATION_CONFIG, LOCATIONS_CONFIG, sheetRows, withRows, useSite, normalizePath,
  resolveConfigSite, locationRows, planConfig, ensureGatewayConfig,
  credentialId, withCredential, saveCredential, removeCredential, credentialStatus,
  missingCredentials,
} from '../../../../tools/apps/translation-tester/gateway-config.js';
import { ROOT } from '../../../../tools/apps/translation-tester/util.js';

function fakeDa(initial = {}, { failWrite } = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const writes = [];
  const source = {
    read: async (o, s, path) => ({ text: store.get(`${s}${path}`) ?? null }),
    write: async (o, s, path, content, type) => {
      if (failWrite) return { error: { code: 'da-error', status: failWrite, message: 'x' } };
      writes.push([`${s}${path}`, type]);
      store.set(`${s}${path}`, content);
      return { ok: true, status: 201 };
    },
  };
  const json = (key) => JSON.parse(store.get(key));
  return {
    store, writes, source, json,
  };
}

const multi = (sheets) => ({
  ...Object.fromEntries(Object.entries(sheets).map(([name, data]) => [name, {
    total: data.length, limit: data.length, offset: 0, data,
  }])),
  ':names': Object.keys(sheets),
  ':version': 3,
  ':type': 'multi-sheet',
});

const args = {
  org: 'o', site: 's', connectorId: 'sample', sourceLang: 'en', targets: ['de', 'fr'],
};

test('sheetRows reads multi-sheets and a single sheet by its name', () => {
  assert.deepEqual(sheetRows(multi({ connectors: [{ id: 'a' }] }), 'connectors'), [{ id: 'a' }]);
  assert.deepEqual(sheetRows({ ':type': 'sheet', data: [{ id: 'a' }] }, 'data'), [{ id: 'a' }]);
  assert.deepEqual(sheetRows({ ':type': 'sheet', data: [{ id: 'a' }] }, 'connectors'), []);
  assert.deepEqual(sheetRows(null, 'connectors'), []);
});

test('withRows adds a sheet and keeps the other sheets, or converts a single sheet', () => {
  const next = withRows(multi({ credentials: [{ id: 'c' }] }), 'connectors', [{ id: 'a' }]);
  assert.deepEqual(next[':names'], ['credentials', 'connectors']);
  assert.deepEqual(next.credentials.data, [{ id: 'c' }]);
  assert.equal(next.connectors.total, 1);
  const created = withRows(null, 'connectors', [{ id: 'a' }]);
  assert.deepEqual(created, multi({ connectors: [{ id: 'a' }] }));
  const single = withRows({
    ':type': 'sheet', ':sheetname': 'use', data: [{ site: 'x' }], total: 1,
  }, 'connectors', []);
  assert.deepEqual(single[':names'], ['use', 'connectors']);
  assert.deepEqual(single.use.data, [{ site: 'x' }]);
});

test('useSite and normalizePath', () => {
  assert.equal(useSite(multi({ use: [{ site: ' base ' }] })), 'base');
  assert.equal(useSite(multi({ connectors: [] })), null);
  assert.equal(normalizePath('/a/b/'), '/a/b');
  assert.equal(normalizePath(''), '/');
});

test('locationRows maps each target folder to the source folder', () => {
  assert.deepEqual(locationRows(args), [
    { path: `${ROOT}/sample/de`, source: `${ROOT}/sample/en` },
    { path: `${ROOT}/sample/fr`, source: `${ROOT}/sample/en` },
  ]);
});

test('ensureGatewayConfig creates both configs when they are missing', async () => {
  const da = fakeDa();
  const res = await ensureGatewayConfig({ source: da.source, ...args });
  assert.equal(res.configSite, 's');
  assert.equal(res.added.length, 3);
  assert.deepEqual(da.writes, [[`s${TRANSLATION_CONFIG}`, 'json'], [`s${LOCATIONS_CONFIG}`, 'json']]);
  assert.deepEqual(sheetRows(da.json(`s${TRANSLATION_CONFIG}`), 'connectors'), [{ id: 'sample' }]);
  assert.equal(sheetRows(da.json(`s${LOCATIONS_CONFIG}`), 'locations').length, 2);
});

test('ensureGatewayConfig only appends rows and writes nothing when all exist', async () => {
  const da = fakeDa({
    [`s${TRANSLATION_CONFIG}`]: multi({ connectors: [{ id: 'other' }], credentials: [{ connector: 'other', field: 'k', id: 'cred_x' }] }),
    [`s${LOCATIONS_CONFIG}`]: multi({ locations: [{ path: '/', source: '' }, { path: `${ROOT}/sample/de/`, source: '/custom' }] }),
  });
  const res = await ensureGatewayConfig({ source: da.source, ...args });
  assert.deepEqual(res.added, ['connectors: sample', `locations: ${ROOT}/sample/fr (source ${ROOT}/sample/en)`]);
  const translation = da.json(`s${TRANSLATION_CONFIG}`);
  assert.deepEqual(sheetRows(translation, 'connectors'), [{ id: 'other' }, { id: 'sample' }]);
  assert.deepEqual(sheetRows(translation, 'credentials'), [{ connector: 'other', field: 'k', id: 'cred_x' }]);
  const locations = sheetRows(da.json(`s${LOCATIONS_CONFIG}`), 'locations');
  assert.deepEqual(locations.slice(0, 2), [{ path: '/', source: '' }, { path: `${ROOT}/sample/de/`, source: '/custom' }]);
  da.writes.length = 0;
  const again = await ensureGatewayConfig({ source: da.source, ...args });
  assert.deepEqual(again.added, []);
  assert.deepEqual(da.writes, []);
});

test('ensureGatewayConfig lists the connector in the config of the use site', async () => {
  const da = fakeDa({
    [`s${TRANSLATION_CONFIG}`]: multi({ use: [{ site: 'base' }] }),
    [`base${TRANSLATION_CONFIG}`]: multi({ connectors: [] }),
  });
  const res = await ensureGatewayConfig({ source: da.source, ...args });
  assert.equal(res.configSite, 'base');
  assert.equal(res.use, 'base');
  assert.deepEqual(da.writes.map(([k]) => k), [`base${TRANSLATION_CONFIG}`, `s${LOCATIONS_CONFIG}`]);
  assert.deepEqual(sheetRows(da.json(`s${TRANSLATION_CONFIG}`), 'use'), [{ site: 'base' }]);
});

test('resolveConfigSite rejects a use site without config or with its own use row', async () => {
  const none = fakeDa({ [`s${TRANSLATION_CONFIG}`]: multi({ use: [{ site: 'base' }] }) });
  assert.equal((await resolveConfigSite({ source: none.source, org: 'o', site: 's' })).error.code, 'translation-config-invalid');
  const chain = fakeDa({
    [`s${TRANSLATION_CONFIG}`]: multi({ use: [{ site: 'base' }] }),
    [`base${TRANSLATION_CONFIG}`]: multi({ use: [{ site: 'other' }] }),
  });
  assert.match((await resolveConfigSite({ source: chain.source, org: 'o', site: 's' })).error.message, /another site/);
  const bad = fakeDa({ [`s${TRANSLATION_CONFIG}`]: '{' });
  assert.equal((await resolveConfigSite({ source: bad.source, org: 'o', site: 's' })).error.code, 'translation-config-invalid');
});

test('planConfig refuses a location row without a source instead of overwriting it', () => {
  const res = planConfig({
    translation: null,
    locations: multi({ locations: [{ path: `${ROOT}/sample/de`, source: '' }] }),
    connectorId: 'sample',
    wanted: locationRows(args),
  });
  assert.equal(res.error.code, 'scope-invalid');
});

test('ensureGatewayConfig reports read and write failures as da-error', async () => {
  const failing = fakeDa({}, { failWrite: 403 });
  const res = await ensureGatewayConfig({ source: failing.source, ...args });
  assert.equal(res.error.code, 'da-error');
  assert.equal(res.error.status, 403);
  const unreadable = {
    read: async () => ({ error: { status: 401, message: 'x' } }),
    write: async () => ({}),
  };
  assert.equal((await ensureGatewayConfig({ source: unreadable, ...args })).error.status, 401);
});

const answer = (res) => (res.error ? { ok: false, ...res } : { ok: true, ...res });

function fakeClient({ store = {}, del = {}, health = {} } = {}) {
  const calls = [];
  return {
    calls,
    storeCredential: async (body) => {
      calls.push(['store', body]);
      if (typeof store === 'function') return answer(store(body));
      return answer(store.error ? store : { id: 'cred_new' });
    },
    deleteCredential: async (body) => {
      calls.push(['delete', body]);
      return answer(del.error ? del : {});
    },
    credentialHealth: async (body) => {
      calls.push(['health', body]);
      return answer(health.error ? health : { connectors: health });
    },
  };
}

const cred = { connector: 'sample', field: 'apiKey' };

test('credentialId and withCredential replace or drop one row and keep the others', () => {
  const json = multi({ credentials: [{ ...cred, id: 'cred_a' }, { connector: 'x', field: 'k', id: 'cred_x' }] });
  assert.equal(credentialId(json, 'sample', 'apiKey'), 'cred_a');
  assert.equal(credentialId(json, 'sample', 'other'), null);
  const next = withCredential(json, { ...cred, id: 'cred_b' });
  assert.deepEqual(sheetRows(next, 'credentials'), [{ connector: 'x', field: 'k', id: 'cred_x' }, { ...cred, id: 'cred_b' }]);
  assert.deepEqual(sheetRows(withCredential(json, cred), 'credentials'), [{ connector: 'x', field: 'k', id: 'cred_x' }]);
});

test('saveCredential stores through the gateway with replaces and records the new id', async () => {
  const da = fakeDa({ [`s${TRANSLATION_CONFIG}`]: multi({ credentials: [{ ...cred, id: 'cred_old' }] }) });
  const client = fakeClient();
  const res = await saveCredential({
    source: da.source, client, org: 'o', site: 's', ...cred, value: 'secret',
  });
  assert.deepEqual(res, { configSite: 's', id: 'cred_new', replaced: 'cred_old' });
  assert.deepEqual(client.calls[0], ['store', {
    org: 'o', site: 's', ...cred, value: 'secret', replaces: 'cred_old',
  }]);
  assert.deepEqual(sheetRows(da.json(`s${TRANSLATION_CONFIG}`), 'credentials'), [{ ...cred, id: 'cred_new' }]);
  assert.doesNotMatch(da.store.get(`s${TRANSLATION_CONFIG}`), /secret/);
});

test('saveCredential stores again without replaces when the old id belongs to another gateway', async () => {
  const da = fakeDa({ [`s${TRANSLATION_CONFIG}`]: multi({ credentials: [{ ...cred, id: 'cred_dev' }] }) });
  const client = fakeClient({
    store: (body) => (body.replaces ? { error: { code: 'invalid-request', message: 'replaces must be…' } } : { id: 'cred_prod' }),
  });
  const res = await saveCredential({
    source: da.source, client, org: 'o', site: 's', ...cred, value: 'v',
  });
  assert.equal(res.id, 'cred_prod');
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[1][1].replaces, undefined);
});

test('saveCredential uses the use site and returns gateway errors', async () => {
  const da = fakeDa({ [`s${TRANSLATION_CONFIG}`]: multi({ use: [{ site: 'base' }] }), [`base${TRANSLATION_CONFIG}`]: multi({}) });
  const client = fakeClient();
  const res = await saveCredential({
    source: da.source, client, org: 'o', site: 's', ...cred, value: 'v',
  });
  assert.equal(res.configSite, 'base');
  assert.equal(client.calls[0][1].site, 'base');
  assert.deepEqual(da.writes.map(([k]) => k), [`base${TRANSLATION_CONFIG}`]);
  const denied = await saveCredential({
    source: fakeDa().source, client: fakeClient({ store: { error: { code: 'forbidden-config', message: 'x', status: 403 } } }), org: 'o', site: 's', ...cred, value: 'v',
  });
  assert.deepEqual(denied, { error: { code: 'forbidden-config', message: 'x', status: 403 } });
});

test('removeCredential deletes through the gateway and drops the row, also when the gateway lost it', async () => {
  const start = () => fakeDa({ [`s${TRANSLATION_CONFIG}`]: multi({ credentials: [{ ...cred, id: 'cred_a' }] }) });
  const da = start();
  const client = fakeClient();
  assert.deepEqual(await removeCredential({
    source: da.source, client, org: 'o', site: 's', ...cred,
  }), { configSite: 's', removed: true });
  assert.deepEqual(client.calls[0], ['delete', { org: 'o', site: 's', id: 'cred_a' }]);
  assert.deepEqual(sheetRows(da.json(`s${TRANSLATION_CONFIG}`), 'credentials'), []);
  const lost = start();
  const gone = fakeClient({ del: { error: { code: 'credential-not-found', message: 'x', status: 404 } } });
  assert.equal((await removeCredential({
    source: lost.source, client: gone, org: 'o', site: 's', ...cred,
  })).removed, true);
  const denied = fakeClient({ del: { error: { code: 'forbidden-config', message: 'x', status: 403 } } });
  assert.equal((await removeCredential({
    source: start().source, client: denied, org: 'o', site: 's', ...cred,
  })).error.code, 'forbidden-config');
  assert.equal((await removeCredential({
    source: fakeDa().source, client, org: 'o', site: 's', ...cred,
  })).removed, false);
});

test('credentialStatus reads the health of the config site and treats a missing config as not set', async () => {
  const da = fakeDa({ [`s${TRANSLATION_CONFIG}`]: multi({ use: [{ site: 'base' }] }), [`base${TRANSLATION_CONFIG}`]: multi({}) });
  const client = fakeClient({ health: { sample: { apiKey: { status: 'invalid' } } } });
  const res = await credentialStatus({
    source: da.source, client, org: 'o', site: 's', connector: 'sample', fields: ['apiKey', 'extra'],
  });
  assert.deepEqual(res, { configSite: 'base', fields: { apiKey: 'invalid', extra: 'not-set' } });
  assert.deepEqual(client.calls[0], ['health', { org: 'o', site: 'base' }]);
  const none = fakeClient({ health: { error: { code: 'translation-config-not-found', message: 'x', status: 404 } } });
  assert.deepEqual((await credentialStatus({
    source: fakeDa().source, client: none, org: 'o', site: 's', connector: 'sample', fields: ['apiKey'],
  })).fields, { apiKey: 'not-set' });
  assert.deepEqual(missingCredentials([{ name: 'apiKey', required: true }, { name: 'extra' }], { apiKey: 'invalid' }), ['apiKey']);
});

test('saveCredential deletes the new credential when the config write fails', async () => {
  const client = fakeClient();
  const res = await saveCredential({
    source: fakeDa({}, { failWrite: 403 }).source, client, org: 'o', site: 's', ...cred, value: 'v',
  });
  assert.equal(res.error.code, 'da-error');
  assert.deepEqual(client.calls.map(([kind]) => kind), ['store', 'delete']);
  assert.equal(client.calls[1][1].id, 'cred_new');
  const stuck = fakeClient({ del: { error: { code: 'internal-error', message: 'x' } } });
  const kept = await saveCredential({
    source: fakeDa({}, { failWrite: 403 }).source, client: stuck, org: 'o', site: 's', ...cred, value: 'v',
  });
  assert.match(kept.error.message, /cred_new is stored in the gateway/);
});
