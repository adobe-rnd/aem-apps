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
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
const NAME = /^[a-z0-9][a-z0-9-_]*$/i;

function fail(code, message, status) {
  return { error: { code, message, ...(status === undefined ? {} : { status }) } };
}

/**
 * Whether the DA token may go to this gateway: https, or http on a loopback host.
 * @param {string} url
 * @returns {boolean}
 */
export function sendsToken(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' || (protocol === 'http:' && LOOPBACK.includes(hostname));
  } catch {
    return false;
  }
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

async function readAnswer(resp) {
  if (resp.status === 204) return { body: null };
  const text = await resp.text();
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { body: null };
  }
}

function gatewayError(resp, body, url) {
  if (typeof body?.error === 'string') return fail(body.error, body.message ?? body.error, resp.status);
  return fail('gateway-error', `${url} answered ${resp.status} without a gateway result`, resp.status);
}

/**
 * Creates a client for the da-msm translation gateway.
 * @param {object} deps
 * @param {Function} deps.fetch Plain fetch (the client adds the DA token itself).
 * @param {string} deps.baseUrl Gateway base URL, including `/gateway`.
 * @param {Function} [deps.getToken] Returns the user's DA (IMS) token.
 */
export default function createGatewayClient({ fetch, baseUrl, getToken = () => '' }) {
  const base = String(baseUrl ?? '').trim().replace(/\/+$/, '');

  async function send(path, { method = 'GET', body, cache } = {}) {
    const url = `${base}${path}`;
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    let resp;
    try {
      if (sendsToken(url)) headers.authorization = `Bearer ${await getToken()}`;
      resp = await fetch(url, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(cache ? { cache } : {}),
      });
    } catch (e) {
      return { unreachable: fail('gateway-unreachable', `could not reach ${url}: ${e.message}`) };
    }
    try {
      const { body: answer } = await readAnswer(resp);
      return { resp, answer, url };
    } catch (e) {
      return { unreachable: fail('gateway-unreachable', `could not read the answer of ${url}: ${e.message}`) };
    }
  }

  async function call(path, init, accept) {
    const {
      unreachable, resp, answer, url,
    } = await send(path, init);
    if (unreachable) return unreachable;
    if (resp.ok) {
      const result = accept(answer);
      if (result) return result;
    }
    return gatewayError(resp, answer, url);
  }

  const query = (org, site) => `org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`;

  return {
    baseUrl: base,

    /**
     * Sends one connector request through POST /egress.
     * @returns {Promise<{ status, headers, body, bodyEncoding? }|{ error: object }>}
     */
    async egress({ connector, scope, request }) {
      const sent = await send('/egress', { method: 'POST', body: { connector, scope, request } });
      if (sent.unreachable) return fail('vendor-error', sent.unreachable.error.message);
      if (sent.resp.ok && Number.isInteger(sent.answer?.status)) return sent.answer;
      return gatewayError(sent.resp, sent.answer, sent.url);
    },

    /**
     * Lists the allowed connectors, bypassing the browser cache.
     * @returns {Promise<{ connectors: object }|{ error: object }>}
     */
    connectors: () => call('/connectors', { cache: 'no-store' }, (answer) => (
      answer?.connectors && typeof answer.connectors === 'object' && !Array.isArray(answer.connectors)
        ? { connectors: answer.connectors } : null)),

    /**
     * Stores a vendor credential; record the returned id in translation.json yourself.
     * @returns {Promise<{ id: string }|{ error: object }>}
     */
    storeCredential: ({
      org, site, connector, field, value, replaces,
    }) => call('/credentials', {
      method: 'POST',
      body: {
        org, target: { site }, connector, field, value, ...(replaces ? { replaces } : {}),
      },
    }, (answer) => (typeof answer?.id === 'string' ? { id: answer.id } : null)),

    /** @returns {Promise<{ ok: true }|{ error: object }>} */
    deleteCredential: ({ org, site, id }) => call(
      `/credentials/${encodeURIComponent(id)}?${query(org, site)}`,
      { method: 'DELETE' },
      () => ({ ok: true }),
    ),

    /**
     * Reports set / not-set / invalid per connector and credential field.
     * @returns {Promise<{ connectors: object, use?: string }|{ error: object }>}
     */
    credentialHealth: ({ org, site }) => call(
      `/credential-health?${query(org, site)}`,
      { cache: 'no-store' },
      (answer) => (answer?.connectors && typeof answer.connectors === 'object' ? answer : null),
    ),
  };
}
