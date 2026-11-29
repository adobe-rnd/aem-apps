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
// LEGACY(step 2): the migration check. A Helix 6 site keeps its schemas as `.json` files; the
// apps don't read or write an SC `.html` schema there. The list shows it with a mark, every
// action on it fails with `BLOCKED` without a request, and RUM tells when none are left
// (C5 and L5 in compatibility-and-retirement.md). It never makes a `.json` from an `.html`.
// Retirement step 2 deletes it.
import { schemaPath } from '../../core/codeblock.js';

export const MUST_MIGRATE = 'Must be migrated';
export const BLOCKED = 'This content uses the old HTML format. The SC team must migrate it to '
  + 'JSON before you can open it.';
export const UNCHECKED = 'This schema could not be checked for the old HTML format. Try again '
  + 'later.';

const HTML = 'html';

/**
 * The `check` hook of a Helix 6 schema repository (adapters/schemas.js). `source` reads the
 * site's files; `rum` is `send(checkpoint, target)` (adapters/rum.js).
 */
export function createMigrationCheck({ source, rum }) {
  const marked = new Map();
  const key = ({ org, site }) => `${org}/${site}`;
  const namesOf = (args) => {
    if (!marked.has(key(args))) marked.set(key(args), new Set());
    return marked.get(key(args));
  };

  const seen = ({ org, site, name }) => rum('sc-legacy-html', schemaPath(org, site, name, HTML));

  const mark = ({ org, site, name }) => {
    namesOf({ org, site }).add(name);
    seen({ org, site, name });
  };

  /**
   * The marked items of a listed schemas folder: each `.html` file without a schema of the
   * same name (`names`), as `{ name, lastModified, mark, blocked }`. An `.html` file with a
   * schema of the same name is not listed, but it still sends its RUM event (L5).
   */
  function list({
    org, site, files, names,
  }) {
    marked.set(key({ org, site }), new Set());
    const taken = new Set(names);
    return files
      .filter((file) => file.ext === HTML)
      .flatMap(({ name, lastModified }) => {
        if (taken.has(name)) {
          seen({ org, site, name });
          return [];
        }
        mark({ org, site, name });
        return [{
          name, lastModified, mark: MUST_MIGRATE, blocked: BLOCKED,
        }];
      });
  }

  /** The message of a marked schema, else undefined. */
  const blocked = (args) => (namesOf(args).has(args.name) ? BLOCKED : undefined);

  /**
   * After a schema was not found: marks it if its `.html` file is there. Only a 404 means there
   * is none; any other failure leaves it unknown, so the app doesn't offer to create it.
   */
  async function missing({ org, site, name }) {
    const html = await source.read({ path: schemaPath(org, site, name, HTML) });
    if (html.status === 404) return undefined;
    if (html.error) return UNCHECKED;
    mark({ org, site, name });
    return BLOCKED;
  }

  return { list, blocked, missing };
}
