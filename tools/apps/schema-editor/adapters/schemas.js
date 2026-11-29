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
import { schemaPath, schemasFolder } from '../core/codeblock.js';

const NOT_FOUND = 404;

/**
 * The core's schema repository: one document per schema in the site's `.da/forms/schemas`, on
 * one source (adapters/da-source.js), stored in one `format`:
 * `{ ext, serialize(json, name) => text, parse(text) => { json, raw, file? } | { raw?, error } }`.
 * `file` is the stored file, where it is more than the schema.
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
    if (listed.error && listed.status !== NOT_FOUND) {
      return { error: listed.error, status: listed.status };
    }
    const items = (listed.items ?? [])
      .filter((item) => item?.name && item.ext === format.ext)
      .map(({ name, lastModified }) => ({ name, lastModified }));
    if (!items.length && await siteMissing({ org, site })) return { items, siteMissing: true };
    return { items };
  }

  async function read(args) {
    const result = await source.read({ path: pathOf(args) });
    if (result.error) {
      const error = result.status === NOT_FOUND ? 'Not found' : result.error;
      return { error, status: result.status };
    }
    return format.parse(result.text);
  }

  const save = ({ json, ...args }) => source.write({
    path: pathOf(args), text: format.serialize(json, args.name),
  });

  const remove = (args) => source.remove({ path: pathOf(args) });

  return {
    list, read, save, remove,
  };
}
