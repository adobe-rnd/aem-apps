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
/* global globalThis */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createFakeSdk, status } from './helpers/fake-sdk.js';
import fakeApiClock from '../../../../fixtures/api-clock.js';

beforeEach(fakeApiClock);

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

  it('paces each Helix 6 site independently, and nothing else', async (test) => {
    const clock = fakeApiClock(test);
    const fake = createFakeSdk();
    const { request } = createDaApi(fake.sdk);
    const started = clock.now();
    await request('https://api.aem.live/acme/sites/web/source/a.json');
    await request('https://api.aem.live/acme/sites/web/source/b.json', { method: 'POST' });
    const paced = clock.now();
    await request('https://api.aem.live/acme/sites/blog/source/a.json');
    await request('https://admin.da.live/source/acme/web/a.html');
    await request('https://admin.hlx.page/preview/acme/web/main/a');
    assert.equal(fake.calls.length, 5);
    assert.equal(paced - started, 400);
    assert.equal(clock.now(), paced);
  });

  it('retries the SDK synthetic 500 after a rejected preflight', async () => {
    const url = 'https://api.aem.live/acme/sites/web/source/a.json';
    let attempts = 0;
    const fake = createFakeSdk({
      routes: {
        [`GET ${url}`]: () => {
          attempts += 1;
          return new Response(null, { status: attempts === 1 ? 500 : 200 });
        },
      },
    });
    assert.equal((await createDaApi(fake.sdk).request(url)).status, 200);
    assert.equal(attempts, 2);
  });

  it('surfaces exhausted network retries as a busy response', async () => {
    const url = 'https://api.aem.live/acme/sites/web/source/a.json';
    const fake = createFakeSdk({ routes: { [`GET ${url}`]: status(500) } });
    assert.equal((await createDaApi(fake.sdk).request(url)).status, 429);
    assert.equal(fake.requests().length, 2);
  });

  it('leaves a write after an ambiguous SDK network failure unanswered, not busy, and unretried', async () => {
    const url = 'https://api.aem.live/acme/sites/web/source/a.json';
    const fake = createFakeSdk({ routes: { [`POST ${url}`]: status(500) } });
    assert.equal(await createDaApi(fake.sdk).request(url, { method: 'POST' }), undefined);
    assert.equal(fake.requests().length, 1);
  });

  it('leaves a failed read unanswered, not busy, while the browser is offline', async (test) => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    test.after(() => Object.defineProperty(globalThis, 'navigator', saved));
    const url = 'https://api.aem.live/acme/sites/web/source/a.json';
    const fake = createFakeSdk({ routes: { [`GET ${url}`]: status(500) } });
    assert.equal(await createDaApi(fake.sdk).request(url), undefined);
  });

  it('retries an explicit 429 on a write', async () => {
    const url = 'https://api.aem.live/acme/sites/web/source/a.json';
    let attempts = 0;
    const fake = createFakeSdk({
      routes: {
        [`POST ${url}`]: () => {
          attempts += 1;
          return new Response(null, { status: attempts === 1 ? 429 : 201 });
        },
      },
    });
    assert.equal((await createDaApi(fake.sdk).request(url, { method: 'POST' })).status, 201);
    assert.equal(attempts, 2);
  });

  it('leaves legacy network failures unchanged and unpaced', async (test) => {
    const clock = fakeApiClock(test);
    const url = 'https://admin.da.live/source/acme/web/a.html';
    const fake = createFakeSdk({ routes: { [`GET ${url}`]: status(500) } });
    assert.equal((await createDaApi(fake.sdk).request(url)).status, 500);
    assert.equal(fake.requests().length, 1);
    assert.deepEqual(clock.sleeps, []);
  });

  it('notifies once when concurrent reads wait for a busy site', async () => {
    const url = 'https://api.aem.live/acme/sites/web/source/a.json';
    let attempts = 0;
    let notices = 0;
    const fake = createFakeSdk({
      routes: {
        [`GET ${url}`]: () => {
          attempts += 1;
          return new Response(null, { status: attempts === 1 ? 429 : 200 });
        },
      },
    });
    const { request } = createDaApi(fake.sdk, { onPause: () => { notices += 1; } });
    const responses = await Promise.all([request(url), request(url)]);
    assert.deepEqual(responses.map(({ status: code }) => code), [200, 200]);
    assert.equal(notices, 1);
  });

  it('does not notify for ordinary pacing or legacy failures', async () => {
    let notices = 0;
    const fake = createFakeSdk();
    const { request } = createDaApi(fake.sdk, { onPause: () => { notices += 1; } });
    await request('https://api.aem.live/acme/sites/web/source/a.json');
    await request('https://api.aem.live/acme/sites/web/source/b.json');
    await request('https://admin.da.live/source/acme/web/a.html');
    assert.equal(notices, 0);
  });
});
