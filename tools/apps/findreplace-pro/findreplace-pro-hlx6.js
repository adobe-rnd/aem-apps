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

// FindReplace Pro on a Helix 6 site. Content lives in the AEM source bus on
// api.aem.live. admin.da.live answers version calls on such a site with 410
// and admin.hlx.page can't preview a page from the source bus, so the app
// lists, reads, saves, versions, previews and publishes on api.aem.live itself,
// as da.live's nx2 `source`, `versions` and `aem` helpers do.
//
// Every call goes through pacedAemApiFetch, which keeps to the site's rate
// limit and waits while the site is limited. Source paths are DA paths
// (`/org/site/en/index.html`, as the app holds them), preview and live paths
// are site-relative (`/en/index`).

import {
  adminUrl, aemApiUrl, createSourceVersion, isAemApiUrl, isRateLimited, pacedAemApiFetch,
  SITE_BUSY, watchAemApiJob,
} from '../../shared/hlx6.js';

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

// A page path for a bulk request. The source bus lists an index page by its
// folder (`/en/index` is `/en/`), and a bulk request names pages as it lists them.
export const toBulkPath = (path) => path.replace(/(^|\/)index$/, '$1');

// A source bus entry as a DA list item: { path, name } for a folder,
// { path, name, ext, lastModified } for a file, with the DA path. The
// fragments plugin shapes the same entries without `lastModified`, which the
// "Modified since" filter needs here.
export function toDaItem(org, site, folderPath, entry) {
  const isFolder = entry['content-type'] === 'application/folder' || entry.name.endsWith('/');
  const name = entry.name.replace(/\/$/, '');
  const path = `/${org}/${site}${folderPath}/${name}`;
  const dot = name.lastIndexOf('.');
  if (isFolder || dot <= 0) return { path, name };
  const item = { path, name: name.slice(0, dot), ext: name.slice(dot + 1) };
  const modified = Date.parse(entry['last-modified']);
  if (!Number.isNaN(modified)) item.lastModified = modified;
  return item;
}

/**
 * The calls FindReplace Pro makes on one Helix 6 site.
 * @param {Object} options
 * @param {string} options.org
 * @param {string} options.site
 * @param {Function} [options.fetchFn] - fetch that sends the user's token
 */
export function createHlx6Client({ org, site, fetchFn = fetch }) {
  const prefix = `/${org}/${site}`;
  // `/org/site/en/index.html` -> `/en/index.html`, `/org/site` -> ``
  const relative = (path) => {
    if (path === prefix) return '';
    const rest = path.startsWith(`${prefix}/`) ? path.slice(prefix.length) : path;
    return rest.startsWith('/') ? rest : `/${rest}`;
  };
  const sourceUrl = (path) => aemApiUrl(org, site, `source${encodePath(relative(path))}`);

  /**
   * Lists one folder. Hidden entries (`.da`) are left out.
   * @param {string} folderPath - DA path of the folder
   * @returns {Promise<{ok: boolean, status: number, items: Object[], error?: string}>}
   *   `error` is set when the site is rate-limited or answers with no listing
   */
  async function list(folderPath) {
    const folder = relative(folderPath).replace(/\/+$/, '');
    const resp = await pacedAemApiFetch(fetchFn, aemApiUrl(org, site, `source${encodePath(folder)}/`));
    if (!resp.ok) {
      return {
        ok: false, status: resp.status, items: [], ...(isRateLimited(resp) && { error: SITE_BUSY }),
      };
    }
    const entries = await resp.json().catch(() => null);
    if (!Array.isArray(entries)) {
      return {
        ok: false, status: resp.status, items: [], error: 'The site returned an invalid folder listing.',
      };
    }
    const items = entries
      .filter((entry) => entry.name && !entry.name.startsWith('.'))
      .map((entry) => toDaItem(org, site, folder, entry));
    return { ok: true, status: resp.status, items };
  }

  /**
   * Calls back once for every file below the folders, subfolders included, while
   * it lists the folders, at most `concurrency` callbacks and listings at a time.
   * A folder that is missing counts as empty; other folders it can't list (or
   * whose listing it can't read), and callbacks that throw, come back in `errors`.
   * @param {string[]} folderPaths - DA paths
   * @param {(file: Object) => unknown} callback
   * @param {Object} [options]
   * @param {AbortSignal} [options.signal] - stops listing and calling back
   * @param {number} [options.concurrency]
   * @returns {Promise<{errors: Object[]}>}
   */
  async function crawl(folderPaths, callback, { signal, concurrency = 10 } = {}) {
    const folders = [...folderPaths];
    const files = [];
    const seen = new Set();
    const errors = [];
    let active = 0;

    const visit = async (file) => {
      try {
        await callback(file);
      } catch (error) {
        errors.push({ path: file.path, error: error.message });
      }
    };
    const expand = async (folder) => {
      try {
        const {
          ok, status, items, error,
        } = await list(folder);
        if (!ok) {
          if (status !== 404) errors.push({ path: folder, status, ...(error && { error }) });
          return;
        }
        items.forEach((item) => {
          if (!item.ext) folders.push(item.path);
          else if (!seen.has(item.path)) {
            seen.add(item.path);
            files.push(item);
          }
        });
      } catch (error) {
        // No answer at all, as a status of 0
        errors.push({ path: folder, status: 0, error: error.message });
      }
    };

    await new Promise((resolve) => {
      const next = () => {
        while (active < concurrency && !signal?.aborted && (files.length || folders.length)) {
          active += 1;
          // eslint-disable-next-line no-loop-func
          (files.length ? visit(files.shift()) : expand(folders.shift())).finally(() => {
            active -= 1;
            next();
          });
        }
        if (!active && (signal?.aborted || !(files.length || folders.length))) resolve();
      };
      next();
    });
    return { errors };
  }

  /** @returns {Promise<Response>} the source of a page or sheet */
  const read = (path) => pacedAemApiFetch(fetchFn, sourceUrl(path));

  /**
   * Saves a page (or sheet) over its source. The source bus refuses HTML it
   * can't parse or without a `<main>`.
   * @returns {Promise<Response>}
   */
  const save = (path, content) => pacedAemApiFetch(fetchFn, sourceUrl(path), {
    method: 'POST',
    headers: { 'Content-Type': path.toLowerCase().endsWith('.json') ? 'application/json' : 'text/html' },
    body: content,
  }, { idempotent: true });

  /** @returns {Promise<Response>} 201 once the version exists */
  const createVersion = (path, label) => createSourceVersion(
    fetchFn,
    org,
    site,
    encodePath(relative(path)).slice(1),
    label,
  );

  /**
   * The versions of a source as DA lists them: `url` of the version, its
   * `label` (the version comment) and `timestamp`, newest first. Versions made
   * within the same second come the later one first (version ids sort by time).
   * @returns {Promise<Object[]|null>} null when the list can't be read
   */
  async function listVersions(path) {
    const url = `${sourceUrl(path)}/.versions`;
    const resp = await pacedAemApiFetch(fetchFn, url);
    const versions = resp.ok ? await resp.json().catch(() => null) : null;
    if (!Array.isArray(versions)) return null;
    return versions
      .map((entry) => ({
        id: entry.version,
        url: `${url}/${entry.version}`,
        label: entry['version-comment'],
        timestamp: Date.parse(entry['version-date']),
      }))
      .sort((a, b) => (b.timestamp - a.timestamp) || (a.id < b.id ? 1 : -1))
      .map(({ id, ...version }) => version);
  }

  /** @returns {Promise<Response>} the content of a version, by its `url` */
  const readUrl = async (url) => (
    isAemApiUrl(url) ? pacedAemApiFetch(fetchFn, url) : new Response(null, { status: 400 })
  );

  const operate = (operation, path, method) => pacedAemApiFetch(
    fetchFn,
    adminUrl(operation, { org, site, path: encodePath(path) }, true),
    { method },
  );

  /**
   * Previews, publishes or unpublishes one page.
   * @param {string} path - site-relative path without extension, e.g. `/en/index`
   * @returns {Promise<Response>}
   */
  const preview = (path) => operate('preview', path, 'POST');
  const publish = (path) => operate('live', path, 'POST');
  const unpublish = (path) => operate('live', path, 'DELETE');

  /**
   * Previews or publishes pages as one job. Without `forceAsync` the API host
   * runs up to 150 paths within the request and keeps no job to watch.
   * @param {'preview'|'live'} operation
   * @param {string[]} paths - site-relative paths without extension (an index
   *   page by its folder in the request, see toBulkPath)
   * @returns {Promise<Response>} `{ job, links }`
   */
  const bulk = (operation, paths) => pacedAemApiFetch(
    fetchFn,
    adminUrl(operation, { org, site, path: '/' }, true),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceUpdate: true, forceAsync: true, paths: paths.map(toBulkPath) }),
    },
    { idempotent: true },
  );

  /**
   * Watches a bulk job by the `links.self` of its answer (see watchAemApiJob).
   * A link that isn't on the API host is not followed, so the token goes nowhere else.
   */
  const watchJob = (selfUrl, options) => (isAemApiUrl(selfUrl)
    ? watchAemApiJob(fetchFn, `${selfUrl}/details`, options)
    : Promise.resolve({ state: 'refused', error: 'The job link points to an unexpected host.' }));

  return {
    list,
    crawl,
    read,
    save,
    createVersion,
    listVersions,
    readUrl,
    preview,
    publish,
    unpublish,
    bulk,
    watchJob,
  };
}
