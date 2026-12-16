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
import { createGatewayClient } from '../../localization-core/index.js';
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
  getToken = () => '',
  stub,
  isStubEnabled,
  log,
}) {
  async function viaGateway(baseUrl, message, durationMs) {
    const client = createGatewayClient({ fetch, baseUrl, getToken });
    const gateway = `${client.baseUrl}/egress`;
    const { request } = message;
    const res = await client.egress(message);
    if (!res.error) {
      log('egress-response', {
        gateway, url: request.url, status: res.status, durationMs: durationMs(), body: res.body,
      });
      return res;
    }
    if (res.error.code === 'vendor-error' && res.error.status === undefined) {
      log('egress-failed', {
        gateway,
        url: request.url,
        message: res.error.message,
        durationMs: durationMs(),
        hint: 'the gateway could not be reached: check the gateway URL and, for Dev, that `npm run dev` runs in da-msm',
      });
      return res;
    }
    log('egress-gateway-error', {
      gateway, url: request.url, durationMs: durationMs(), error: res.error,
    });
    return res;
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
