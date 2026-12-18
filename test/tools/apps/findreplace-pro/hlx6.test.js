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
import fakeApiClock from '../../../fixtures/api-clock.js';
import { SITE_BUSY } from '../../../../tools/shared/hlx6.js';
import { createHlx6Client, toBulkPath, toDaItem } from '../../../../tools/apps/findreplace-pro/findreplace-pro-hlx6.js';

const API = 'https://api.aem.live/org/sites/site';
const json = (body, init = {}) => Response.json(body, init);
const limited = () => new Response(null, { status: 429, headers: { 'retry-after': '60' } });

// A fetch that answers from a table of `METHOD url` (or just `url` for GET).
function fakeFetch(answers) {
  const calls = [];
  const fetchFn = async (url, opts = {}) => {
    calls.push({ url, opts });
    const key = `${opts.method || 'GET'} ${url}`;
    const answer = answers[key] ?? (opts.method ? undefined : answers[url]);
    if (answer === undefined) return new Response(null, { status: 404 });
    return typeof answer === 'function' ? answer(url, opts) : answer.clone();
  };
  return { fetchFn, calls };
}

const client = (fetchFn) => createHlx6Client({ org: 'org', site: 'site', fetchFn });

describe('toDaItem', () => {
  it('shapes source bus entries like DA list items', () => {
    assert.deepEqual(
      toDaItem('org', 'site', '/en', { name: 'news/', 'content-type': 'application/folder' }),
      { path: '/org/site/en/news', name: 'news' },
    );
    assert.deepEqual(
      toDaItem('org', 'site', '/en', {
        name: 'index.html', 'content-type': 'text/html', 'last-modified': '2026-12-01T10:00:00.000Z',
      }),
      {
        path: '/org/site/en/index.html', name: 'index', ext: 'html', lastModified: Date.parse('2026-12-01T10:00:00.000Z'),
      },
    );
  });

  it('keeps dots in the name and takes the last one as the extension', () => {
    assert.deepEqual(
      toDaItem('org', 'site', '', { name: 'data.v2.json', 'content-type': 'application/json' }),
      { path: '/org/site/data.v2.json', name: 'data.v2', ext: 'json' },
    );
  });
});

describe('list', () => {
  it('lists a site folder from the source bus and drops hidden entries', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({
      [`${API}/source/en/`]: json([
        { name: '.da/', 'content-type': 'application/folder' },
        { name: 'news/', 'content-type': 'application/folder' },
        { name: 'index.html', 'content-type': 'text/html', 'last-modified': '2026-12-01T10:00:00.000Z' },
      ]),
    });
    const result = await client(fetchFn).list('/org/site/en');
    assert.equal(result.ok, true);
    assert.deepEqual(result.items.map(({ path }) => path), ['/org/site/en/news', '/org/site/en/index.html']);
    assert.deepEqual(calls.map(({ url }) => url), [`${API}/source/en/`]);
  });

  it('lists the site root', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({ [`${API}/source/`]: json([]) });
    assert.deepEqual(await client(fetchFn).list('/org/site'), {
      ok: true, status: 200, items: [],
    });
    assert.equal(calls[0].url, `${API}/source/`);
  });

  it('reports the status of a failed listing, and the busy message for a rate limit', async (test) => {
    fakeApiClock(test);
    const missing = await client(fakeFetch({}).fetchFn).list('/org/site/nope');
    assert.deepEqual(missing, { ok: false, status: 404, items: [] });
    const denied = await client(fakeFetch({ [`${API}/source/`]: new Response(null, { status: 403 }) }).fetchFn)
      .list('/org/site');
    assert.equal(denied.status, 403);
    const busy = await client(async () => limited()).list('/org/site');
    assert.equal(busy.ok, false);
    assert.equal(busy.error, SITE_BUSY);
  });
});

describe('list errors', () => {
  it('reports a listing it cannot read as a failure, not as an empty folder', async (test) => {
    fakeApiClock(test);
    const result = await client(fakeFetch({ [`${API}/source/en/`]: new Response('nope') }).fetchFn).list('/org/site/en');
    assert.deepEqual(result, {
      ok: false, status: 200, items: [], error: 'The site returned an invalid folder listing.',
    });
  });
});

describe('crawl', () => {
  const tree = {
    [`${API}/source/`]: json([
      { name: 'a.html', 'content-type': 'text/html' },
      { name: 'en/', 'content-type': 'application/folder' },
      { name: 'data.json', 'content-type': 'application/json' },
    ]),
    [`${API}/source/en/`]: json([
      { name: 'b.html', 'content-type': 'text/html' },
      { name: 'deep/', 'content-type': 'application/folder' },
    ]),
    [`${API}/source/en/deep/`]: json([{ name: 'c.html', 'content-type': 'text/html' }]),
  };

  it('calls back for every file below the folders, of any type', async (test) => {
    fakeApiClock(test);
    const seen = [];
    const { errors } = await client(fakeFetch(tree).fetchFn)
      .crawl(['/org/site'], (item) => { seen.push(item.path); });
    assert.deepEqual(errors, []);
    assert.deepEqual(seen.sort(), [
      '/org/site/a.html', '/org/site/data.json', '/org/site/en/b.html', '/org/site/en/deep/c.html',
    ]);
  });

  it('crawls several folders and visits a file once when they overlap', async (test) => {
    fakeApiClock(test);
    const seen = [];
    await client(fakeFetch(tree).fetchFn)
      .crawl(['/org/site/en/deep', '/org/site/en'], (item) => { seen.push(item.path); });
    assert.deepEqual(seen.sort(), ['/org/site/en/b.html', '/org/site/en/deep/c.html']);
  });

  it('treats a missing folder as empty, and reports folders it could not list', async (test) => {
    fakeApiClock(test);
    const seen = [];
    const { fetchFn } = fakeFetch({
      [`${API}/source/`]: json([
        { name: 'gone/', 'content-type': 'application/folder' },
        { name: 'locked/', 'content-type': 'application/folder' },
        { name: 'a.html', 'content-type': 'text/html' },
      ]),
      [`${API}/source/locked/`]: new Response(null, { status: 403 }),
    });
    const { errors } = await client(fetchFn).crawl(['/org/site'], (item) => { seen.push(item.path); });
    assert.deepEqual(seen, ['/org/site/a.html']);
    assert.deepEqual(errors, [{ path: '/org/site/locked', status: 403 }]);
  });

  it('keeps going when a callback fails, and reports it', async (test) => {
    fakeApiClock(test);
    const seen = [];
    const { errors } = await client(fakeFetch(tree).fetchFn).crawl(['/org/site/en'], (item) => {
      if (item.name === 'b') throw new Error('boom');
      seen.push(item.path);
    });
    assert.deepEqual(seen, ['/org/site/en/deep/c.html']);
    assert.deepEqual(errors, [{ path: '/org/site/en/b.html', error: 'boom' }]);
  });

  it('runs at most the given number of callbacks at once', async (test) => {
    fakeApiClock(test);
    const entries = Array.from({ length: 12 }, (_, i) => ({ name: `p${i}.html`, 'content-type': 'text/html' }));
    let active = 0;
    let peak = 0;
    await client(fakeFetch({ [`${API}/source/`]: json(entries) }).fetchFn).crawl(['/org/site'], async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => { setImmediate(resolve); });
      active -= 1;
    }, { concurrency: 3 });
    assert.equal(peak, 3);
  });

  it('stops listing when the signal aborts', async (test) => {
    fakeApiClock(test);
    const controller = new AbortController();
    const { fetchFn, calls } = fakeFetch(tree);
    await client(fetchFn).crawl(['/org/site'], () => { controller.abort(); }, { signal: controller.signal });
    assert.equal(calls.length, 1);
  });

  it('reports a folder it could not list at all and goes on', async (test) => {
    fakeApiClock(test);
    const seen = [];
    const { fetchFn } = fakeFetch({
      [`${API}/source/`]: json([
        { name: 'a.html', 'content-type': 'text/html' },
        { name: 'broken/', 'content-type': 'application/folder' },
      ]),
      [`${API}/source/broken/`]: () => { throw new Error('boom'); },
    });
    const { errors } = await client(fetchFn).crawl(['/org/site'], (item) => { seen.push(item.path); });
    assert.deepEqual(seen, ['/org/site/a.html']);
    assert.deepEqual(errors, [{ path: '/org/site/broken', status: 0, error: 'boom' }]);
  });

  it('reports a folder with an unreadable listing', async (test) => {
    fakeApiClock(test);
    const { errors } = await client(fakeFetch({ [`${API}/source/`]: new Response('nope') }).fetchFn)
      .crawl(['/org/site'], () => {});
    assert.deepEqual(errors, [{
      path: '/org/site', status: 200, error: 'The site returned an invalid folder listing.',
    }]);
  });
});

describe('source', () => {
  it('reads a page from the source bus', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({ [`${API}/source/en/index.html`]: new Response('<body></body>') });
    const resp = await client(fetchFn).read('/org/site/en/index.html');
    assert.equal(await resp.text(), '<body></body>');
    assert.equal(calls[0].url, `${API}/source/en/index.html`);
  });

  it('saves a page as HTML and a sheet as JSON', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({
      [`POST ${API}/source/en/index.html`]: new Response(null, { status: 201 }),
      [`POST ${API}/source/data.json`]: new Response(null, { status: 201 }),
    });
    const hlx6 = client(fetchFn);
    assert.equal((await hlx6.save('/org/site/en/index.html', '<main></main>')).status, 201);
    assert.equal((await hlx6.save('/org/site/data.json', '{}')).status, 201);
    assert.deepEqual(calls.map(({ opts }) => [opts.method, opts.headers['Content-Type'], opts.body]), [
      ['POST', 'text/html', '<main></main>'],
      ['POST', 'application/json', '{}'],
    ]);
  });

  it('sends a save again after a network error, as the save can run twice', async (test) => {
    fakeApiClock(test);
    let calls = 0;
    const fetchFn = async () => {
      calls += 1;
      if (calls < 2) throw new TypeError('Failed to fetch');
      return new Response(null, { status: 201 });
    };
    assert.equal((await client(fetchFn).save('/org/site/p.html', '<main></main>')).status, 201);
    assert.equal(calls, 2);
  });
});

describe('versions', () => {
  it('creates a version with the label as its comment', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({
      [`POST ${API}/source/en/index.html/.versions?comment=Version%20created%20by%20FindReplace%20Pro`]:
        new Response(null, { status: 201 }),
    });
    const resp = await client(fetchFn).createVersion('/org/site/en/index.html', 'Version created by FindReplace Pro');
    assert.equal(resp.status, 201);
    assert.equal(calls.length, 1);
  });

  it('lists versions newest first, the later version id first when they share a second', async (test) => {
    fakeApiClock(test);
    const { fetchFn } = fakeFetch({
      [`${API}/source/p.html/.versions`]: json([
        { version: '01A', 'version-date': '2026-12-02T10:00:00.000Z', 'version-comment': 'Backup' },
        { version: '01B', 'version-date': '2026-12-02T10:00:00.000Z', 'version-comment': 'Backup' },
        { version: '01C', 'version-date': '2026-12-01T10:00:00.000Z', 'version-comment': 'Backup' },
      ]),
    });
    const versions = await client(fetchFn).listVersions('/org/site/p.html');
    assert.deepEqual(versions.map(({ url }) => url.split('/').pop()), ['01B', '01A', '01C']);
  });

  it('lists versions as { url, label, timestamp } with the version URL', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({
      [`${API}/source/en/index.html/.versions`]: json([
        { version: '01A', 'version-date': '2026-12-01T10:00:00.000Z', 'version-operation': 'preview' },
        {
          version: '01B', 'version-date': '2026-12-02T10:00:00.000Z', 'version-comment': 'Backup', 'version-by': 'a@b.c',
        },
      ]),
    });
    assert.deepEqual(await client(fetchFn).listVersions('/org/site/en/index.html'), [
      { url: `${API}/source/en/index.html/.versions/01B`, label: 'Backup', timestamp: Date.parse('2026-12-02T10:00:00.000Z') },
      { url: `${API}/source/en/index.html/.versions/01A`, label: undefined, timestamp: Date.parse('2026-12-01T10:00:00.000Z') },
    ]);
    assert.equal(calls.length, 1);
  });

  it('answers null when the versions cannot be listed', async (test) => {
    fakeApiClock(test);
    assert.equal(await client(fakeFetch({}).fetchFn).listVersions('/org/site/gone.html'), null);
    assert.equal(
      await client(fakeFetch({ [`${API}/source/x.html/.versions`]: json({ not: 'a list' }) }).fetchFn)
        .listVersions('/org/site/x.html'),
      null,
    );
  });

  it('reads a version by its URL, and only from the API host', async (test) => {
    fakeApiClock(test);
    const url = `${API}/source/en/index.html/.versions/01B`;
    const { fetchFn, calls } = fakeFetch({ [url]: new Response('<main>old</main>') });
    const hlx6 = client(fetchFn);
    assert.equal(await (await hlx6.readUrl(url)).text(), '<main>old</main>');
    const other = await hlx6.readUrl('https://example.com/steal');
    assert.equal(other.status, 400);
    assert.equal(calls.length, 1);
  });
});

describe('preview and publish', () => {
  it('previews, publishes and unpublishes one page on the API host', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({
      [`POST ${API}/preview/drafts/test`]: new Response('{}'),
      [`POST ${API}/live/drafts/test`]: new Response('{}'),
      [`DELETE ${API}/live/drafts/test`]: new Response(null, { status: 204 }),
    });
    const hlx6 = client(fetchFn);
    assert.equal((await hlx6.preview('/drafts/test')).status, 200);
    assert.equal((await hlx6.publish('/drafts/test')).status, 200);
    assert.equal((await hlx6.unpublish('/drafts/test')).status, 204);
    assert.deepEqual(calls.map(({ url, opts }) => `${opts.method} ${url}`), [
      `POST ${API}/preview/drafts/test`, `POST ${API}/live/drafts/test`, `DELETE ${API}/live/drafts/test`,
    ]);
  });

  it('sends bulk requests to the resource root as an async job', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({
      [`POST ${API}/preview/`]: json({ job: { name: 'job-1' }, links: { self: `${API}/jobs/preview/job-1` } }),
      [`POST ${API}/live/`]: json({ job: { name: 'job-2' } }),
    });
    const hlx6 = client(fetchFn);
    await hlx6.bulk('preview', ['/a', '/b']);
    await hlx6.bulk('live', ['/a']);
    assert.deepEqual(calls.map(({ url }) => url), [`${API}/preview/`, `${API}/live/`]);
    assert.equal(calls[0].opts.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(calls[0].opts.body), { forceUpdate: true, forceAsync: true, paths: ['/a', '/b'] });
  });

  it('names an index page by its folder in a bulk request, as the source bus lists it', async (test) => {
    assert.deepEqual(
      ['/index', '/en/index', '/en/index-old', '/en/data.json', '/en/index.json', '/reindex'].map(toBulkPath),
      ['/', '/en/', '/en/index-old', '/en/data.json', '/en/index.json', '/reindex'],
    );
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({ [`POST ${API}/preview/`]: json({ links: { self: `${API}/jobs/preview/job-1` } }) });
    await client(fetchFn).bulk('preview', ['/index', '/en/index', '/en/about']);
    assert.deepEqual(JSON.parse(calls[0].opts.body).paths, ['/', '/en/', '/en/about']);
  });

  it('watches a bulk job through its details until it is done', async (test) => {
    fakeApiClock(test);
    const self = `${API}/jobs/preview/job-1`;
    const states = ['running', 'stopped'];
    const { fetchFn, calls } = fakeFetch({
      [`${self}/details`]: () => json({ state: states.shift(), progress: { processed: 2, failed: 0 } }),
    });
    const result = await client(fetchFn).watchJob(self, { maxWaitMs: 60000, intervalMs: 1000 });
    assert.equal(result.state, 'done');
    assert.deepEqual(result.job.progress, { processed: 2, failed: 0 });
    assert.equal(calls.length, 2);
  });

  it('does not follow a job link that is not on the API host', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({});
    const result = await client(fetchFn).watchJob('https://example.com/job');
    assert.equal(result.state, 'refused');
    assert.equal(calls.length, 0);
  });
});

describe('paths with characters a URL treats specially', () => {
  const odd = '/org/site/en/my page#1?.html';
  const encoded = 'en/my%20page%231%3F.html';

  it('addresses the page it names when reading, saving and versioning', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({
      [`${API}/source/${encoded}`]: new Response('<main></main>'),
      [`POST ${API}/source/${encoded}`]: new Response(null, { status: 201 }),
      [`POST ${API}/source/${encoded}/.versions?comment=Backup`]: new Response(null, { status: 201 }),
      [`${API}/source/${encoded}/.versions`]: json([]),
    });
    const hlx6 = client(fetchFn);
    await hlx6.read(odd);
    await hlx6.save(odd, '<main></main>');
    await hlx6.createVersion(odd, 'Backup');
    await hlx6.listVersions(odd);
    assert.deepEqual(calls.map(({ opts, url }) => `${opts.method || 'GET'} ${url}`), [
      `GET ${API}/source/${encoded}`,
      `POST ${API}/source/${encoded}`,
      `POST ${API}/source/${encoded}/.versions?comment=Backup`,
      `GET ${API}/source/${encoded}/.versions`,
    ]);
  });

  it('lists a folder and previews a page by their encoded paths', async (test) => {
    fakeApiClock(test);
    const { fetchFn, calls } = fakeFetch({
      [`${API}/source/en/a%20b/`]: json([]),
      [`POST ${API}/preview/en/a%20b/p%23q`]: new Response('{}'),
    });
    const hlx6 = client(fetchFn);
    await hlx6.list('/org/site/en/a b');
    await hlx6.preview('/en/a b/p#q');
    assert.deepEqual(calls.map(({ url }) => url), [`${API}/source/en/a%20b/`, `${API}/preview/en/a%20b/p%23q`]);
  });
});
