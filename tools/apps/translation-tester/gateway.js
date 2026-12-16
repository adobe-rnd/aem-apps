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
import { redactHeaders } from './util.js';

function toBody(request) {
  if (request.body === undefined) return undefined;
  if (request.bodyEncoding === 'base64') {
    return Uint8Array.from(atob(request.body), (c) => c.charCodeAt(0));
  }
  return request.body;
}

export default function createGateway({
  fetch,
  getExtraHeaders,
  getGatewayUrl = () => '',
  getCredentials = () => ({}),
  getToken = () => '',
  stub,
  isStubEnabled,
  log,
}) {
  async function viaGateway(base, { connector, scope, request }, durationMs) {
    const url = `${base.replace(/\/+$/, '')}/egress`;
    const headers = { 'content-type': 'application/json' };
    if (url.startsWith('https://')) headers.authorization = `Bearer ${getToken()}`;
    let resp;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          connector, scope, request, credentials: getCredentials(),
        }),
      });
    } catch (e) {
      log('egress-failed', {
        gateway: url,
        url: request.url,
        message: e.message,
        durationMs: durationMs(),
        hint: 'the gateway could not be reached: check the gateway URL and that the dev gateway is running',
      });
      return { error: { code: 'vendor-error', message: e.message } };
    }
    const text = await resp.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (resp.ok && Number.isInteger(body?.status)) {
      log('egress-response', {
        gateway: url,
        url: request.url,
        status: body.status,
        durationMs: durationMs(),
        body: body.body,
      });
      return body;
    }
    const error = typeof body?.error === 'string'
      ? { code: body.error, message: body.message ?? body.error, status: resp.status }
      : { code: 'vendor-error', message: `gateway answered ${resp.status} with no gateway result` };
    log('egress-gateway-error', {
      gateway: url, url: request.url, durationMs: durationMs(), error,
    });
    return { error };
  }

  async function egress({ connector, scope, request }) {
    const method = request.method ?? 'GET';
    const started = Date.now();
    const durationMs = () => Date.now() - started;
    const gatewayUrl = getGatewayUrl();
    const stubbed = isStubEnabled() && stub.matches(request.url);
    log('egress', {
      connector: connector.id,
      scope,
      method,
      url: request.url,
      gateway: !stubbed && gatewayUrl ? gatewayUrl : undefined,
      headers: redactHeaders(gatewayUrl
        ? { ...request.headers }
        : { ...request.headers, ...getExtraHeaders() }),
      body: request.body,
      stub: stubbed,
    });
    if (stubbed) {
      const res = stub.handle({ url: request.url, method, body: request.body });
      log('egress-response', {
        method,
        url: request.url,
        status: res.status,
        durationMs: durationMs(),
        body: res.body,
        stub: true,
      });
      return res;
    }
    if (gatewayUrl) return viaGateway(gatewayUrl, { connector, scope, request }, durationMs);
    try {
      const resp = await fetch(request.url, {
        method,
        headers: { ...request.headers, ...getExtraHeaders() },
        body: toBody(request),
        redirect: 'error',
      });
      const headers = {};
      resp.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
      const body = await resp.text();
      log('egress-response', {
        method, url: request.url, status: resp.status, durationMs: durationMs(), body,
      });
      return { status: resp.status, headers, body };
    } catch (e) {
      log('egress-failed', {
        method,
        url: request.url,
        message: e.message,
        durationMs: durationMs(),
        hint: 'network or CORS failure (the vendor may not allow CORS requests from the browser) or a refused redirect (redirects are not followed because egress headers could leak to another origin)',
      });
      return { error: { code: 'vendor-error', message: e.message } };
    }
  }
  return { egress };
}
