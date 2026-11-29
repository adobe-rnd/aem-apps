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
// LEGACY(step 1): tests of the legacy backend; retirement step 1 deletes them — see
// compatibility-and-retirement.md
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createChat } from '../../../../../tools/apps/schema-editor/adapters/chat.js';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createStorage } from '../../../../../tools/apps/schema-editor/adapters/storage.js';
import { createFakeSdk, json, status } from '../adapters/helpers/fake-sdk.js';

const flags = (rows) => json({ ':type': 'multi-sheet', flags: { data: rows } });

describe('the chat of a DA site', () => {
  it('is enabled by ew.enabled in the org or site config, the site overriding the org', async () => {
    const setup = (routes) => {
      const fake = createFakeSdk({ ping: status(404), routes });
      fake.sdk.actions.showPanel = () => {};
      const api = createDaApi(fake.sdk);
      const { configUrls } = createStorage(fake.sdk, api);
      return createChat(fake.sdk, { request: api.request, configUrls });
    };
    const site = { org: 'acme', site: 'web' };
    const ORG = 'GET https://admin.da.live/config/acme/';
    const SITE = 'GET https://admin.da.live/config/acme/web/';
    assert.equal(await setup({ [ORG]: flags([{ key: 'ew.enabled', value: 'true' }]) }).isEnabled(site), true);
    const overridden = setup({
      [ORG]: flags([{ key: 'ew.enabled', value: 'true' }]),
      [SITE]: flags([{ key: 'ew.enabled', value: 'false' }]),
    });
    assert.equal(await overridden.isEnabled(site), false);
  });
});
