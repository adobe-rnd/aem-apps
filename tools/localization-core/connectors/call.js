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

const STATE_LIMIT_BYTES = 64 * 1024;
const EGRESS_BODY_LIMIT_BYTES = 10 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 30000;

function isJsonValue(v) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0);
  if (Array.isArray(v)) return Reflect.ownKeys(v).length === v.length + 1 && v.every(isJsonValue);
  if (typeof v !== 'object' || Object.getPrototypeOf(v) !== Object.prototype) return false;
  return Reflect.ownKeys(v).every((k) => typeof k === 'string' && isJsonValue(v[k]));
}

function fail(code, message) {
  return { error: { code, message } };
}

function hostMatches(hostname, patterns) {
  return patterns.some((pattern) => (pattern.startsWith('*.')
    ? hostname.endsWith(pattern.slice(1))
    : hostname === pattern));
}

function parseEgressUrl(url, egressHosts) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return fail('egress-denied', `invalid url: ${url}`);
  }
  if (parsed.protocol !== 'https:') {
    return fail('egress-denied', `only https is allowed: ${url}`);
  }
  if (!hostMatches(parsed.hostname, egressHosts)) {
    return fail('egress-denied', `${parsed.hostname} is not in egressHosts`);
  }
  return null;
}

function createHost({
  deps, connector, org, site, locations,
}) {
  const { id, version, manifest } = connector;

  async function egress(msg) {
    const denied = parseEgressUrl(msg.url, manifest.egressHosts);
    if (denied) return denied;
    if (new TextEncoder().encode(msg.body ?? '').length > EGRESS_BODY_LIMIT_BYTES) {
      return fail('payload-too-large', `egress body is over ${EGRESS_BODY_LIMIT_BYTES} bytes`);
    }
    const request = {
      url: msg.url,
      method: msg.method,
      headers: msg.headers,
      body: msg.body,
      bodyEncoding: msg.bodyEncoding,
    };
    Object.keys(request).forEach((key) => {
      if (request[key] === undefined) delete request[key];
    });
    try {
      return await deps.gateway.egress({
        connector: { id, version },
        scope: { org, site, locations },
        request,
      });
    } catch (e) {
      return fail('vendor-error', `egress failed: ${messageOf(e)}`);
    }
  }

  async function message(msg) {
    if (msg?.type === 'egress') return egress(msg);
    if (msg?.type === 'log') {
      const level = ['info', 'warn', 'error'].includes(msg.level) ? msg.level : 'info';
      deps.log?.[level]?.(msg.message, msg.data);
      return {};
    }
    return fail('unsupported-message', `unsupported host message type: ${msg?.type}`);
  }

  return { message };
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fail('timeout', `connector call exceeded ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Calls a connector method with a host bound to the connector and scope.
 * @param {object} deps Core dependencies (gateway, log, callTimeoutMs).
 * @param {object} args
 * @param {object} args.connector A loaded connector.
 * @param {string} args.method Connector method name.
 * @param {object} args.input Method input.
 * @param {string} args.org
 * @param {string} args.site
 * @param {string[]} [args.locations] Target folders the call writes to; empty for config calls.
 * @returns {Promise<object>} The connector result or `{ error }`.
 */
export default async function callConnector(deps, {
  connector, method, input, org, site, locations = [],
}) {
  const fn = connector.module[method];
  if (typeof fn !== 'function') return fail('unsupported-message', `connector has no ${method}`);
  const host = createHost({
    deps, connector, org, site, locations,
  });
  let result;
  try {
    result = await withTimeout(
      Promise.resolve(fn.call(connector.module, { ...input, site: { org, site } }, host)),
      deps.callTimeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
  } catch (e) {
    return fail('vendor-error', `connector ${method} threw: ${messageOf(e)}`);
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return fail('vendor-error', `connector ${method} returned an invalid result`);
  }
  if (result.error) return { error: result.error };
  if (result.state !== undefined) {
    let bytes;
    try {
      const json = JSON.stringify(result.state);
      if (json === undefined) return fail('vendor-error', `connector ${method} returned state that is not JSON`);
      bytes = new TextEncoder().encode(json).length;
    } catch (e) {
      return fail('vendor-error', `connector ${method} returned state that is not JSON: ${messageOf(e)}`);
    }
    if (typeof result.state !== 'object' || result.state === null || Array.isArray(result.state) || !isJsonValue(result.state)) {
      return fail('vendor-error', `connector ${method} returned state that does not survive a JSON round trip`);
    }
    if (bytes > STATE_LIMIT_BYTES) {
      return fail('payload-too-large', `connector state is ${bytes} bytes, limit is ${STATE_LIMIT_BYTES}`);
    }
  }
  return result;
}
