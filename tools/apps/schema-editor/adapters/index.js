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
/* eslint-disable import/no-unresolved */
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { createChat } from './chat.js';
import { createDaApi } from './da-api.js';
import { createRum } from './rum.js';
import { createShellUrl } from './shell-url.js';
import { createStorage } from './storage.js';
import { getNx2 } from '../ui/shared/nx.js';

// Requests wait for the shell's DA SDK handshake and go through its token-aware fetch, paced per
// Helix 6 site by nx2's rate limiter (api.aem.live answers 429 for a minute past its limit).
const daApi = createDaApi(DA_SDK, {
  rateLimit: import(`${getNx2()}/utils/rate-limit.js`),
});
// One RUM sender per page load (adapters/rum.js), shared by the storage and the views.
export const rum = createRum();
const storage = createStorage(DA_SDK, daApi, { rum });
export const repository = storage;
export const chat = createChat(DA_SDK, { request: daApi.request, configUrls: storage.configUrls });
export const shellUrl = createShellUrl(DA_SDK);
