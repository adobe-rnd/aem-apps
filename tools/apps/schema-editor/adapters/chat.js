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
import { memoRetry } from './memo.js';

// DA configs list sheets as `{ data: rows }`; a Helix 6 editor config lists the rows directly.
const flagRows = (config) => {
  const { flags } = config ?? {};
  const rows = Array.isArray(flags) ? flags : flags?.data;
  return Array.isArray(rows) ? rows : [];
};

/**
 * The shell's AI chat. As in da.live, a site has it when the `flags` sheet of its DA config sets
 * `ew.enabled` to `true` and not `ew.disableChat`; site rows override org rows. The app only
 * opens the chat.
 */
// eslint-disable-next-line import/prefer-default-export
export function createChat(sdk, api) {
  // A site without a config answers 404; any other failure rejects, so it's read again next time.
  async function readFlags({ org, site }) {
    const urls = await api.configUrls({ org, site });
    const responses = await Promise.all(urls.map((url) => api.request(url, { cache: 'no-store' })));
    if (responses.some((resp) => !resp?.ok && resp?.status !== 404)) {
      throw new Error('A DA config could not be read.');
    }
    const configs = await Promise.all(responses
      .map((resp) => (resp?.ok ? resp.json().catch(() => undefined) : undefined)));
    const flags = {};
    configs.flatMap(flagRows).forEach(({ key, value } = {}) => {
      if (typeof key === 'string' && key.startsWith('ew.')) flags[key] = String(value);
    });
    return flags;
  }

  const enabledFor = memoRetry(async (site) => {
    const flags = await readFlags(site);
    return flags['ew.enabled'] === 'true' && flags['ew.disableChat'] !== 'true';
  }, ({ org, site }) => `/${org}/${site}`);

  async function isEnabled({ org, site }) {
    const { actions } = await sdk;
    if (!org || !site || typeof actions?.showPanel !== 'function') return false;
    return enabledFor({ org, site }).catch(() => false);
  }

  // Only offered where `isEnabled`, which requires the shell's `showPanel`.
  async function open() {
    (await sdk).actions.showPanel('chat');
  }

  return Object.freeze({ isEnabled, open });
}
