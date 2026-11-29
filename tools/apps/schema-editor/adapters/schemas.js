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

// LEGACY(step 2): the `check` hook of the migration check (`NO_CHECK`, the `check` parameter
// and its calls) — see compatibility-and-retirement.md
// No schema is blocked.
const NO_CHECK = {
  list: () => [],
  blocked: () => undefined,
  missing: async () => undefined,
};

/**
 * The core's schema repository: one document per schema in the site's `.da/forms/schemas`, on
 * one source (adapters/da-source.js), stored in one `format`:
 * `{ ext, document?, serialize(json, name) => text,
 *   parse(text) => { json, raw } | { raw?, error } }`.
 * `document`: the schemas are document schemas, `{ metadata, data }` (Helix 6); `read` results
 * (also a missing schema's) say so, and `layout` tells it before a schema exists.
 *
 * `check` blocks schemas the app must not touch (adapters/legacy/migration-check.js):
 * `list({ org, site, files, names })` gives marked items for the listed `files` in other
 * formats, `blocked({ org, site, name })` the message of a marked schema, and
 * `missing({ org, site, name })` the message of a schema that wasn't found but is blocked.
 * A blocked schema is never read, written or deleted: its result is `{ error, blocked: true }`.
 */
// eslint-disable-next-line import/prefer-default-export
export function createSchemaRepository(source, format, check = NO_CHECK) {
  const pathOf = ({ org, site, name }) => schemaPath(org, site, name, format.ext);
  const blockedResult = (error, failed = {}) => ({ ...failed, error, blocked: true });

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
    const files = (listed.items ?? []).filter((item) => item?.name);
    const schemas = files
      .filter((item) => item.ext === format.ext)
      .map(({ name, lastModified }) => ({ name, lastModified }));
    const others = files.filter((item) => item.ext && item.ext !== format.ext);
    const names = schemas.map(({ name }) => name);
    const items = [...schemas, ...check.list({
      org, site, files: others, names,
    })];
    if (!items.length && await siteMissing({ org, site })) return { items, siteMissing: true };
    return { items };
  }

  const document = Boolean(format.document);

  async function readFile(args) {
    const blocked = check.blocked(args);
    if (blocked) return blockedResult(blocked);
    const result = await source.read({ path: pathOf(args) });
    if (result.status === NOT_FOUND) {
      const missing = await check.missing(args);
      if (missing) return blockedResult(missing);
    }
    if (result.error) {
      const error = result.status === NOT_FOUND ? 'Not found' : result.error;
      return { error, status: result.status };
    }
    return format.parse(result.text);
  }

  async function read(args) {
    const result = await readFile(args);
    return document && !result.blocked ? { ...result, document } : result;
  }

  function save({ json, ...args }) {
    const blocked = check.blocked(args);
    if (blocked) return Promise.resolve(blockedResult(blocked, { ok: false }));
    return source.write({ path: pathOf(args), text: format.serialize(json, args.name) });
  }

  function remove(args) {
    const blocked = check.blocked(args);
    if (blocked) return Promise.resolve(blockedResult(blocked, { ok: false }));
    return source.remove({ path: pathOf(args) });
  }

  const layout = () => Promise.resolve({ document });

  return {
    list, read, save, remove, layout,
  };
}
