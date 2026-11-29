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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createChat } from '../../../../../tools/apps/schema-editor/adapters/chat.js';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createSourceBus } from '../../../../../tools/apps/schema-editor/adapters/source-bus.js';
import { createFakeSdk, json, status } from './helpers/fake-sdk.js';

// The storage switch gives the config docs of the site's backend, the org's first.
const ORG_URL = 'https://config.example/acme/';
const SITE_URL = 'https://config.example/acme/web/';
const ORG = `GET ${ORG_URL}`;
const SITE = `GET ${SITE_URL}`;
const flags = (rows) => json({ ':type': 'multi-sheet', flags: { data: rows } });

function chatOf(sdk, configUrls = async () => [ORG_URL, SITE_URL]) {
  return createChat(sdk, { request: createDaApi(sdk).request, configUrls });
}

function setup({ configUrls, ...options } = {}) {
  const fake = createFakeSdk(options);
  const panels = [];
  fake.sdk.actions.showPanel = (name) => panels.push(name);
  return { ...fake, panels, chat: chatOf(fake.sdk, configUrls) };
}

const site = { org: 'acme', site: 'web' };

describe('createChat', () => {
  it('is enabled by ew.enabled in the org or site config, the site overriding the org', async () => {
    const byOrg = setup({ routes: { [ORG]: flags([{ key: 'ew.enabled', value: 'true' }]) } });
    assert.equal(await byOrg.chat.isEnabled(site), true);

    const overridden = setup({
      routes: {
        [ORG]: flags([{ key: 'ew.enabled', value: 'true' }]),
        [SITE]: flags([{ key: 'ew.enabled', value: 'false' }]),
      },
    });
    assert.equal(await overridden.chat.isEnabled(site), false);
  });

  it('is disabled by ew.disableChat, a missing flags sheet, or no config', async () => {
    const disabled = setup({
      routes: {
        [ORG]: flags([{ key: 'ew.enabled', value: 'true' }]),
        [SITE]: flags([{ key: 'ew.disableChat', value: 'true' }]),
      },
    });
    assert.equal(await disabled.chat.isEnabled(site), false);
    const noSheet = setup({ routes: { [SITE]: json({ ':type': 'multi-sheet', data: { data: [] } }) } });
    assert.equal(await noSheet.chat.isEnabled(site), false);
    assert.equal(await setup().chat.isEnabled(site), false);
  });

  it('reads a Helix 6 site\'s editor config', async () => {
    const { chat } = setup({
      configUrls: createSourceBus().configUrls,
      routes: {
        'GET https://api.aem.live/acme/sites/web/config/editor/da.json': json({ flags: [{ key: 'ew.enabled', value: 'true' }] }),
      },
    });
    assert.equal(await chat.isEnabled(site), true);
  });

  it('is unavailable without the shell\'s showPanel', async () => {
    const fake = createFakeSdk({ routes: { [SITE]: flags([{ key: 'ew.enabled', value: 'true' }]) } });
    const chat = chatOf(fake.sdk);
    assert.equal(await chat.isEnabled(site), false);
  });

  it('reads the configs once per site, and again after a failed read', async () => {
    let siteConfig = status(500);
    const fake = setup({ routes: { [SITE]: (opts) => siteConfig(opts) } });
    assert.equal(await fake.chat.isEnabled(site), false);
    siteConfig = flags([{ key: 'ew.enabled', value: 'true' }]);
    assert.equal(await fake.chat.isEnabled(site), true);
    assert.equal(await fake.chat.isEnabled(site), true);
    assert.equal(fake.requests().filter(({ url }) => url.endsWith('/web/')).length, 2);
  });

  it('is disabled when the site\'s config docs are unknown', async () => {
    const { chat, requests } = setup({ configUrls: async () => { throw new Error('ping'); } });
    assert.equal(await chat.isEnabled(site), false);
    assert.equal(requests().length, 0);
  });

  it('opens the chat panel', async () => {
    const { chat, panels } = setup();
    await chat.open();
    assert.deepEqual(panels, ['chat']);
  });
});
