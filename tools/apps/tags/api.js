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
/* eslint-disable import/no-unresolved */

import {
  DA_ORIGIN, AEM_API, resolveTaxonomyLocation, fetchTaxonomySheet, saveTaxonomySheet,
  taxonomyAdminUrl,
} from './taxonomy.js';
import { createLister, createPacedFetch, crawlHtml } from '../../plugins/fragments/source.js';

// daFetch ensures a fresh IMS token is used on every request (handles token expiry)
const { daFetch } = await import('https://da.live/nx/utils/daFetch.js');
const { crawl } = await import('https://da.live/nx/public/utils/tree.js');

export { DA_ORIGIN, resolveTaxonomyLocation };

// Bounded page-fetch concurrency for bulk search, and crawl's own request
// throttle — kept modest so a large-site search doesn't hammer DA admin.
const FETCH_CONCURRENCY = 6;
const CRAWL_THROTTLE = 20;

/**
 * App-side convenience wrapper: this app runs directly on da.live, so it
 * always fetches with its own top-level `daFetch` import (see
 * `fetchTaxonomySheet` in `taxonomy.js` for why the plugin can't do the same).
 * @param {string} sourceUrl
 * @returns {Promise<{ok: boolean, status: number, sheet: Object|null}>}
 */
export async function fetchTaxonomy(sourceUrl) {
  return fetchTaxonomySheet(daFetch, sourceUrl);
}

/**
 * Saves a taxonomy sheet to DA source.
 * @param {string} sourceUrl
 * @param {Object} sheet `{ total, limit, offset, data }` envelope
 * @returns {Promise<{success: boolean, status?: number, error?: string}>}
 */
export async function saveTaxonomy(sourceUrl, sheet) {
  return saveTaxonomySheet(daFetch, sourceUrl, sheet);
}

/**
 * Runs the AEM Admin API preview step for a resource, so `.aem.page` (and,
 * after `publishTaxonomy`, `.aem.live`) reflect the saved source.
 * @param {Object} location From `resolveTaxonomyLocation`
 */
export async function previewTaxonomy(location) {
  try {
    const response = await daFetch(taxonomyAdminUrl('preview', location), { method: 'POST' });
    return { success: response.ok, status: response.status };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

/**
 * Publishes a previewed resource live.
 * @param {Object} location From `resolveTaxonomyLocation`
 */
export async function publishTaxonomy(location) {
  try {
    const response = await daFetch(taxonomyAdminUrl('live', location), { method: 'POST' });
    return { success: response.ok, status: response.status };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

export async function fetchSiteList(org) {
  try {
    const response = await daFetch(`${DA_ORIGIN}/list/${org}/`);
    if (!response.ok) return [];
    const items = await response.json();
    if (!Array.isArray(items)) return [];
    return items.filter((item) => !item.ext).map((item) => item.name);
  } catch {
    return [];
  }
}

/**
 * Checks a page's DA source markup for a metadata block entry naming the
 * given tag path. Assumes the standard EDS block markup — a `.metadata`
 * block whose rows are `<div><div>Key</div><div>Value</div></div>` — with a
 * `Tags` row (case-insensitive) holding a comma-separated list of tag paths.
 * @param {string} html Raw DA source HTML for a page
 * @param {string} tagPath Exact tag path to look for, e.g. `Article Types/Race Recap`
 * @returns {boolean}
 */
function pageHasTag(html, tagPath) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const metadataBlock = doc.querySelector('.metadata');
  if (!metadataBlock) return false;

  return Array.from(metadataBlock.querySelectorAll(':scope > div')).some((row) => {
    const cells = row.querySelectorAll(':scope > div');
    const key = cells[0]?.textContent.trim().toLowerCase();
    if (key !== 'tags') return false;
    const value = cells[1]?.textContent || '';
    return value.split(',').map((v) => v.trim()).includes(tagPath);
  });
}

/**
 * Lazily crawls a site (or a subfolder of it) for pages whose metadata block
 * lists the given tag. Nothing runs until called — there's no background or
 * automatic indexing.
 * @param {Object} params
 * @param {string} params.org
 * @param {string} params.repo
 * @param {string} params.rootPath Site-relative subfolder to scope the crawl to, e.g. `/blog`
 * @param {string} params.tagPath Exact tag path to search for
 * @param {Function} [params.onProgress] Called with `{ checked, total, matched, failed }`
 *   after each page is checked
 * @param {boolean} [params.hlx6] The site runs on Helix 6: list and read pages
 *   on the source bus, at its rate limit
 * @param {string} [params.token] IMS token, for the source bus lister
 * @returns {Promise<{ total: number, matches: string[], failed: number }>}
 */
export async function searchPagesForTag({
  org, repo, rootPath = '/', tagPath, onProgress, hlx6 = false, token,
}) {
  const scoped = rootPath === '/' ? '' : rootPath.replace(/\/$/, '');
  let files = [];

  if (hlx6) {
    const list = createLister({
      org, repo, token, hlx6, fetchFn: daFetch,
    });
    files = await crawlHtml(list, org, repo, scoped);
  } else {
    const { results } = crawl({
      path: `/${org}/${repo}${scoped}`,
      callback: (file) => {
        if (file.path.endsWith('.html')) files.push(file);
      },
      throttle: CRAWL_THROTTLE,
    });
    await results;
  }

  const readSource = hlx6 ? createPacedFetch({ fetchFn: daFetch }) : daFetch;
  const sourceRoot = hlx6 ? `${AEM_API}/${org}/sites/${repo}/source` : `${DA_ORIGIN}/source/${org}/${repo}`;
  const orgRepoPrefix = new RegExp(`^/${org}/${repo}`);
  const matches = [];
  let checked = 0;
  let failed = 0;

  async function checkFile(file) {
    const relativePath = file.path.replace(orgRepoPrefix, '');
    try {
      const response = await readSource(`${sourceRoot}${relativePath}`);
      if (!response?.ok) {
        failed += 1;
        return;
      }
      const html = await response.text();
      if (pageHasTag(html, tagPath)) matches.push(relativePath);
    } catch {
      failed += 1;
    } finally {
      checked += 1;
      onProgress?.({
        checked, total: files.length, matched: matches.length, failed,
      });
    }
  }

  const queue = [...files];
  async function worker() {
    while (queue.length > 0) {
      const file = queue.shift();
      // eslint-disable-next-line no-await-in-loop
      await checkFile(file);
    }
  }
  await Promise.all(Array.from({ length: FETCH_CONCURRENCY }, worker));

  return { total: files.length, matches, failed };
}
