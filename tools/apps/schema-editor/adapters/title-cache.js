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

const PREFIX = 'schema-editor:title:';

/**
 * Remembers schema titles across visits, so the browse list shows them before each schema is
 * read again. A title is kept with the schema's `lastModified` and is only given back for that
 * same version. `storage()` returns a Web Storage (localStorage); where it is unavailable or
 * full, nothing is cached.
 */
// eslint-disable-next-line import/prefer-default-export
export function createTitleCache(storage) {
  const keyOf = ({ org, site, name }) => `${PREFIX}${org}/${site}/${name}`;
  const store = () => {
    try {
      return storage();
    } catch {
      return undefined;
    }
  };

  return {
    get({
      org, site, name, lastModified,
    }) {
      if (!lastModified) return undefined;
      try {
        const stored = store()?.getItem(keyOf({ org, site, name }));
        if (stored == null) return undefined;
        const entry = JSON.parse(stored);
        return entry?.lastModified === lastModified && typeof entry.title === 'string'
          ? entry.title : undefined;
      } catch {
        return undefined;
      }
    },
    set({
      org, site, name, lastModified,
    }, title) {
      if (!lastModified || typeof title !== 'string') return;
      try {
        store()?.setItem(keyOf({ org, site, name }), JSON.stringify({ lastModified, title }));
      } catch {
        // Storage full or blocked: the title is read again next time.
      }
    },
    /** Forgets the titles of a site's schemas other than `names` (deleted or renamed ones). */
    keepOnly({ org, site }, names) {
      const prefix = keyOf({ org, site, name: '' });
      const keep = new Set(names.map((name) => keyOf({ org, site, name })));
      try {
        const local = store();
        if (!local) return;
        const stale = Array.from({ length: local.length }, (_, i) => local.key(i))
          .filter((key) => key?.startsWith(prefix) && !keep.has(key));
        stale.forEach((key) => local.removeItem(key));
      } catch {
        // Blocked storage: nothing to forget.
      }
    },
  };
}
