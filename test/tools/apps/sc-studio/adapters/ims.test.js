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
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import imsEmail from '../../../../../tools/apps/sc-studio/adapters/ims.js';

const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; });

describe('imsEmail', () => {
  it('reads the email from the IMS profile, with the author\'s token', async () => {
    const calls = [];
    global.fetch = async (url, opts) => {
      calls.push({ url, opts });
      return new Response(JSON.stringify({ email: 'ana@example.com' }), { status: 200 });
    };
    assert.equal(await imsEmail('tok'), 'ana@example.com');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer tok');
  });

  it('is empty when the profile can\'t be read: offline, refused, or not JSON', async () => {
    global.fetch = async () => { throw new Error('offline'); };
    assert.equal(await imsEmail('tok'), '');
    global.fetch = async () => new Response(null, { status: 401 });
    assert.equal(await imsEmail('tok'), '');
    global.fetch = async () => new Response('not json', { status: 200 });
    assert.equal(await imsEmail('tok'), '');
    global.fetch = async () => new Response('{}', { status: 200 });
    assert.equal(await imsEmail('tok'), '');
  });
});
