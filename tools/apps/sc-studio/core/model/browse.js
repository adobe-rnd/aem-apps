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
/*
 * Browse's rules, as Experience Workspace's file explorer (da-live canvas/ew-file-explorer) has
 * them. Paths are site-relative ('/folder/page'); the site's root folder is ''.
 */

/** The folders on the way to a path, root first: '/a/b/page' → ['', '/a', '/a/b']. */
export function ancestors(path) {
  const parts = String(path ?? '').split('/').filter(Boolean);
  return ['', ...parts.slice(0, -1).map((_, i) => `/${parts.slice(0, i + 1).join('/')}`)];
}

/** A search result's folder, as its hint: '/a/b/page' → 'a/b'; at the root, ''. */
export function folderHint(path) {
  const parts = String(path ?? '').split('/').filter(Boolean);
  return parts.slice(0, -1).join('/');
}

/** The files whose name contains the term, case ignored. */
export function matching(files, term) {
  const q = String(term ?? '').trim().toLowerCase();
  if (!q) return [];
  return files.filter((f) => f.name.toLowerCase().includes(q));
}

/**
 * Lists every folder of the site, a few at a time, and reports the files as they're found
 * (as EW's search crawls the site). Stops when `cancelled()` turns true.
 * @param {(folder: string) => Promise<{ name: string, path: string, folder: boolean }[]>} list
 * @param {{ onFiles: (files: object[]) => void, cancelled?: () => boolean, parallel?: number }} o
 */
export async function crawl(list, { onFiles, cancelled = () => false, parallel = 4 }) {
  const queue = [''];
  while (queue.length && !cancelled()) {
    const batch = queue.splice(0, parallel);
    // eslint-disable-next-line no-await-in-loop
    const listed = await Promise.all(batch.map((folder) => list(folder).catch(() => [])));
    if (cancelled()) return;
    const items = listed.flat();
    queue.push(...items.filter((i) => i.folder).map((i) => i.path));
    onFiles(items.filter((i) => !i.folder));
  }
}
