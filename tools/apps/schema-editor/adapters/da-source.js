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

const failure = (resp) => ({ error: 'Request failed.', status: resp?.status });
const done = (resp) => (resp?.ok ? { ok: true } : failure(resp));
const UNLOCATED = { error: 'Couldn\'t locate the site\'s content. Try again.' };

// The source bus lists `{ name, content-type, last-modified }`, with folders as `name/`; DA lists
// `{ name, ext?, path, lastModified }` already.
function fromSourceBus({ name: fileName, 'content-type': type, 'last-modified': modified }, folder) {
  const isFolder = fileName.endsWith('/') || type === 'application/folder';
  const name = fileName.replace(/\/$/, '');
  const path = `${folder}/${name}`;
  const dot = name.lastIndexOf('.');
  const item = isFolder || dot <= 0
    ? { name, path }
    : { name: name.slice(0, dot), ext: name.slice(dot + 1), path };
  const lastModified = Date.parse(modified);
  return Number.isNaN(lastModified) ? item : { ...item, lastModified };
}

/** Document storage over DA (legacy) and the AEM source bus (Helix 6). */
// eslint-disable-next-line import/prefer-default-export
export function createDaSource(api) {
  // Runs `operation(location, args)` once `args.path` is located; nothing runs where it can't be.
  const located = (operation) => async (args) => {
    let location;
    try {
      location = await api.locate(args.path);
    } catch {
      return UNLOCATED;
    }
    return operation(location, args);
  };

  // Every page of the folder, or only the first with `firstPage`.
  async function listFrom({ hlx6, list: url }, { path, firstPage }, continuationToken) {
    const headers = continuationToken ? { 'da-continuation-token': continuationToken } : {};
    const resp = await api.request(url, { headers });
    const page = resp?.ok ? await resp.json().catch(() => undefined) : undefined;
    if (!Array.isArray(page)) return failure(resp);
    const items = hlx6
      ? page.filter(({ name }) => name && !name.startsWith('.'))
        .map((item) => fromSourceBus(item, path))
      : page;
    const next = resp.headers.get('da-continuation-token');
    if (!next || firstPage) return { items };
    const rest = await listFrom({ hlx6, list: url }, { path, firstPage }, next);
    return rest.error ? rest : { items: [...items, ...rest.items] };
  }

  const read = located(async ({ source }) => {
    const resp = await api.request(source);
    const text = resp?.ok ? await resp.text().catch(() => undefined) : undefined;
    return text === undefined ? failure(resp) : { text };
  });

  // DA takes a form upload; the source bus takes the document itself.
  const write = located(async ({ hlx6, source }, { text }) => {
    if (hlx6) {
      const headers = { 'Content-Type': 'text/html' };
      return done(await api.request(source, { method: 'POST', headers, body: text }));
    }
    const body = new FormData();
    body.append('data', new Blob([text], { type: 'text/html' }));
    return done(await api.request(source, { method: 'POST', body }));
  });

  const remove = located(async ({ source }) => done(await api.request(source, { method: 'DELETE' })));

  return {
    list: located(listFrom), read, write, remove,
  };
}
