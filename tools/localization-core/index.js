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
import { addDnt, removeDnt } from './dnt/dnt.js';
import { callConnector, loadConnector } from './connector.js';
import createSource from './da.js';

const PATH_PATTERN = /^\/.*\.(html|json)$/;

function fail(code, message) {
  return { error: { code, message } };
}

function clean(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

function splitPath(path) {
  const dot = path.lastIndexOf('.');
  return { base: path.slice(0, dot), fileType: path.slice(dot + 1) };
}

/**
 * Creates a stateless localization core. The caller persists the `job` objects.
 * @param {object} deps
 * @param {Function} deps.fetch DA-authenticated fetch for admin.da.live and api.aem.live.
 * @param {Function} [deps.publicFetch] Unauthenticated fetch for connector.json and the
 *   backend ping. Defaults to globalThis.fetch.
 * @param {string|Function} [deps.backend] 'helix5' | 'helix6' | (org, site) => backend.
 *   Skips the ping.
 * @param {Function} [deps.sleep] Waits ms for throttling and retries. Defaults to setTimeout.
 * @param {{ now: Function }} [deps.clock] Defaults to Date.now.
 * @param {Function} [deps.importModule] Loads connector.js. Defaults to dynamic import.
 * @param {{ egress: Function }} deps.gateway Performs connector egress.
 * @param {Function} deps.DOMParser Passed to DNT.
 * @param {{ applyCopy: Function }} deps.merge MergeEngine-like page merger.
 * @param {{ info: Function, warn: Function, error: Function }} [deps.log]
 * @param {string} [deps.daOrigin] Defaults to https://admin.da.live.
 * @param {number} [deps.callTimeoutMs] Connector call timeout. Defaults to 30 s.
 */
export default function createLocalizationCore(deps) {
  const {
    DOMParser, merge,
  } = deps;
  const source = createSource(deps);

  const call = (connector, method, input, org, site) => callConnector(deps, {
    connector, method, input, org, site,
  });

  const jobCall = (connector, method, job, input) => call(
    connector,
    method,
    clean({ ...input, state: job.state }),
    job.org,
    job.site,
  );

  const badItems = (method, result) => (Array.isArray(result.items)
    ? null
    : fail('vendor-error', `connector ${method} returned items that are not an array`));

  const nextState = (job, result) => ('state' in result ? result.state : job.state);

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

    loadConnector: (baseUrl) => loadConnector(deps, baseUrl),

    languages: ({
      connector, options, org, site,
    }) => call(connector, 'languages', { options }, org, site),

    /**
     * Reads DA pages, applies DNT and submits them to the connector.
     * @returns {Promise<{ job: object }|{ error: object }>}
     */
    async submit({
      connector, options, org, site, paths, sourceLang, targets, title,
      dntConfig = {}, submitOptions, dueDate, sourceRoot,
    }) {
      const read = await readItems({
        org, site, paths, sourceLang, dntConfig, sourceRoot,
      });
      if (read.error) return read;
      const submissionKey = crypto.randomUUID();
      const result = await call(connector, 'submit', clean({
        options, submitOptions, title, items: read.items, targets, dueDate, submissionKey,
      }), org, site);
      if (result.error) return result;
      return {
        job: {
          connector: { id: connector.id, version: connector.version, baseUrl: connector.baseUrl },
          org,
          site,
          sourceLang,
          targets,
          submissionKey,
          items: read.entries,
          state: result.state,
          jobs: result.jobs,
        },
      };
    },

    async status({ connector, options, job }) {
      const result = await jobCall(connector, 'status', job, { options });
      if (result.error) return result;
      const invalid = badItems('status', result);
      if (invalid) return invalid;
      return clean({
        job: { ...job, state: nextState(job, result) },
        items: result.items,
        progress: result.progress,
      });
    },

    /**
     * Fetches translations for a language and strips DNT markup.
     * @returns {Promise<{ job: object, items: object[] }|{ error: object }>}
     */
    async fetch({
      connector, options, job, lang, ids = job.items.map((i) => i.id),
    }) {
      const result = await jobCall(connector, 'fetch', job, { options, lang, ids });
      if (result.error) return result;
      const invalid = badItems('fetch', result);
      if (invalid) return invalid;
      const items = await Promise.all(result.items.map((it) => convertItem(job, it, {
        lang, ids,
      })));
      return { job: { ...job, state: nextState(job, result) }, items };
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
