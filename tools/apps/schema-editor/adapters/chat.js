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
import { readFlags } from './flags.js';

/**
 * The shell's AI chat. As in da.live, a site has it when the `flags` sheet of its DA config sets
 * `ew.enabled` to `true` and not `ew.disableChat`; site rows override org rows. The app only
 * opens the chat.
 */
// eslint-disable-next-line import/prefer-default-export
export function createChat(sdk, api) {
  // A config that can't be read (other than 404) is read again next time (`readFlags`).
  const enabledFor = async (site) => {
    const flags = await readFlags(api.request, await api.configUrls(site));
    return flags['ew.enabled'] === 'true' && flags['ew.disableChat'] !== 'true';
  };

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
