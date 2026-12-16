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
import { messageOf } from '../result.js';

const PING_ORIGIN = 'https://admin.hlx.page';
const BACKENDS = ['helix5', 'helix6'];

function fail(message) {
  return { error: { code: 'backend-unknown', message } };
}

function normalize(value, org, site) {
  if (BACKENDS.includes(value)) return { backend: value };
  return fail(`unknown backend ${value} for ${org}/${site}`);
}

async function ping(transport, publicFetch, org, site) {
  let resp;
  try {
    resp = await transport.request(org, site, publicFetch, `${PING_ORIGIN}/ping/${org}/${site}`);
  } catch (e) {
    return fail(`could not detect the backend of ${org}/${site} (${messageOf(e)})`);
  }
  if (resp.headers.has('x-api-upgrade-available')) return { backend: 'helix6' };
  if (!resp.ok) return fail(`could not detect the backend of ${org}/${site} (ping ${resp.status})`);
  return { backend: 'helix5' };
}

/**
 * Creates a backend detector: `(org, site) => { backend }|{ error }`. Successful pings are
 * cached per org/site; failures are not. The ping goes through `transport`.
 */
export default function createBackendDetector({ backend, publicFetch }, transport) {
  const cache = new Map();
  const doPing = publicFetch ?? ((url) => fetch(url));

  return async (org, site) => {
    if (backend !== undefined) {
      try {
        return normalize(typeof backend === 'function' ? await backend(org, site) : backend, org, site);
      } catch (e) {
        return fail(`backend override failed for ${org}/${site} (${messageOf(e)})`);
      }
    }
    const key = `${org}/${site}`;
    if (!cache.has(key)) {
      const pending = ping(transport, doPing, org, site).then((result) => {
        if (result.error) cache.delete(key);
        return result;
      });
      cache.set(key, pending);
    }
    return cache.get(key);
  };
}
