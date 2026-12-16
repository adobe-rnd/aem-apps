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
const JSDELIVR = 'https://cdn.jsdelivr.net/npm';
const NAME = /^[a-z0-9][a-z0-9-_]*$/i;
const REQUIRED_METHODS = ['languages', 'submit', 'status', 'fetch'];

function fail(code, message) {
  return { error: { code, message } };
}

/**
 * The folder that holds connector.json and connector.js for a gateway allow-list entry.
 * @param {string} id Connector id.
 * @param {{ version: string, url?: string, integrity?: string }} entry
 * @returns {string} Folder URL ending in `/`.
 */
export function connectorBase(id, entry) {
  if (entry.url) return entry.url.endsWith('/') ? entry.url : `${entry.url}/`;
  return `${JSDELIVR}/@adobe/aem-translation-connector-${id}@${entry.version}/dist/`;
}

/**
 * Checks a gateway allow-list entry: `{ version, integrity }` or `{ version, url }`.
 * @returns {null|{ error: object }}
 */
export function checkEntry(id, entry) {
  if (!NAME.test(id ?? '') || typeof entry?.version !== 'string'
    || !(typeof entry.url === 'string' || typeof entry.integrity === 'string')) {
    return fail('invalid-connector', `the gateway entry for ${id} needs a version and a url or integrity`);
  }
  return null;
}

async function sha384(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-384', bytes));
  return `sha384-${btoa(String.fromCharCode(...digest))}`;
}

const dataUrlImport = (text) => import(`data:text/javascript;charset=utf-8,${encodeURIComponent(text)}`);

/**
 * Loads a built connector bundle (connector.json + connector.js).
 * @param {object} deps Core dependencies (publicFetch, importModule, importText).
 * @param {string} baseUrl Directory URL holding the bundle.
 * @param {{ integrity?: string, fresh?: boolean }} [opts] `integrity` must match the manifest
 *   and the sha384 of connector.js; `fresh` skips the browser cache.
 * @returns {Promise<{ connector: object }|{ error: object }>}
 */
export async function loadConnector(deps, baseUrl, { integrity, fresh = false } = {}) {
  const base = String(baseUrl).replace(/\/+$/, '');
  const publicFetch = deps.publicFetch ?? ((url, init) => fetch(url, init));
  const importModule = deps.importModule ?? ((url) => import(url));
  const get = (url) => (fresh ? publicFetch(url, { cache: 'no-store' }) : publicFetch(url));
  let manifest;
  let module;
  try {
    const resp = await get(`${base}/connector.json`);
    if (!resp.ok) return fail('not-found', `connector.json returned ${resp.status}`);
    manifest = await resp.json();
  } catch (e) {
    return fail('not-found', `could not load connector.json: ${e.message}`);
  }
  if (!manifest?.id || !manifest.version || !Array.isArray(manifest.egressHosts)) {
    return fail('invalid-connector', 'manifest needs id, version and egressHosts');
  }
  if (integrity !== undefined && manifest.integrity !== integrity) {
    return fail('integrity-mismatch', `connector.json of ${manifest.id} does not have integrity ${integrity}`);
  }
  const byText = integrity !== undefined || fresh || Boolean(deps.importText);
  try {
    if (byText) {
      const resp = await get(`${base}/connector.js`);
      if (!resp.ok) return fail('not-found', `connector.js returned ${resp.status}`);
      const bytes = new Uint8Array(await resp.arrayBuffer());
      if (integrity !== undefined && await sha384(bytes) !== integrity) {
        return fail('integrity-mismatch', `connector.js of ${manifest.id} does not match integrity ${integrity}`);
      }
      module = await (deps.importText ?? dataUrlImport)(new TextDecoder().decode(bytes));
    } else {
      module = await importModule(`${base}/connector.js`);
    }
  } catch (e) {
    return fail('not-found', `could not load connector.js: ${e.message}`);
  }
  const impl = module?.default;
  const missing = REQUIRED_METHODS.filter((m) => typeof impl?.[m] !== 'function');
  if (missing.length) {
    return fail('invalid-connector', `connector is missing methods: ${missing.join(', ')}`);
  }
  return {
    connector: {
      id: manifest.id, version: manifest.version, manifest, baseUrl: base, module: impl,
    },
  };
}
