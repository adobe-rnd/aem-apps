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
// Hash routing: maps the nx2 `hashChange` state to a screen, and builds hashes back.
//   #/org/site/schemas        → browse the site's schemas
//   #/org/site/schemas/name   → author schema `name`
// `#/org/site`, unknown sections and the earlier `#/org/site/name` links still resolve; the app
// then replaces the hash with the canonical one.

import { validateSchemaName } from './model/keys.js';

export const SCHEMAS_SECTION = 'schemas';

export const SCREENS = Object.freeze({
  NONE: 'none',
  BROWSE: 'browse',
  AUTHOR: 'author',
});

/**
 * Whether `value` can't be an org or site name: empty, `.` or `..`, or holding a character that
 * changes a request URL's path or query.
 */
export const isInvalidSegment = (value) => !value || value === '.' || value === '..'
  || /[/?#%\\]/.test(value);

function schemaSegment(path) {
  const segments = path.split('/');
  if (segments[0] === SCHEMAS_SECTION) return segments.length === 2 ? segments[1] : undefined;
  return segments.length === 1 ? segments[0] : undefined;
}

/** @param {{ org?: string, site?: string|null, path?: string|null } | null} state */
export function parseRoute(state) {
  const { org, site, path } = state ?? {};
  if (isInvalidSegment(org)) return { screen: SCREENS.NONE };
  if (isInvalidSegment(site)) return { screen: SCREENS.NONE, org };
  const segment = path ? schemaSegment(path) : undefined;
  if (!segment) return { screen: SCREENS.BROWSE, org, site };
  const name = segment.replace(/\.html$/, '');
  if (validateSchemaName(name)) {
    return {
      screen: SCREENS.BROWSE, org, site, invalidName: name,
    };
  }
  return {
    screen: SCREENS.AUTHOR, org, site, name,
  };
}

export function routeHash({ org, site, name } = {}) {
  if (!org || !site) return '#';
  const schemas = `#/${org}/${site}/${SCHEMAS_SECTION}`;
  return name ? `${schemas}/${name}` : schemas;
}

export function sameRoute(a, b) {
  return a?.screen === b?.screen && a?.org === b?.org && a?.site === b?.site
    && a?.name === b?.name;
}
