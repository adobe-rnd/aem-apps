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
import callConnector from './call.js';
import { checkConnector, loadEntry } from './load.js';
import { fail, messageOf } from '../result.js';

const ALLOW_LIST_TTL_MS = 5 * 60 * 1000;

/**
 * Resolves connectors by id. With `deps.loadConnector` the caller supplies the bundle;
 * otherwise it comes from the gateway allow list. The allow list is kept for 5 minutes (not in
 * dev mode) and checked bundles per id, version and integrity. `url` entries need dev mode and
 * load fresh every time.
 * @param {object} deps Core dependencies.
 * @returns {{ load: Function, bind: Function }}
 */
export default function createConnectors(deps) {
  const now = () => (deps.clock ? deps.clock.now() : Date.now());
  const bundles = new Map();
  let allowList;

  function entries() {
    const ttl = deps.dev ? 0 : ALLOW_LIST_TTL_MS;
    if (allowList && now() - allowList.at < ttl) return allowList.promise;
    const current = { at: now() };
    current.promise = Promise.resolve()
      .then(() => deps.gateway.connectors())
      .catch((e) => fail('gateway-error', `could not read the connector allow list: ${messageOf(e)}`))
      .then((answer) => {
        const result = answer?.error || (answer?.connectors && typeof answer.connectors === 'object')
          ? answer
          : fail('gateway-error', 'the gateway answered the connector allow list without connectors');
        if (result.error && allowList === current) allowList = undefined;
        return result;
      });
    allowList = current;
    return current.promise;
  }

  async function fromCaller(org, site, id) {
    try {
      const { manifest, module } = await deps.loadConnector({ org, site, id }) ?? {};
      return checkConnector(id, manifest, module);
    } catch (e) {
      return fail('not-found', `could not load connector ${id}: ${messageOf(e)}`);
    }
  }

  async function fromGateway(id) {
    const list = await entries();
    if (list.error) return list;
    const entry = Object.hasOwn(list.connectors, id) ? list.connectors[id] : undefined;
    if (!entry) return fail('not-allowed', `the gateway does not allow connector ${id}`);
    if (entry.url) {
      return deps.dev
        ? loadEntry(deps, id, entry)
        : fail('dev-only', `connector ${id} loads from ${entry.url}, which needs dev mode`);
    }
    const key = `${id}@${entry.version}#${entry.integrity}`;
    if (!bundles.has(key)) {
      bundles.set(key, loadEntry(deps, id, entry).then((result) => {
        if (result.error) bundles.delete(key);
        return result;
      }));
    }
    return bundles.get(key);
  }

  return {
    /**
     * Loads a connector for a site.
     * @returns {Promise<{ connector: object }|{ error: object }>}
     */
    async load(org, site, id) {
      if (typeof id !== 'string' || !id) return fail('invalid-input', 'a connector id is needed');
      if (!deps.gateway) return fail('no-gateway', 'connector work needs a gateway');
      return deps.loadConnector ? fromCaller(org, site, id) : fromGateway(id);
    },

    /**
     * Binds a loaded connector to a site and its options.
     * @returns {{ call: (method: string, input: object, locations?: string[]) => Promise<object> }}
     */
    bind(connector, { org, site, options = {} }) {
      return {
        connector,
        call: (method, input, locations = []) => callConnector(deps, {
          connector, method, input: { ...input, options }, org, site, locations,
        }),
      };
    },
  };
}
