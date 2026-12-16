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
import { schemaPath, schemasFolder } from '../core/schema-paths.js';
import { NOT_FOUND, failure } from './http-status.js';

/**
 * The core's schema repository: one document per schema in the site's `.da/forms/schemas`, on
 * one source (adapters/da-source.js), stored in one `format`:
 * `{ ext, document?, serialize(json, name) => text,
 *   parse(text) => { json, raw } | { raw?, error } }`.
 * `document`: the schemas are document schemas, `{ metadata, data }` (Helix 6); `read` results
 * (also a missing schema's) say so, and `layout` tells it before a schema exists.
 * Files in other formats are not schemas: they are neither listed nor read.
 */
// eslint-disable-next-line import/prefer-default-export
export function createSchemaRepository(source, format) {
  const pathOf = ({ org, site, name }) => schemaPath(org, site, name, format.ext);

  // DA lists a missing site as empty (or 404), so a site with no content at all doesn't exist.
  async function siteMissing({ org, site }) {
    const listed = await source.list({ path: `/${org}/${site}`, firstPage: true });
    return listed.status === NOT_FOUND || (!listed.error && !listed.items.length);
  }

  async function list({ org, site }) {
    const listed = await source.list({ path: schemasFolder(org, site) });
    // A site without schemas has no schemas folder yet; DA lists that as empty or 404.
    if (listed.error && listed.status !== NOT_FOUND) return failure(listed.error, listed.status);
    const items = (listed.items ?? [])
      .filter((item) => item?.name && item.ext === format.ext)
      .map(({ name, lastModified }) => ({ name, lastModified }));
    if (!items.length && await siteMissing({ org, site })) return { items, siteMissing: true };
    return { items };
  }

  const document = Boolean(format.document);

  async function readFile(args) {
    const result = await source.read({ path: pathOf(args) });
    if (result.error) {
      return failure(result.status === NOT_FOUND ? 'Not found' : result.error, result.status);
    }
    return format.parse(result.text);
  }

  async function read(args) {
    const result = await readFile(args);
    return document ? { ...result, document } : result;
  }

  function save({ json, ...args }) {
    return source.write({ path: pathOf(args), text: format.serialize(json, args.name) });
  }

  function remove(args) {
    return source.remove({ path: pathOf(args) });
  }

  // Whether a schema is stored, listed or not: a write replaces a schema without asking.
  async function exists(args) {
    const result = await source.read({ path: pathOf(args) });
    if (!result.error) return { exists: true };
    if (result.status === NOT_FOUND) return { exists: false };
    return failure(result.error, result.status);
  }

  const layout = () => Promise.resolve({ document });

  return {
    list, read, save, remove, exists, layout,
  };
}
