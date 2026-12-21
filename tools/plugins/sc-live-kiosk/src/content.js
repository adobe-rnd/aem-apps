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
 * Where the website gets its content: the published list and records, from the delivery origin.
 *
 * Production reads only these. `use(source)` adds a second source in front of them: the preview
 * adapter (`preview.js`) plugs the editor's draft in this way, so the rest of the site never knows
 * whether it renders published content or an unsaved draft.
 */

/** Where the published content lives. Swap it for your delivery origin (it must allow CORS). */
export const CONTENT_ROOT = new URL('../content', import.meta.url).href;

/**
 * A content source that takes precedence over the published content.
 * @typedef {object} ContentSource
 * @property {(path: string) => object | undefined} record the data to show for `path` instead of
 *   the published record, or undefined to show the published one
 * @property {(items: object[]) => object[]} list the list to show instead of `items`
 * @property {(onChange: () => void) => () => void} subscribe calls `onChange` when its content
 *   changes; returns an unsubscribe function
 */

/**
 * @param {object} [opts]
 * @param {string} [opts.root] the delivery origin and folder, without a trailing slash
 * @param {(url: string) => Promise<object | null>} [opts.fetchJson] null for a missing document
 */
export function createContent({
  root = CONTENT_ROOT,
  fetchJson = async (url) => {
    const response = await fetch(url);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
  },
} = {}) {
  const published = new Map();
  const listeners = new Set();
  let index;
  let source = null;
  let unsubscribe = () => {};

  const notify = () => listeners.forEach((listener) => listener());

  return {
    /** The roasts for the menu, from the site's index. */
    async list() {
      index ??= fetchJson(`${root}/query-index.json`).then((json) => json?.data ?? [], (error) => {
        index = undefined;
        throw error;
      });
      const rows = await index;
      return source ? source.list(rows) : rows;
    },

    /** The data of the record at `path`, or null when it isn't published. */
    async record(path) {
      const override = source?.record(path);
      if (override !== undefined) return override;
      if (!published.has(path)) {
        published.set(path, fetchJson(`${root}${path}.json`).then((json) => json?.data ?? null, (error) => {
          published.delete(path);
          throw error;
        }));
      }
      return published.get(path);
    },

    /** Puts `next` in front of the published content; null removes it. */
    use(next) {
      unsubscribe();
      source = next;
      unsubscribe = next ? next.subscribe(notify) : () => {};
      notify();
    },

    /** Calls `listener` when the content to show changes. Returns an unsubscribe function. */
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
