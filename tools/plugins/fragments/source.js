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

// Content listing for the fragment picker. Legacy DA sites list through
// admin.da.live; Helix 6 sites keep their content in the AEM source bus
// (api.aem.live), which admin.da.live doesn't see. Both are normalized to the
// DA list shape: { path: '/org/repo/a/b.html', name: 'b', ext: 'html' } for
// files and { path: '/org/repo/a', name: 'a' } for folders.

const DA_ADMIN = 'https://admin.da.live';
const AEM_API = 'https://api.aem.live';
const HLX_ADMIN = 'https://admin.hlx.page';
const LOCALE_PATTERN = /^[a-z]{2}(-[a-z]{2,4})?$/i;

export function isLocaleFolder(name) {
  return LOCALE_PATTERN.test(name);
}

function stripOrgRepoPrefix(path, org, repo) {
  const prefix = `/${org}/${repo}`;
  return path.startsWith(prefix) ? path.substring(prefix.length) || '/' : path;
}

function isFolderItem(item) {
  return !item.ext && !item.name.includes('.') && item.name !== 'drafts';
}

/**
 * Whether the site runs on Helix 6 (content in the source bus). The admin
 * ping announces it with the X-API-Upgrade-Available header.
 * @param {string} org
 * @param {string} repo
 * @param {Function} [fetchFn]
 * @returns {Promise<boolean>}
 */
export async function isHlx6(org, repo, fetchFn = fetch) {
  try {
    const resp = await fetchFn(`${HLX_ADMIN}/ping/${org}/${repo}`);
    return resp.headers.get('x-api-upgrade-available') !== null;
  } catch {
    return false;
  }
}

function toDaItem(org, repo, folderPath, item) {
  const isFolder = item['content-type'] === 'application/folder' || item.name.endsWith('/');
  const name = item.name.replace(/\/$/, '');
  const path = `/${org}/${repo}${folderPath}/${name}`;
  if (isFolder) return { path, name };
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return { path, name };
  return { path, name: name.substring(0, dot), ext: name.substring(dot + 1) };
}

// The source bus allows 10 requests per second per site, averaged over 10 s.
// A new URL also costs a counted CORS preflight. Over the limit, every call of
// the site gets a 429 for 60 s, and a 429 on the preflight surfaces as a
// network error. The editor and other apps share the limit, so stay well below,
// and slow down when x-ratelimit-rate (the site's requests so far in the
// current 10 s window divided by 10, others' included) reaches 70% of the limit.
const HLX6_CONCURRENCY = 4;
const COUNTED_PER_SECOND = 6;
const COUNTED_PER_LISTING = 2;
const HLX6_MIN_INTERVAL_MS = Math.ceil((1000 * COUNTED_PER_LISTING) / COUNTED_PER_SECOND);
const SLOW_AT_SHARE = 0.7;
const SLOW_MS = 2000;
const PENALTY_MS = 60000;
const MAX_PAUSES = 2;
const RETRY_DELAYS_MS = [1000, 2000, 4000];

const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function createLimiter(max) {
  let active = 0;
  const waiting = [];
  return async (task) => {
    if (active < max) active += 1;
    else await new Promise((resolve) => { waiting.push(resolve); });
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}

function getPenaltyMs(resp) {
  if (!resp) return PENALTY_MS;
  if (resp.status !== 429) return 0;
  const seconds = parseInt(resp.headers.get('retry-after'), 10);
  return seconds > 0 ? seconds * 1000 : PENALTY_MS;
}

function isNearLimit(resp) {
  if (!resp) return false;
  const rate = parseFloat(resp.headers.get('x-ratelimit-rate'));
  const limit = parseFloat(resp.headers.get('x-ratelimit-limit'));
  return limit > 0 && rate >= limit * SLOW_AT_SHARE;
}

/**
 * Creates a folder lister for the site.
 * @param {object} opts
 * @param {string} opts.org
 * @param {string} opts.repo
 * @param {string} opts.token IMS token from the DA SDK
 * @param {boolean} opts.hlx6 list from the source bus instead of admin.da.live
 * @param {Function} [opts.fetchFn]
 * @param {number} [opts.concurrency] max parallel source bus requests
 * @param {Function} [opts.sleep] delay function used for pacing and retries
 * @param {Function} [opts.now] clock used for pacing
 * @param {Function} [opts.onPause] called when the source bus rate limit
 *   pauses all listings
 * @param {Function} [opts.onFail] called with the site-relative path of a
 *   source bus folder that couldn't be listed
 * @returns {(path: string) => Promise<{ok: boolean, items: object[]}>} lists a
 *   site-relative folder path ('' for the root, '/fragments', ...)
 */
export function createLister({
  org, repo, token, hlx6, fetchFn = fetch, concurrency = HLX6_CONCURRENCY,
  sleep = defaultSleep, now = Date.now, onPause = () => {}, onFail = () => {},
}) {
  const headers = { Authorization: `Bearer ${token}` };
  const limit = createLimiter(concurrency);
  let nextStart = 0;
  let pausedUntil = 0;
  let pauses = 0;
  let gaveUp = false;

  // Check again after each sleep: a pause can move nextStart meanwhile.
  const pace = async () => {
    for (let wait = nextStart - now(); wait > 0 && !gaveUp; wait = nextStart - now()) {
      // eslint-disable-next-line no-await-in-loop
      await sleep(wait);
    }
    nextStart = now() + HLX6_MIN_INTERVAL_MS;
  };

  // Once the pause budget is spent, nothing more is sent.
  const pause = (ms) => {
    const time = now();
    if (time >= pausedUntil) {
      if (pauses >= MAX_PAUSES) {
        gaveUp = true;
        return;
      }
      pauses += 1;
      onPause();
    }
    pausedUntil = Math.max(pausedUntil, time + ms);
    nextStart = Math.max(nextStart, pausedUntil);
  };

  const fetchSource = (url) => limit(async () => {
    let retries = 0;
    while (!gaveUp) {
      // eslint-disable-next-line no-await-in-loop
      await pace();
      if (gaveUp) return null;
      let resp = null;
      try {
        // eslint-disable-next-line no-await-in-loop
        resp = await fetchFn(url, { headers });
      } catch {
        // a 429 on the preflight
      }
      if (isNearLimit(resp)) nextStart = Math.max(nextStart, now() + SLOW_MS);
      const penaltyMs = getPenaltyMs(resp);
      if (penaltyMs) {
        pause(penaltyMs);
      } else if (resp.status !== 503 || retries >= RETRY_DELAYS_MS.length) {
        return resp;
      } else {
        // eslint-disable-next-line no-await-in-loop
        await sleep(RETRY_DELAYS_MS[retries]);
        retries += 1;
      }
    }
    return null;
  });

  return async (path) => {
    const folderPath = (path || '').replace(/\/$/, '');
    const resp = hlx6
      ? await fetchSource(`${AEM_API}/${org}/sites/${repo}/source${folderPath}/`)
      : await fetchFn(`${DA_ADMIN}/list/${org}/${repo}${folderPath}`, { headers });
    const body = resp?.ok ? await resp.json().catch(() => undefined) : undefined;
    if (body === undefined) {
      if (hlx6 && resp?.status !== 404) onFail(folderPath || '/');
      return { ok: false, items: [] };
    }
    if (!Array.isArray(body)) return { ok: true, items: [] };
    if (!hlx6) return { ok: true, items: body };
    const items = body
      .filter((item) => item.name && !item.name.startsWith('.'))
      .map((item) => toDaItem(org, repo, folderPath, item));
    return { ok: true, items };
  };
}

/**
 * Recursively collects the .html files below a site-relative folder.
 * @param {Function} list lister from createLister
 * @param {string} org
 * @param {string} repo
 * @param {string} path site-relative folder path
 * @returns {Promise<object[]>} DA-shaped file items
 */
export async function crawlHtml(list, org, repo, path) {
  const files = [];
  const folders = [path];
  while (folders.length) {
    const batch = folders.splice(0, folders.length);
    // eslint-disable-next-line no-await-in-loop
    const results = await Promise.all(batch.map((folder) => list(folder)));
    results.forEach(({ items }) => {
      items.forEach((item) => {
        if (item.ext) {
          if (item.ext === 'html') files.push(item);
        } else {
          folders.push(stripOrgRepoPrefix(item.path, org, repo));
        }
      });
    });
  }
  return files;
}

/**
 * Discover all "fragments" folders at levels 0, 1, or 2
 * @param {string} org - Organization name
 * @param {string} repo - Repository name
 * @param {Function} list - lister from createLister
 * @returns {Promise<Array>} Array of discovered fragment roots with metadata
 */
export async function discoverFragmentRoots(org, repo, list) {
  const roots = [];

  try {
    const { ok } = await list('/fragments');
    if (ok) {
      roots.push({
        path: '/fragments',
        locale: null,
        depth: 1,
        label: '/fragments',
      });
    }
  } catch (error) {
    // Ignore
  }

  try {
    const { ok, items } = await list('');
    if (ok) {
      const folders = items.filter(isFolderItem);

      const level1Checks = folders.map(async (folder) => {
        const folderPath = stripOrgRepoPrefix(folder.path || `/${folder.name}`, org, repo);
        const folderName = folder.name;

        try {
          const frag = await list(`${folderPath}/fragments`);
          if (frag.ok) {
            const locale = isLocaleFolder(folderName) ? folderName : null;
            roots.push({
              path: `${folderPath}/fragments`,
              locale,
              depth: 2,
              label: `${folderPath}/fragments`,
            });
          }
        } catch (err) {
          // Ignore
        }
      });

      await Promise.all(level1Checks);

      const level2Checks = folders.map(async (folder) => {
        const folderPath = stripOrgRepoPrefix(folder.path || `/${folder.name}`, org, repo);

        try {
          const sub = await list(folderPath);

          if (sub.ok) {
            const subFolders = sub.items.filter(isFolderItem);

            const level2FragmentChecks = subFolders.map(async (subFolder) => {
              const subFolderPath = stripOrgRepoPrefix(
                subFolder.path || `${folderPath}/${subFolder.name}`,
                org,
                repo,
              );

              try {
                const frag = await list(`${subFolderPath}/fragments`);
                if (frag.ok) {
                  const pathSegments = subFolderPath.split('/').filter(Boolean);
                  const locale = pathSegments.length === 2 && isLocaleFolder(pathSegments[1])
                    ? pathSegments[1] : null;
                  roots.push({
                    path: `${subFolderPath}/fragments`,
                    locale,
                    depth: 3,
                    label: `${subFolderPath}/fragments`,
                  });
                }
              } catch (err) {
                // Ignore
              }
            });

            await Promise.all(level2FragmentChecks);
          }
        } catch (err) {
          // Ignore
        }
      });

      await Promise.all(level2Checks);
    }
  } catch (error) {
    // Ignore
  }

  return roots.sort((a, b) => {
    if (!a.locale && b.locale) return -1;
    if (a.locale && !b.locale) return 1;
    return a.label.localeCompare(b.label);
  });
}
