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
export const PATH_PATTERN = /^\/.*\.(html|json)$/;

/** Drops the keys whose value is undefined. */
export function clean(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

/** `html` or `json` from a path that matches PATH_PATTERN. */
export const fileTypeOf = (path) => path.slice(path.lastIndexOf('.') + 1);

/** The SHA-256 of a text, as hex. */
export async function hashText(text) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Runs `fn` on each entry in order and stops at the first `{ error }`.
 * @returns {Promise<{ results: object[], error?: object, partial?: object }>}
 */
export function inSequence(list, fn) {
  return list.reduce(async (prev, entry, i) => {
    const done = await prev;
    if (done.error) return done;
    const result = await fn(entry, i);
    return result.error
      ? { ...done, error: result.error, partial: result.partial }
      : { ...done, results: [...done.results, result] };
  }, Promise.resolve({ results: [] }));
}

/**
 * Runs `fn` on each entry in order, also after a failure, and keeps the first error.
 * @returns {Promise<{ error?: object }>}
 */
export async function eachInOrder(list, fn) {
  return list.reduce(async (prev, entry) => {
    const done = await prev;
    const result = await fn(entry);
    return done.error || !result?.error ? done : { error: result.error };
  }, Promise.resolve({}));
}
