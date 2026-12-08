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
 * Memoizes the promise of `load(arg)` per `keyOf(arg)`. A rejected load is forgotten, so
 * the next call for its key loads again.
 */
// eslint-disable-next-line import/prefer-default-export
export function memoRetry(load, keyOf = (arg) => arg) {
  const cache = new Map();
  return (arg) => {
    const key = keyOf(arg);
    if (!cache.has(key)) {
      cache.set(key, load(arg).catch((error) => {
        cache.delete(key);
        throw error;
      }));
    }
    return cache.get(key);
  };
}
