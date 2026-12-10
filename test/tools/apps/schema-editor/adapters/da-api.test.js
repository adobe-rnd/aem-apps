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
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createFakeSdk, status } from './helpers/fake-sdk.js';

describe('createDaApi isHlx6', () => {
  const SITE = { org: 'acme', site: 'web' };

  it('is true for a site whose ping announces Helix 6, and false otherwise', async () => {
    assert.equal(await createDaApi(createFakeSdk({ hlx6: true }).sdk).isHlx6(SITE), true);
    assert.equal(await createDaApi(createFakeSdk().sdk).isHlx6(SITE), false);
  });

  it('pings each site once, and again after a failed ping', async () => {
    let pingStatus = 500;
    const fake = createFakeSdk({ ping: () => new Response(null, { status: pingStatus }) });
    const { isHlx6 } = createDaApi(fake.sdk);
    await assert.rejects(Promise.all([isHlx6(SITE), isHlx6(SITE)]));
    assert.equal(fake.pings().length, 1);
    pingStatus = 200;
    await isHlx6(SITE);
    await isHlx6(SITE);
    await isHlx6({ org: 'acme', site: 'blog' });
    assert.deepEqual(fake.pings().map(({ url }) => url), [
      'https://admin.hlx.page/ping/acme/web',
      'https://admin.hlx.page/ping/acme/web',
      'https://admin.hlx.page/ping/acme/blog',
    ]);
  });

  it('rejects when the ping went unanswered, rather than guess the backend', async () => {
    const failing = createFakeSdk({ ping: status(500) });
    await assert.rejects(createDaApi(failing.sdk).isHlx6(SITE), { status: 500 });
    const broken = createFakeSdk({ ping: () => { throw new Error('IMS'); } });
    await assert.rejects(createDaApi(broken.sdk).isHlx6(SITE));
  });

  it('is false for a site the AEM admin doesn\'t know, and pings it again next time', async () => {
    const fake = createFakeSdk({ ping: status(404) });
    const { isHlx6 } = createDaApi(fake.sdk);
    assert.equal(await isHlx6(SITE), false);
    assert.equal(await isHlx6(SITE), false);
    assert.equal(fake.pings().length, 2);
  });
});

describe('createDaApi request', () => {
  it('sends the full referrer to the AEM admin APIs only', async () => {
    const fake = createFakeSdk();
    const { request } = createDaApi(fake.sdk);
    await request('https://admin.hlx.page/preview/acme/web/main/a', { method: 'POST' });
    await request('https://api.aem.live/acme/sites/web/source/a.html');
    await request('https://admin.da.live/source/acme/web/a.html');
    assert.deepEqual(fake.calls.map(({ opts }) => opts.referrerPolicy), ['unsafe-url', 'unsafe-url', undefined]);
    assert.equal(fake.calls[0].opts.method, 'POST');
  });

  it('resolves the response, or undefined when the fetch throws', async () => {
    const fake = createFakeSdk({
      routes: {
        'GET https://admin.da.live/source/acme/web/a.html': status(403),
        'GET https://admin.da.live/source/acme/web/b.html': () => { throw new Error('IMS'); },
      },
    });
    const { request } = createDaApi(fake.sdk);
    assert.equal((await request('https://admin.da.live/source/acme/web/a.html')).status, 403);
    assert.equal(await request('https://admin.da.live/source/acme/web/b.html'), undefined);
  });

  it('paces each Helix 6 site through nx2\'s rate limiter, and nothing else', async () => {
    const paced = [];
    const rateLimit = {
      createLimiter: () => ({ id: paced.length }),
      withRetry: async (task, { limit, cost }) => {
        paced.push({ limit, cost });
        return task();
      },
    };
    const fake = createFakeSdk();
    const { request } = createDaApi(fake.sdk, { rateLimit: Promise.resolve(rateLimit) });
    await request('https://api.aem.live/acme/sites/web/source/a.json');
    await request('https://api.aem.live/acme/sites/web/source/b.json', { method: 'POST' });
    await request('https://api.aem.live/acme/sites/blog/source/a.json');
    await request('https://admin.da.live/source/acme/web/a.html');
    await request('https://admin.hlx.page/preview/acme/web/main/a');
    assert.equal(fake.calls.length, 5);
    assert.equal(paced.length, 3);
    assert.ok(paced.every(({ cost }) => cost === 2));
    assert.equal(paced[0].limit, paced[1].limit);
    assert.notEqual(paced[0].limit, paced[2].limit);
  });

  it('resolves undefined when the retries give up, and sends unpaced when nx2 doesn\'t load', async () => {
    const fake = createFakeSdk();
    const giveUp = {
      createLimiter: () => ({}),
      withRetry: async () => { throw new TypeError('Failed to fetch'); },
    };
    const url = 'https://api.aem.live/acme/sites/web/source/a.json';
    assert.equal(await createDaApi(fake.sdk, { rateLimit: giveUp }).request(url), undefined);
    const unloaded = createDaApi(fake.sdk, { rateLimit: Promise.reject(new Error('offline')) });
    assert.equal((await unloaded.request(url)).status, 404);
  });
});
