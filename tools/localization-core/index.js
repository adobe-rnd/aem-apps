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
import createConnectors from './connectors/resolve.js';
import createJobHandle from './jobs/job.js';
import { buildPlan, checkIntent } from './jobs/plan.js';
import { checkRecord, newRecord } from './jobs/record.js';
import createSource from './source/source.js';
import { badItems } from './translate/vendor.js';
import { fail, messageOf, toResult } from './result.js';
import { clean } from './shared.js';

export { default as createGatewayClient, isGatewayUrl } from './gateway.js';

/**
 * Creates a localization core for one org. Missing required dependencies throw; everything
 * else returns `{ ok, ... }` results.
 * @param {object} deps
 * @param {string} deps.org
 * @param {Function} deps.fetch DA-authenticated fetch for admin.da.live and api.aem.live.
 * @param {object} [deps.gateway] A gateway client (`createGatewayClient`): egress and the
 *   connector allow list. Needed for connector work.
 * @param {{ DOMParser: Function }} [deps.dom] Defaults to globalThis.DOMParser.
 * @param {{ applyCopy: Function }} [deps.merge] MergeEngine-like page merger. Needed to write
 *   HTML.
 * @param {Function} [deps.loadConnector] `({ org, site, id }) => { manifest, module }`, used
 *   instead of the gateway allow list (bundled connectors, tests).
 * @param {Function} [deps.publicFetch] Unauthenticated fetch for connector bundles and the
 *   backend ping. Defaults to globalThis.fetch.
 * @param {Function} [deps.importText] Imports connector.js from its source text. Defaults to a
 *   data: URL import.
 * @param {string|Function} [deps.backend] 'helix5' | 'helix6' | (org, site) => backend.
 *   Skips the ping.
 * @param {Function} [deps.sleep] Waits ms for throttling and retries. Defaults to setTimeout.
 * @param {{ now: Function }} [deps.clock] Defaults to Date.now.
 * @param {{ info: Function, warn: Function, error: Function }} [deps.log]
 * @param {string} [deps.daOrigin] Defaults to https://admin.da.live.
 * @param {number} [deps.callTimeoutMs] Connector call timeout. Defaults to 30 s.
 * @param {boolean} [deps.dev] Allows gateway `url` entries (bundles outside jsDelivr, without an
 *   integrity check) and reads the allow list on every load.
 */
export default function createLocalizationCore(deps = {}) {
  if (typeof deps.org !== 'string' || !deps.org) throw new TypeError('createLocalizationCore needs an org');
  if (typeof deps.fetch !== 'function') throw new TypeError('createLocalizationCore needs a DA-authenticated fetch');
  const DOMParser = deps.dom?.DOMParser ?? globalThis.DOMParser;
  if (typeof DOMParser !== 'function') {
    throw new TypeError('createLocalizationCore needs dom.DOMParser when globalThis.DOMParser is missing');
  }
  const { org, merge, log } = deps;
  const now = () => (deps.clock ? deps.clock.now() : Date.now());
  const source = createSource(deps);
  const connectors = createConnectors(deps);
  const ctx = {
    org, source, connectors, merge, DOMParser, log,
  };

  function connectorHandle(loaded, site, options) {
    const bound = connectors.bind(loaded, { org, site, options });
    return {
      id: loaded.id,
      version: loaded.version,
      manifest: loaded.manifest,

      /** @returns {Promise<{ ok: true, languages: object[]|'any' }|{ ok: false, error }>} */
      async getLanguages() {
        const result = await bound.call('languages', {});
        return toResult(result.error ? result : { languages: result.pairs });
      },

      /**
       * Lists the values of an option field marked `x-choices: true`. `scope` is `site` for
       * `options` and `submit` for `submitOptions`.
       * @returns {Promise<{ ok: true, choices: object[], incomplete?: boolean }
       *   |{ ok: false, error }>}
       */
      async getChoices({ field, scope, submitOptions } = {}) {
        const result = await bound.call('choices', clean({ submitOptions, scope, field }));
        if (result.error) return toResult(result);
        const invalid = badItems('choices', result);
        if (invalid) return toResult(invalid);
        return toResult(clean({ choices: result.items, incomplete: result.incomplete }));
      },
    };
  }

  return {
    /**
     * Loads a connector for a site and binds the site and options to it.
     * @returns {Promise<{ ok: true, connector: object }|{ ok: false, error: object }>}
     */
    async getConnector({ site, connector: id, options } = {}) {
      if (typeof site !== 'string' || !site) return toResult(fail('invalid-input', 'a site is needed'));
      const loaded = await connectors.load(org, site, id);
      if (loaded.error) return toResult(loaded);
      return { ok: true, connector: connectorHandle(loaded.connector, site, options) };
    },

    /**
     * Reads the sources and targets of an intent and returns an unstarted job whose `plan`
     * says what each item will do. Nothing is sent to the vendor.
     * @returns {Promise<{ ok: true, job: object }|{ ok: false, error: object }>}
     */
    async createJob(intent) {
      try {
        const bad = checkIntent(intent);
        if (bad) return toResult(bad);
        const built = await buildPlan(source, org, intent);
        if (built.error) return toResult(built);
        const record = newRecord({
          id: crypto.randomUUID(),
          org,
          intent: structuredClone(intent),
          plan: built.plan,
          now: now(),
        });
        return { ok: true, job: createJobHandle(ctx, record) };
      } catch (e) {
        return toResult(fail('internal-error', messageOf(e)));
      }
    },

    /**
     * Restores a job handle from a record saved with `job.toJSON()`.
     * @returns {Promise<{ ok: true, job: object }|{ ok: false, error: object }>}
     */
    async getJob(saved) {
      const bad = checkRecord(saved, org);
      if (bad) return toResult(bad);
      return { ok: true, job: createJobHandle(ctx, saved) };
    },
  };
}
