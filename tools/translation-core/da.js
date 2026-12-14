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
const DEFAULT_ORIGIN = 'https://admin.da.live';
const MIME = { html: 'text/html', json: 'application/json' };

function sourceUrl(origin, org, site, path) {
  return `${origin ?? DEFAULT_ORIGIN}/source/${org}/${site}${path}`;
}

async function send(fetch, url, init, what) {
  try {
    return { resp: await fetch(url, init) };
  } catch (e) {
    return { error: { code: 'da-error', message: `could not ${what} (${e.message})` } };
  }
}

/**
 * Reads a DA source file as text.
 * @returns {Promise<{ text: string }|{ error: object }>}
 */
export async function readSource({
  fetch, daOrigin, org, site, path,
}) {
  const { resp, error } = await send(fetch, sourceUrl(daOrigin, org, site, path), undefined, `read ${path}`);
  if (error) return { error };
  if (!resp.ok) {
    return { error: { code: 'da-error', message: `could not read ${path} (${resp.status})`, status: resp.status } };
  }
  return { text: await resp.text() };
}

/**
 * Reads a DA source file, returning `{ text: null }` when it does not exist.
 */
export async function readTarget(args) {
  const result = await readSource(args);
  if (result.error?.status === 404) return { text: null };
  return result;
}

/**
 * Saves a DA source file.
 * @returns {Promise<{ ok: true, status: number }|{ error: object }>}
 */
export async function saveSource({
  fetch, daOrigin, org, site, path, content, fileType,
}) {
  const body = new FormData();
  body.append('data', new Blob([content], { type: MIME[fileType] }));
  const { resp, error } = await send(fetch, sourceUrl(daOrigin, org, site, path), { method: 'PUT', body }, `save ${path}`);
  if (error) return { error };
  if (!resp.ok) {
    return { error: { code: 'da-error', message: `could not save ${path} (${resp.status})`, status: resp.status } };
  }
  return { ok: true, status: resp.status };
}
