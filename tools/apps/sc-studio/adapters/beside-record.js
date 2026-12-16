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
/*
 * A record's metadata kept beside it, never published: the model's internal metadata fields at
 * /.metadata/<path>, and a governance record at /.governance/<path>. Both are DA source only.
 */
import { convertHtmlToJson, convertJsonToHtml } from '../../../deps/da-sc-sdk/dist/index.js';
import { DA_ADMIN } from '../core/routes.js';

const sourceUrl = ({ org, site }, file) => `${DA_ADMIN}/source/${org}/${site}${file}`;
const asForm = (html) => {
  const body = new FormData();
  body.append('data', new Blob([html], { type: 'text/html' }));
  return body;
};

/**
 * The record's internal metadata (its `data`); {} when it has none yet. Throws, with a message
 * for the author, when it can't be read.
 * @param {(url: string, opts?: object) => Promise<Response>} daFetch
 * @param {{ org: string, site: string, path: string }} doc
 */
export async function readInternalMetadata(daFetch, doc) {
  const resp = await daFetch(sourceUrl(doc, `/.metadata${doc.path}.html`), { cache: 'no-store' });
  if (resp.ok) return convertHtmlToJson({ html: await resp.text() }).json?.data ?? {};
  if (resp.status !== 404) throw new Error(`Couldn't read the internal metadata (${resp.status}).`);
  return {};
}

/**
 * Saves the record's internal metadata. Never throws.
 * @returns {Promise<{ ok: boolean, status?: number, error?: string }>} `status` is undefined when
 *   the request failed (offline); `error` when the data couldn't be written as a document
 */
export async function saveInternalMetadata(daFetch, doc, schemaName, data) {
  const { html, error } = convertJsonToHtml({ json: { metadata: { schemaName }, data } });
  if (error) return { ok: false, error };
  const resp = await daFetch(sourceUrl(doc, `/.metadata${doc.path}.html`), { method: 'POST', body: asForm(html) })
    .catch(() => null);
  return { ok: Boolean(resp?.ok), status: resp?.status };
}

/** Creates an empty record of a model at the path if there's none there yet. Throws if it can't. */
export async function ensureRecord(daFetch, doc, schemaName) {
  const url = sourceUrl(doc, `${doc.path}.html`);
  const found = await daFetch(url, { cache: 'no-store' });
  if (found.ok) return;
  if (found.status !== 404) throw new Error(`Couldn't read ${doc.path} (${found.status}).`);
  const { html, error } = convertJsonToHtml({ json: { metadata: { schemaName }, data: {} } });
  if (error) throw new Error(error);
  const resp = await daFetch(url, { method: 'POST', body: asForm(html) });
  if (!resp.ok) throw new Error(`Couldn't create ${doc.path} (${resp.status}).`);
}
