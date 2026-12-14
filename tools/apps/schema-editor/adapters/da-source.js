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
const TOO_MANY_REQUESTS = 429;
const failure = (response) => ({
  error: response?.status === TOO_MANY_REQUESTS
    ? 'The site is busy. Try again in a minute.'
    : 'Request failed.',
  status: response?.status,
});
const done = (resp) => (resp?.ok ? { ok: true } : failure(resp));

// The media type of a document follows its extension, as in nx2's `TYPE_MAP`. `html` is the media
// type of the legacy `.html` schemas.
const TYPES = { html: 'text/html', json: 'application/json' };
const typeOf = (path) => TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()];

/**
 * Lists, reads, writes and removes the documents of absolute paths, `/{org}/{site}/...`, on one
 * backend. Its `location` gives the URLs of a path (`locate`), the folder items of a listed page
 * (`items`, DA's `{ name, ext?, path, lastModified? }`) and the request that uploads a document
 * (`upload`).
 */
// eslint-disable-next-line import/prefer-default-export
export function createDaSource(request, location) {
  // Every page of the folder, or only the first with `firstPage`.
  async function listFrom(url, { path, firstPage }, continuationToken) {
    const headers = continuationToken ? { 'da-continuation-token': continuationToken } : {};
    const resp = await request(url, { headers });
    const page = resp?.ok ? await resp.json().catch(() => undefined) : undefined;
    if (!Array.isArray(page)) return failure(resp);
    const items = location.items(page, path);
    const next = resp.headers.get('da-continuation-token');
    if (!next || firstPage) return { items };
    const rest = await listFrom(url, { path, firstPage }, next);
    return rest.error ? rest : { items: [...items, ...rest.items] };
  }

  async function list(args) {
    return listFrom((await location.locate(args.path)).list, args);
  }

  async function read({ path }) {
    const resp = await request((await location.locate(path)).source);
    const text = resp?.ok ? await resp.text().catch(() => undefined) : undefined;
    return text === undefined ? failure(resp) : { text };
  }

  async function write({ path, text }) {
    const { source } = await location.locate(path);
    return done(await request(source, location.upload(text, typeOf(path))));
  }

  async function remove({ path }) {
    return done(await request((await location.locate(path)).source, { method: 'DELETE' }));
  }

  return {
    list, read, write, remove,
  };
}
