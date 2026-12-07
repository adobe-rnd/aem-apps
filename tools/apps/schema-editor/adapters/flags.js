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

import { memoRetry } from './memo.js';
import { NOT_FOUND } from './http-status.js';

// DA configs list sheets as `{ data: rows }`; a Helix 6 editor config lists the rows directly.
const flagRows = (config) => {
  const { flags } = config ?? {};
  const rows = Array.isArray(flags) ? flags : flags?.data;
  return Array.isArray(rows) ? rows : [];
};

/** The `flags` sheet of the DA config docs at `urls`, read with `request` (see `readFlags`). */
async function fetchFlags(request, urls) {
  const responses = await Promise.all(urls.map((url) => request(url, { cache: 'no-store' })));
  if (responses.some((resp) => !resp?.ok && resp?.status !== NOT_FOUND)) {
    throw new Error('A DA config could not be read.');
  }
  const configs = await Promise.all(responses
    .map((resp) => (resp?.ok ? resp.json().catch(() => undefined) : undefined)));
  const flags = {};
  configs.flatMap(flagRows).forEach(({ key, value } = {}) => {
    if (typeof key === 'string') flags[key] = String(value);
  });
  return flags;
}

// One read of each site's flags per `request` (one per page load), shared by all their readers.
const reads = new WeakMap();

/**
 * The `flags` sheet of a site's DA config docs (`urls`, org first), as `{ key: value }` with
 * string values; site rows override org rows, as in da.live. A missing config (404) has no
 * flags; any other failure rejects, and the next call reads them again. Read once otherwise.
 */
// eslint-disable-next-line import/prefer-default-export
export function readFlags(request, urls) {
  if (!reads.has(request)) {
    reads.set(request, memoRetry((list) => fetchFlags(request, list), (list) => list.join(' ')));
  }
  return reads.get(request)(urls);
}
