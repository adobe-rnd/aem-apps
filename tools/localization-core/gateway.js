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
import { messageOf, toResult } from './result.js';

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

function fail(code, message, status) {
  return { error: { code, message, ...(status === undefined ? {} : { status }) } };
}

/**
 * Whether a gateway URL is allowed: https, or with `dev` also http on a loopback host.
 * @param {string} url
 * @param {{ dev?: boolean }} [opts]
 * @returns {boolean}
 */
export function isGatewayUrl(url, { dev = false } = {}) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' || (dev && protocol === 'http:' && LOOPBACK.includes(hostname));
  } catch {
    return false;
  }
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
 * Creates a client for the da-msm translation gateway. Throws when `baseUrl` is not an allowed
 * gateway URL (`isGatewayUrl`), so the DA token only goes to https, or to loopback http in dev.
 * @param {object} deps
 * @param {Function} deps.fetch Plain fetch (the client adds the DA token itself).
 * @param {string} deps.baseUrl Gateway base URL, including `/gateway`.
 * @param {Function} [deps.getToken] Returns the user's DA (IMS) token.
 * @param {boolean} [deps.dev] Allows a plain-http gateway on localhost, 127.0.0.1 or [::1].
 */
export default function createGatewayClient({
  fetch, baseUrl, getToken = () => '', dev = false,
}) {
  const base = String(baseUrl ?? '').trim().replace(/\/+$/, '');
  if (typeof fetch !== 'function') throw new TypeError('createGatewayClient needs a fetch');
  if (!isGatewayUrl(base, { dev })) {
    throw new TypeError(dev
      ? `gateway ${base} must be https or http on localhost, 127.0.0.1 or [::1]`
      : `gateway ${base} must be https; pass dev: true for a loopback http gateway`);
  }

  async function send(path, { method = 'GET', body, cache } = {}) {
    const url = `${base}${path}`;
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    let resp;
    try {
      headers.authorization = `Bearer ${await getToken()}`;
      resp = await fetch(url, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        ...(cache ? { cache } : {}),
      });
    } catch (e) {
      return { unreachable: fail('gateway-unreachable', `could not reach ${url}: ${messageOf(e)}`) };
    }
    try {
      const { body: answer } = await readAnswer(resp);
      return { resp, answer, url };
    } catch (e) {
      return { unreachable: fail('gateway-unreachable', `could not read the answer of ${url}: ${messageOf(e)}`) };
    }
  }

  async function call(path, init, accept) {
    const {
      unreachable, resp, answer, url,
    } = await send(path, init);
    if (unreachable) return toResult(unreachable);
    if (resp.ok) {
      const result = accept(answer);
      if (result) return toResult(result);
    }
    return toResult(gatewayError(resp, answer, url));
  }

  const query = (org, site) => `org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`;

  return {
    baseUrl: base,

    /**
     * Sends one connector request through POST /egress. The connector host calls it, so it
     * returns the vendor response itself, not an `{ ok }` result.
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
     * @returns {Promise<{ ok: true, connectors: object }|{ ok: false, error: object }>}
     */
    connectors: () => call('/connectors', { cache: 'no-store' }, (answer) => (
      answer?.connectors && typeof answer.connectors === 'object' && !Array.isArray(answer.connectors)
        ? { connectors: answer.connectors } : null)),

    /**
     * Stores a vendor credential; record the returned id in translation.json yourself.
     * @returns {Promise<{ ok: true, id: string }|{ ok: false, error: object }>}
     */
    storeCredential: ({
      org, site, connector, field, value, replaces,
    }) => call('/credentials', {
      method: 'POST',
      body: {
        org, target: { site }, connector, field, value, ...(replaces ? { replaces } : {}),
      },
    }, (answer) => (typeof answer?.id === 'string' ? { id: answer.id } : null)),

    /** @returns {Promise<{ ok: true }|{ ok: false, error: object }>} */
    deleteCredential: ({ org, site, id }) => call(
      `/credentials/${encodeURIComponent(id)}?${query(org, site)}`,
      { method: 'DELETE' },
      () => ({}),
    ),

    /**
     * Reports set / not-set / invalid per connector and credential field.
     * @returns {Promise<{ ok: true, connectors: object, use?: string }
     *   |{ ok: false, error: object }>}
     */
    credentialHealth: ({ org, site }) => call(
      `/credential-health?${query(org, site)}`,
      { cache: 'no-store' },
      (answer) => (answer?.connectors && typeof answer.connectors === 'object'
        ? { connectors: answer.connectors, ...(answer.use ? { use: answer.use } : {}) }
        : null),
    ),
  };
}
