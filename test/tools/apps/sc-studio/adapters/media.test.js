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
import { uploadMedia } from '../../../../../tools/apps/sc-studio/adapters/media.js';
import { createFakeFetch, json, status } from './helpers/fake-fetch.js';

const HELIX6 = { 'x-api-upgrade-available': 'true' };
const ping = (site, headers = {}) => [`https://admin.hlx.page/ping/acme/${site}`, status(200, headers)];
const photo = () => new File(['png-bytes'], 'photo.png', { type: 'image/png' });

describe('uploadMedia', () => {
  it('stores the file in DA beside the record, for a site that keeps its source there', async () => {
    const fake = createFakeFetch([ping('media-da'), [/admin\.da\.live\/source/, status(201)]]);
    const resp = await uploadMedia(fake.fetch, '/acme/media-da/offers/.spring/photo.png', photo());
    assert.equal(resp.status, 201);
    const call = fake.calls.at(-1);
    assert.equal(call.url, 'https://admin.da.live/source/acme/media-da/offers/.spring/photo.png');
    assert.equal(call.opts.method, 'POST');
    assert.equal(call.opts.body.get('data').name, 'photo.png');
  });

  it('posts to the media bus for a Helix 6 site, and answers a path relative to the page', async () => {
    const uri = 'https://main--media-bus--acme.aem.page/media_abc123.png?width=750';
    const fake = createFakeFetch([ping('media-bus', HELIX6), [/api\.aem\.live\/acme\/sites\/media-bus\/media/, json({ uri })]]);
    const resp = await uploadMedia(fake.fetch, '/acme/media-bus/offers/.spring/photo.png', photo());
    const call = fake.calls.at(-1);
    assert.equal(call.url, 'https://api.aem.live/acme/sites/media-bus/media/offers/.spring/photo.png');
    assert.equal(call.opts.headers['content-type'], 'image/png');
    assert.deepEqual(await resp.json(), { source: { contentUrl: './media_abc123.png?width=750' } });
  });

  it('keeps an address from another host as it is, and passes a refusal on', async () => {
    const other = createFakeFetch([ping('media-cdn', HELIX6), [/media/, json({ uri: 'https://cdn.example.com/a.png' })]]);
    const resp = await uploadMedia(other.fetch, '/acme/media-cdn/a.png', photo());
    assert.equal((await resp.json()).source.contentUrl, 'https://cdn.example.com/a.png');
    const refused = createFakeFetch([ping('media-no', HELIX6), [/media/, status(413)]]);
    assert.equal((await uploadMedia(refused.fetch, '/acme/media-no/a.png', photo())).status, 413);
  });
});
