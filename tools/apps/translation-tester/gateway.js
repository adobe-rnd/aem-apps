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
  stub,
  isStubEnabled,
  log,
}) {
  async function egress({ connector, scope, request }) {
    const method = request.method ?? 'GET';
    const started = Date.now();
    const durationMs = () => Date.now() - started;
    log('egress', {
      connector: connector.id,
      scope,
      method,
      url: request.url,
      headers: redactHeaders({ ...request.headers, ...getExtraHeaders() }),
      body: request.body,
      stub: isStubEnabled() && stub.matches(request.url),
    });
    if (isStubEnabled() && stub.matches(request.url)) {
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
