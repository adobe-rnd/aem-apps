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
 * Content: reads a published record, for the standalone preview (opened outside the editor).
 *
 * Records are public JSON on the site's delivery host: `{path}.json` on
 * `https://main--{site}--{org}.aem.page` (preview) or `.aem.live` (live).
 * The delivery host must allow this app's origin (CORS headers in the site config).
 */

export const TIERS = Object.freeze({ preview: 'aem.page', live: 'aem.live' });

const NAME = /^[a-z0-9][a-z0-9-]*$/i;

/**
 * The context from the standalone URL, `?org=&site=&path=&tier=`, or null when incomplete.
 * @param {string} search location.search
 */
export function contextFromSearch(search) {
  const params = new URLSearchParams(search);
  const org = params.get('org') ?? '';
  const site = params.get('site') ?? '';
  const path = params.get('path') ?? '';
  const tier = params.get('tier') === 'live' ? 'live' : 'preview';
  if (!NAME.test(org) || !NAME.test(site) || !path.startsWith('/')) return null;
  return {
    org, site, path, tier,
  };
}

export function recordUrl({
  org, site, path, tier = 'preview',
}) {
  const host = `main--${site}--${org}.${TIERS[tier] ?? TIERS.preview}`;
  return new URL(`${path.replace(/\.json$/, '')}.json`, `https://${host}`).toString();
}

/** The standalone preview for the same record, to open outside the editor. */
export function standaloneUrl({ org, site, path }, base) {
  const url = new URL(base);
  url.search = new URLSearchParams({
    org, site, path, tier: 'preview',
  }).toString();
  url.hash = '';
  return url.toString();
}

/**
 * Why a record could not be loaded, so the UI can say what to do next.
 * `reason` is `blocked` (network or CORS), `not-found`, `http` or `invalid`.
 */
export class RecordError extends Error {
  constructor(reason, url, status) {
    super(`${reason}: ${url}${status ? ` (${status})` : ''}`);
    this.name = 'RecordError';
    Object.assign(this, { reason, url, status });
  }
}

/**
 * The published record as stored: `{ metadata, data }`, the same shape the editor streams.
 * @returns {Promise<{ metadata?: object, data: object }>}
 * @throws {RecordError}
 */
export async function fetchRecord(context, fetchImpl = fetch) {
  const url = recordUrl(context);
  let response;
  try {
    response = await fetchImpl(url);
  } catch {
    // fetch hides the cause; for a cross-origin read it is almost always CORS.
    throw new RecordError('blocked', url);
  }
  if (response.status === 404) throw new RecordError('not-found', url, 404);
  if (!response.ok) throw new RecordError('http', url, response.status);
  let record;
  try {
    record = await response.json();
  } catch {
    throw new RecordError('invalid', url);
  }
  if (!record || typeof record !== 'object' || !record.data || typeof record.data !== 'object') {
    throw new RecordError('invalid', url);
  }
  return record;
}
