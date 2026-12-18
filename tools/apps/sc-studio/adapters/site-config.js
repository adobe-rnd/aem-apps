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
 * A site's (or an org's) configuration in Experience Workspace: its "channels" and "previews"
 * sheets, which say where each record is previewed, its "locations", and the AEM Assets
 * repository. A Helix 6 site keeps it on api.aem.live as one object of rows per sheet, read as
 * Experience Workspace reads it (da-nx nx2/utils/api.js `config.get`); orgs stay on DA.
 */

import { AEM_API, DA_ADMIN } from '../core/routes.js';
import { isSourceBus } from './version-api.js';

/**
 * A Helix 6 config (`{ <sheet>: rows }`) in DA's sheet form, as da-nx's `object2sheet` gives
 * it, always as several named sheets: Studio reads each sheet by its name.
 */
export function sheetsOf(config) {
  const names = Object.keys(config ?? {}).filter((name) => Array.isArray(config[name]));
  return names.reduce((sheets, name) => ({ ...sheets, [name]: { data: config[name] } }), {
    ':type': 'multi-sheet', ':names': names,
  });
}

/**
 * The site's config: {} when it has none (404) or the author may not read it (403, as an
 * org's config for someone who isn't its admin). Any other failure (signed out, offline, a server
 * error) throws, so it isn't taken for a site without channels.
 * @param {{ org: string, site: string }} doc `site` empty for the org's own config
 * @param {string} token
 * @param {typeof fetch} [request] injected for tests
 */
export async function loadSiteConfig({ org, site }, token, request = fetch) {
  const signed = (url) => request(url, { headers: { Authorization: `Bearer ${token}` } });
  // an org has no Helix 6 config yet: Experience Workspace reads it from DA too (nx2 daConfig.js)
  const bus = site ? await isSourceBus(signed, org, site).catch(() => false) : false;
  const url = bus
    ? `${AEM_API}/${org}/sites/${site}/config/editor/da.json`
    : `${DA_ADMIN}/config/${org}/${site}`;
  let resp;
  try {
    resp = await signed(url);
  } catch {
    resp = null; // offline
  }
  if (resp?.ok) {
    const config = (await resp.json()) ?? {};
    return bus ? sheetsOf(config) : config;
  }
  if (resp?.status === 404 || resp?.status === 403) return {};
  const where = [org, site].filter(Boolean).join('/');
  throw new Error(`Couldn't read the config of ${where} (${resp?.status ?? 'offline'}). Sign in again, then reload.`);
}
