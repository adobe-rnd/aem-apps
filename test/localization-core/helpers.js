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
import { readFile } from 'node:fs/promises';
import { DOMParser } from 'linkedom';
import createLocalizationCore from '../../tools/localization-core/index.js';

const FIXTURES = new URL('./fixtures/', import.meta.url);
export const BASE = 'https://connectors.test/vendor';

export function fakeDa(files = {}) {
  const store = new Map(Object.entries(files));
  const calls = [];
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const path = new URL(url).pathname.replace(/^\/source/, '');
    calls.push({ method, path });
    if (method === 'PUT') {
      const blob = init.body.get('data');
      store.set(path, { body: await blob.text(), type: blob.type });
      return new Response('', { status: 201 });
    }
    if (!store.has(path)) return new Response('nope', { status: 404 });
    return new Response(store.get(path).body, { status: 200 });
  };
  return { fetch, store, calls };
}

export function fakeTime() {
  let t = 0;
  return { clock: { now: () => t }, sleep: async (ms) => { t += ms; } };
}

export const fixtureManifest = async () => JSON.parse(await readFile(new URL('connector.json', FIXTURES), 'utf8'));
export const fixtureModule = async () => (await import(new URL('connector.js', FIXTURES).href)).default;

/**
 * A core for org `o` in dev mode, backed by a fake DA, a fake gateway and the fixture connector.
 * The gateway allows `vendor` as a url entry, so getConnector loads the real fixture bundle.
 * `module` and `manifest` replace parts of the fixture through `loadConnector` instead.
 */
export function setup({
  files, vendor, deps, module, manifest,
} = {}) {
  const da = fakeDa(files);
  const egressCalls = [];
  const logs = [];
  const mergeCalls = [];
  const gateway = {
    async egress(req) {
      egressCalls.push(req);
      if (vendor) return vendor(req);
      return { status: 200, headers: {}, body: '{}' };
    },
    connectors: async () => ({ connectors: { vendor: { version: '1.0.0', url: `${BASE}/` } } }),
  };
  const overrides = module || manifest ? {
    loadConnector: async () => ({
      manifest: { ...await fixtureManifest(), ...manifest },
      module: { ...await fixtureModule(), ...module },
    }),
  } : {};
  const core = createLocalizationCore({
    ...fakeTime(),
    org: 'o',
    dev: true,
    fetch: da.fetch,
    publicFetch: async (url) => {
      const name = url.slice(BASE.length + 1);
      if (url.startsWith(`${BASE}/`) && (name === 'connector.json' || name === 'connector.js')) {
        return new Response(await readFile(new URL(name, FIXTURES)), { status: 200 });
      }
      if (url.startsWith('https://admin.hlx.page/ping/')) return new Response('', { status: 200 });
      return new Response('', { status: 404 });
    },
    gateway,
    dom: { DOMParser },
    merge: {
      async applyCopy(args) {
        mergeCalls.push(args);
        return { html: args.source };
      },
    },
    log: {
      info: (...a) => logs.push(['info', ...a]),
      warn: (...a) => logs.push(['warn', ...a]),
      error: (...a) => logs.push(['error', ...a]),
    },
    ...overrides,
    ...deps,
  });
  const load = async () => {
    const m = await fixtureManifest();
    return {
      connector: {
        id: m.id, version: m.version, manifest: m, module: await fixtureModule(),
      },
    };
  };
  return {
    core, da, egressCalls, logs, mergeCalls, gateway, load,
  };
}

export const json = (obj) => ({ status: 200, headers: {}, body: JSON.stringify(obj) });
