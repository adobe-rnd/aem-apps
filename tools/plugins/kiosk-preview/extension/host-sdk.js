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
 * The DA SDK: the editor's actions over the handshake port.
 *
 * `handshake.js` decides whom to trust and hands over the port. The SDK's `createHostActions`
 * then speaks the protocol on it (`subscribeLiveData`, `setSelection`, `setValue`, …), so this
 * app follows the editor without its own copy of the messages. The SDK's default export,
 * `DA_SDK`, is not used: it accepts the first handshake from any origin and never resolves when
 * the app runs on its own.
 *
 * The SDK comes from da.live. `?nx=<branch>` on this app's URL loads a da-nx branch instead
 * (`https://<branch>--da-nx--adobe.aem.live`), and `?nx=local` a local da-nx on port 6456, to try
 * SDK changes before they ship.
 */

export const SDK_URL = 'https://da.live/nx/utils/sdk.js';

const NX_BRANCH = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The SDK module URL for this app's query string. */
export function sdkUrl(search) {
  const nx = new URLSearchParams(search).get('nx');
  if (nx === 'local') return 'http://localhost:6456/nx/utils/sdk.js';
  if (nx && NX_BRANCH.test(nx)) return `https://${nx}--da-nx--adobe.aem.live/nx/utils/sdk.js`;
  return SDK_URL;
}

/**
 * The editor's actions on the handshake port, or null when the SDK can't be loaded: the app then
 * shows the previewed record instead of the live draft.
 * @param {{ port: MessagePort, capabilities: object }} editor
 * @param {{ url?: string, load?: (url: string) => Promise<object> }} [opts]
 * @returns {Promise<object | null>}
 */
export async function loadHostActions(editor, {
  url = sdkUrl(window.location.search),
  load = (src) => import(src),
} = {}) {
  try {
    const { createHostActions } = await load(url);
    return createHostActions({ port: editor.port, capabilities: editor.capabilities });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`DA SDK not loaded from ${url}:`, error);
    return null;
  }
}
