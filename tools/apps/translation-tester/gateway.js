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
import { createGatewayClient, isGatewayUrl } from '../../localization-core/index.js';
import { isLoopbackUrl } from './loopback.js';
import { redactHeaders } from './util.js';

export function isDevGateway(url = '') {
  try {
    return new URL(url).protocol === 'http:' && isLoopbackUrl(url);
  } catch {
    return false;
  }
}

export function gatewayUrlError(url = '') {
  if (isGatewayUrl(url.trim(), { dev: isDevGateway(url.trim()) })) return null;
  return {
    code: 'no-gateway',
    message: `${url} is not an allowed gateway URL: use https, or http on localhost, 127.0.0.1 or [::1]`,
  };
}

export default function createGateway({
  fetch,
  baseUrl,
  getToken = () => '',
  stub,
  isStubEnabled,
  log,
}) {
  const dev = isDevGateway(baseUrl);
  const client = createGatewayClient({
    fetch, baseUrl, getToken, dev,
  });
  const gateway = `${client.baseUrl}/egress`;

  async function viaGateway(message, durationMs) {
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
    const stubbed = isStubEnabled() && stub.matches(request.url);
    log('egress', {
      connector: connector.id,
      scope,
      method,
      url: request.url,
      gateway: stubbed ? undefined : client.baseUrl,
      headers: redactHeaders({ ...request.headers }),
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
    return viaGateway({ connector, scope, request }, durationMs);
  }

  async function connectors() {
    const res = await client.connectors();
    log('gateway-connectors', res.ok
      ? { gateway: client.baseUrl, ids: Object.keys(res.connectors) }
      : { gateway: client.baseUrl, error: res.error });
    return res;
  }

  return {
    baseUrl: client.baseUrl,
    dev,
    egress,
    connectors,
    storeCredential: (args) => client.storeCredential(args),
    deleteCredential: (args) => client.deleteCredential(args),
    credentialHealth: (args) => client.credentialHealth(args),
  };
}
