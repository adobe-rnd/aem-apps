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
/**
 * Extension config: reads the app's own sheet from the site config in DA.
 *
 * The app decides its config: a `kiosk-preview` sheet in the site config, which DA Live keeps
 * like any other sheet. It is read with the user's IMS token from the editor handshake. This is
 * the only module that uses the token: the handshake passes it straight into
 * `createConfigReader`, so it stays in this closure and never reaches app state or the UI.
 */

export const CONFIG_ORIGIN = 'https://admin.da.live';

/** The app's sheet in the site config. */
export const CONFIG_SHEET = 'kiosk-preview';

/**
 * Why the sheet could not be read, so the UI can say what to do next. `reason` is `no-token`
 * (not opened from the editor), `denied` (401/403), `no-config` (the site has no config),
 * `no-sheet` (the config has no `kiosk-preview` sheet) or `failed`.
 */
export class ConfigError extends Error {
  constructor(reason, { status } = {}) {
    super(`Site config not read: ${reason}${status ? ` (${status})` : ''}`);
    this.name = 'ConfigError';
    this.reason = reason;
    this.status = status;
  }
}

/** The rows of `sheet` in a DA config response, or null when it has no such sheet. */
export function sheetRows(json, sheet = CONFIG_SHEET) {
  const rows = json && typeof json === 'object' ? json[sheet]?.data : undefined;
  return Array.isArray(rows) ? rows.filter((row) => row && typeof row === 'object') : null;
}

/**
 * A function that reads the app's sheet from the site config.
 * @param {{ org: string, site: string }} context
 * @param {string} [token] the IMS token from the handshake
 * @param {typeof fetch} [fetchFn]
 * @returns {() => Promise<object[]>} the sheet rows; rejects with a `ConfigError`
 */
export function createConfigReader({ org, site }, token, fetchFn = (...args) => fetch(...args)) {
  return async function readConfig() {
    if (!token) throw new ConfigError('no-token');
    const url = `${CONFIG_ORIGIN}/config/${encodeURIComponent(org)}/${encodeURIComponent(site)}/`;
    let response;
    try {
      response = await fetchFn(url, { headers: { Authorization: `Bearer ${token}` } });
    } catch {
      throw new ConfigError('failed');
    }
    const { status } = response;
    if (status === 401 || status === 403) throw new ConfigError('denied', { status });
    if (status === 404) throw new ConfigError('no-config', { status });
    if (!response.ok) throw new ConfigError('failed', { status });
    let json;
    try {
      json = await response.json();
    } catch {
      throw new ConfigError('failed', { status });
    }
    const rows = sheetRows(json);
    if (!rows) throw new ConfigError('no-sheet');
    return rows;
  };
}
