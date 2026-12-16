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
import { addDnt, removeDnt } from './translate/dnt/dnt.js';
import callConnector from './connectors/call.js';
import createConnectors from './connectors/resolve.js';
import createSource from './source/source.js';
import { fail, toResult } from './result.js';

export { default as createGatewayClient, isGatewayUrl } from './gateway.js';

const PATH_PATTERN = /^\/.*\.(html|json)$/;
const MAX_BATCH_BYTES = 7 * 1024 * 1024;

function clean(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

function splitPath(path) {
  const dot = path.lastIndexOf('.');
  return { base: path.slice(0, dot), fileType: path.slice(dot + 1) };
}

const itemBytes = (item) => new TextEncoder().encode(JSON.stringify(item)).length;

function toBatches(items, capabilities = {}) {
  const maxItems = capabilities.maxBatchItems ?? Infinity;
  const maxBytes = Math.min(capabilities.maxBatchBytes ?? MAX_BATCH_BYTES, MAX_BATCH_BYTES);
  const tooBig = items.find((item) => itemBytes(item) + 2 > maxBytes);
  if (tooBig) return fail('payload-too-large', `${tooBig.id} is over the ${maxBytes} byte batch limit`);
  const batches = items.reduce((acc, item) => {
    const bytes = itemBytes(item);
    const last = acc.at(-1);
    if (last && last.items.length < maxItems && last.bytes + 1 + bytes <= maxBytes) {
      last.items.push(item);
      last.bytes += 1 + bytes;
    } else {
      acc.push({ items: [item], bytes: 2 + bytes });
    }
    return acc;
  }, []);
  return { batches: batches.map((b) => b.items) };
}

function inSequence(list, fn) {
  return list.reduce(async (prev, entry, i) => {
    const done = await prev;
    if (done.error) return done;
    const result = await fn(entry, i);
    return result.error
      ? { ...done, error: result.error, partial: result.partial }
      : { ...done, results: [...done.results, result] };
  }, Promise.resolve({ results: [] }));
}

function mergeProgress(batches, results) {
  if (!results.length || !results.every((r) => typeof r.progress === 'number')) return undefined;
  const total = batches.reduce((sum, b) => sum + b.ids.length, 0);
  return results.reduce((sum, r, i) => sum + r.progress * batches[i].ids.length, 0) / total;
}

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
  const { merge } = deps;
  const source = createSource(deps);
  const connectors = createConnectors(deps);
  const handles = new WeakMap();

  const call = (connector, method, input, callOrg, site, locations) => callConnector(deps, {
    connector: handles.get(connector) ?? connector, method, input, org: callOrg, site, locations,
  });

  const batchCall = (connector, method, job, batch, input) => call(
    connector,
    method,
    clean({ ...input, state: batch.state }),
    job.org,
    job.site,
    job.locations,
  );

  const badItems = (method, result) => (Array.isArray(result.items)
    ? null
    : fail('vendor-error', `connector ${method} returned items that are not an array`));

  const nextState = (batch, result) => ('state' in result ? result.state : batch.state);

  async function reconcileBatch(connector, {
    options, submitOptions, targets, org, site, locations, batch, entries,
  }) {
    const result = await call(connector, 'reconcile', clean({
      options,
      submitOptions,
      submissionKey: batch.submissionKey,
      items: batch.ids.map((id) => ({ id, path: entries.find((e) => e.id === id)?.path ?? id })),
      targets,
    }), org, site, locations);
    if (result.error) return result;
    if (result.state !== undefined) return { state: result.state };
    if (result.notFound === true) return { notFound: true };
    return fail('vendor-error', 'connector reconcile returned neither state nor notFound');
  }

  async function submitBatch(connector, input, ctx) {
    const send = () => call(connector, 'submit', clean(input), ctx.org, ctx.site, ctx.locations);
    const batch = { submissionKey: input.submissionKey, ids: input.items.map((it) => it.id) };
    const done = (result) => clean({ ...batch, state: result.state, jobs: result.jobs });
    const unknown = (error) => ({ error, partial: { ...batch, unknown: true } });
    const first = await send();
    if (!first.error) return done(first);
    if (first.error.code !== 'timeout') return first;
    const found = await reconcileBatch(connector, { ...ctx, batch });
    if (found.error) return unknown(first.error);
    if (found.state !== undefined) return done(found);
    const second = await send();
    if (!second.error) return done(second);
    return second.error.code === 'timeout' ? unknown(second.error) : second;
  }

  async function settle(connector, options, job) {
    const dropped = [];
    const run = await inSequence(job.batches, async (batch) => {
      if (!batch.unknown) return { batch };
      const found = await reconcileBatch(connector, {
        options,
        submitOptions: job.submitOptions,
        targets: job.targets,
        org: job.org,
        site: job.site,
        locations: job.locations,
        batch,
        entries: job.items,
      });
      if (found.error) return found;
      if (found.notFound) {
        dropped.push(...batch.ids);
        return {};
      }
      const { unknown, ...known } = batch;
      return { batch: { ...known, state: found.state } };
    });
    const settled = run.results.filter((r) => r.batch).map((r) => r.batch);
    const rest = job.batches.slice(run.results.length);
    const next = {
      ...job,
      batches: [...settled, ...rest],
      items: job.items.filter((i) => !dropped.includes(i.id)),
    };
    return clean({ error: run.error, job: next, dropped: dropped.length ? dropped : undefined });
  }

  async function eachBatch(job, batches, fn) {
    const updated = [...job.batches];
    const run = await inSequence(batches, async (batch) => {
      const result = await fn(batch);
      if (result.error) return result;
      updated[job.batches.indexOf(batch)] = { ...batch, state: nextState(batch, result) };
      return result;
    });
    return { ...run, job: { ...job, batches: updated } };
  }

  async function readItem({
    org, site, path, sourceLang, dntConfig, sourceRoot,
  }) {
    if (typeof path !== 'string' || !PATH_PATTERN.test(path)) {
      return fail('invalid-path', `path must start with / and end in .html or .json: ${path}`);
    }
    if (sourceRoot && !path.startsWith(`${sourceRoot}/`)) {
      return fail('invalid-path', `path must start with ${sourceRoot}/: ${path}`);
    }
    const { base, fileType } = splitPath(path);
    const read = await source.read(org, site, path);
    if (read.error) return read;
    if (read.text === null) {
      return { error: { code: 'da-error', message: `could not read ${path} (404)`, status: 404 } };
    }
    const html = await addDnt(read.text, dntConfig, {
      fileType, path: base.slice(sourceRoot.length), DOMParser,
    });
    return {
      item: {
        id: path, kind: 'html', html, path, sourceLang,
      },
      entry: { id: path, path, fileType },
    };
  }

  async function readItems({
    org, site, paths, sourceLang, dntConfig, sourceRoot = '',
  }) {
    const root = sourceRoot.replace(/\/+$/, '');
    const read = await Promise.all(paths.map((path) => readItem({
      org, site, path, sourceLang, dntConfig, sourceRoot: root,
    })));
    const failed = read.find((r) => r.error);
    if (failed) return failed;
    return { items: read.map((r) => r.item), entries: read.map((r) => r.entry) };
  }

  async function convertItem(job, item, { lang, ids }) {
    const entry = job.items.find((i) => i.id === item.id);
    if (!ids.includes(item.id) || item.lang !== lang) {
      const message = `item ${item.id} (${item.lang}) was not requested; expected ${lang}`;
      return { id: item.id, lang: item.lang, error: { code: 'vendor-error', message } };
    }
    if (!entry) {
      return { id: item.id, lang: item.lang, error: { code: 'vendor-error', message: `item ${item.id} was not submitted in this job` } };
    }
    const { fileType, path } = entry;
    const base = {
      id: item.id, lang: item.lang, path, fileType,
    };
    if (typeof item.html !== 'string') {
      const message = `item ${item.id} is a download, which is not supported`;
      return { ...base, error: { code: 'unsupported-message', message } };
    }
    const content = await removeDnt({
      org: job.org, site: job.site, html: item.html, ext: fileType, DOMParser,
    });
    return { ...base, content };
  }

  return {
    source,

    /**
     * Loads a connector for a site and binds the site and options to it.
     * @returns {Promise<{ ok: true, connector: object }|{ ok: false, error: object }>}
     */
    async getConnector({ site, connector: id, options } = {}) {
      if (typeof site !== 'string' || !site) return toResult(fail('invalid-input', 'a site is needed'));
      const loaded = await connectors.load(deps.org, site, id);
      if (loaded.error) return toResult(loaded);
      const bound = connectors.bind(loaded.connector, { org: deps.org, site, options });
      const handle = {
        id: loaded.connector.id,
        version: loaded.connector.version,
        manifest: loaded.connector.manifest,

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
      handles.set(handle, loaded.connector);
      return { ok: true, connector: handle };
    },

    /**
     * Reads DA pages, applies DNT and submits them to the connector, one `submit` call per
     * batch of at most `maxBatchItems` items and `maxBatchBytes` bytes.
     * @returns {Promise<{ job: object }|{ error: object, job?: object }>}
     */
    async submit({
      connector, options, org, site, paths, sourceLang, targets, title,
      dntConfig = {}, submitOptions, dueDate, sourceRoot, locations = [],
    }) {
      if (!Array.isArray(locations) || !locations.every((l) => typeof l === 'string' && l.startsWith('/'))) {
        return fail('invalid-path', 'locations must be an array of paths that start with /');
      }
      const read = await readItems({
        org, site, paths, sourceLang, dntConfig, sourceRoot,
      });
      if (read.error) return read;
      const split = toBatches(read.items, connector.manifest?.capabilities);
      if (split.error) return split;
      const submissionKey = crypto.randomUUID();
      const ctx = {
        options, submitOptions, targets, org, site, locations, entries: read.entries,
      };
      const run = await inSequence(split.batches, (items, i) => submitBatch(connector, {
        options,
        submitOptions,
        title,
        items,
        targets,
        dueDate,
        submissionKey: `${submissionKey}-${i + 1}`,
      }, ctx));
      const batches = run.partial ? [...run.results, run.partial] : run.results;
      if (!batches.length) return { error: run.error };
      const submitted = batches.flatMap((b) => b.ids);
      return clean({
        error: run.error,
        job: clean({
          connector: { id: connector.id, version: connector.version, baseUrl: connector.baseUrl },
          org,
          site,
          sourceLang,
          targets,
          submitOptions,
          locations,
          submissionKey,
          items: read.entries.filter((e) => submitted.includes(e.id)),
          batches,
        }),
      });
    },

    /**
     * Reconciles batches whose submit outcome is unknown. Batches the vendor does not have
     * are removed from the job and their ids returned in `dropped`.
     * @returns {Promise<{ job: object, dropped?: string[] }|{ error: object, job: object }>}
     */
    reconcile: ({ connector, options, job }) => settle(connector, options, job),

    async status({ connector, options, job }) {
      const settled = await settle(connector, options, job);
      if (settled.error) return settled;
      const run = await eachBatch(settled.job, settled.job.batches, async (batch) => {
        const result = await batchCall(connector, 'status', job, batch, { options });
        return result.error ? result : (badItems('status', result) ?? result);
      });
      if (run.error) return clean({ error: run.error, job: run.job, dropped: settled.dropped });
      return clean({
        job: run.job,
        items: run.results.flatMap((r) => r.items),
        progress: mergeProgress(settled.job.batches, run.results),
        dropped: settled.dropped,
      });
    },

    /**
     * Cancels the job, or one language when `lang` is set, in every batch.
     * @returns {Promise<{ job: object, dropped?: string[] }|{ error: object, job: object }>}
     */
    async cancel({
      connector, options, job, lang,
    }) {
      if (connector.manifest?.capabilities?.cancel !== true) {
        return fail('unsupported-message', 'connector does not support cancel');
      }
      const settled = await settle(connector, options, job);
      if (settled.error) return settled;
      const run = await eachBatch(settled.job, settled.job.batches, (batch) => batchCall(
        connector,
        'cancel',
        job,
        batch,
        clean({ options, lang }),
      ));
      return clean({ error: run.error, job: run.job, dropped: settled.dropped });
    },

    /**
     * Fetches translations for a language and strips DNT markup.
     * @returns {Promise<{ job: object, items: object[] }|{ error: object, job: object }>}
     */
    async fetch({
      connector, options, job, lang, ids = job.items.map((i) => i.id),
    }) {
      const wanted = job.batches.filter((b) => !b.unknown && b.ids.some((id) => ids.includes(id)));
      const run = await eachBatch(job, wanted, async (batch) => {
        const batchIds = batch.ids.filter((id) => ids.includes(id));
        const result = await batchCall(connector, 'fetch', job, batch, {
          options, lang, ids: batchIds,
        });
        if (result.error) return result;
        const invalid = badItems('fetch', result);
        if (invalid) return invalid;
        const items = await Promise.all(result.items.map((it) => convertItem(job, it, {
          lang, ids: batchIds,
        })));
        return { ...result, items };
      });
      if (run.error) return { error: run.error, job: run.job };
      return { job: run.job, items: run.results.flatMap((r) => r.items) };
    },

    /**
     * Writes translated content to DA, merging html into an existing page.
     * @returns {Promise<{ ok: true, written: boolean, status?: number, report?: object }
     *   |{ error: object }>}
     */
    async write({
      org, site, path, content, fileType,
    }) {
      let body = content;
      let report;
      if (fileType === 'html') {
        const target = await source.read(org, site, path);
        if (target.error) return target;
        const merged = await merge.applyCopy({
          source: content, target: target.text, path: `/${org}/${site}${path}`,
        });
        report = merged?.report;
        if (merged?.html === null) return clean({ ok: true, written: false, report });
        if (typeof merged?.html !== 'string') return fail('merge-error', `merge returned no page for ${path}`);
        body = merged.html;
      }
      const saved = await source.write(org, site, path, body, fileType);
      if (saved.error) return saved;
      return clean({ ...saved, written: true, report });
    },
  };
}
