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
/**
 * One listing, from DA (admin.da.live/list) or the Source Bus (api.aem.live),
 * as { name, path, folder }.
 */
// eslint-disable-next-line import/prefer-default-export
export function listingItems(json, folder, sourceBus) {
  const items = Array.isArray(json) ? json : [];
  return items.map((item) => {
    if (sourceBus) {
      const raw = String(item?.name ?? '');
      const isFolder = raw.endsWith('/') || item?.['content-type'] === 'application/folder';
      const name = raw.replace(/\/$/, '').replace(/\.html$/, '');
      const ext = isFolder ? '' : (raw.match(/\.([a-z0-9]+)$/i)?.[1] ?? '');
      return {
        name, path: `${folder}/${name}`, folder: isFolder, ext,
      };
    }
    const ext = item?.ext ?? '';
    return {
      name: String(item?.name ?? ''), path: `${folder}/${item?.name}`, folder: !ext, ext,
    };
  })
    .filter((i) => i.name && !i.name.startsWith('.') && (i.folder || i.ext === 'html'))
    // folders and files together, as Experience Workspace's Browse
    .sort((a, b) => a.name.localeCompare(b.name));
}
