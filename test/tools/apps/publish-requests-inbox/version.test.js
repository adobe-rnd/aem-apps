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
/* eslint-disable no-underscore-dangle */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as shared from '../../../../tools/shared/hlx6.js';
import * as daFolder from '../../../../tools/shared/da-folder.js';
import fakeApiClock from '../../../fixtures/api-clock.js';

// The app and api.js import from da.live at load time, so the tests run their source in a VM.
const read = (path) => readFileSync(new URL(`../../../../tools/apps/publish-requests-inbox/${path}`, import.meta.url), 'utf8');
const between = (source, from, to) => source.slice(source.indexOf(from), source.indexOf(to));

const appSource = between(read('publish-requests-inbox.js'), 'class PublishRequestsApp', "customElements.define('publish-requests-app'");
const versionSource = between(read('api.js'), '// DA version', '// Workflow bookkeeping')
  .replace(/^export /gm, '');

// hlx6: where the site resolves. siteBackend(org, site, token) replaces the
// stub, e.g. with the real v1Backend: the worker's answer, else the admin ping.
function versionApi(daFetch, {
  hlx6 = false, siteBackend = async () => (hlx6 ? 'hlx6' : 'legacy'),
} = {}) {
  return vm.runInNewContext(`${versionSource}; ({ versionSourcePath, createVersion })`, {
    DA_ADMIN: 'https://admin.da.live',
    siteBackend,
    createSourceVersion: shared.createSourceVersion,
    isRateLimited: shared.isRateLimited,
    SITE_BUSY: shared.SITE_BUSY,
    daFetch,
    console: { warn: () => {} },
    JSON,
  });
}

function app(overrides = {}) {
  const App = vm.runInNewContext(`${appSource}; PublishRequestsApp`, {
    LitElement: class { requestUpdate() { return this; } },
    URL,
    URLSearchParams,
    window: { location: { search: '', pathname: '/inbox' } },
    console,
    html: () => '',
    nothing: '',
    INFO_ICON: '',
    Promise,
    approveRequests: async () => ({ success: true }),
    isDaFolderPath: daFolder.isDaFolderPath,
    DA_FOLDER_REFUSAL: daFolder.DA_FOLDER_REFUSAL,
    isAemApiUrl: shared.isAemApiUrl,
    ...overrides,
  });
  return Object.assign(new App(), {
    _org: 'example', _site: 'website', _path: '/page', token: 'token',
  });
}

describe('v1 inbox DA versions', () => {
  it('maps request paths to DA source paths', () => {
    const { versionSourcePath } = versionApi();
    assert.equal(versionSourcePath('/drafts/page'), 'drafts/page.html');
    assert.equal(versionSourcePath('/data/sheet.json'), 'data/sheet.json');
    assert.equal(versionSourcePath('/v1.2/page'), 'v1.2/page.html');
    assert.equal(versionSourcePath('/'), 'index.html');
    assert.equal(versionSourcePath('/drafts/'), 'drafts/index.html');
    assert.equal(versionSourcePath('/assets/file.pdf'), null);
  });

  it('posts the Approved & Published label to versionsource', async () => {
    const calls = [];
    const { createVersion } = versionApi(async (url, opts) => {
      calls.push([url, opts.method, opts.body]);
      return { ok: true };
    });
    assert.equal((await createVersion('example', 'website', '/page')).success, true);
    assert.deepEqual(calls, [
      ['https://admin.da.live/source/example/website/page.html', 'HEAD', undefined],
      ['https://admin.da.live/versionsource/example/website/page.html', 'POST', '{"label":"Approved & Published"}'],
    ]);
  });

  it('does not try to version a missing DA source', async () => {
    const calls = [];
    const { createVersion } = versionApi(async (_url, { method }) => {
      calls.push(method);
      return { ok: false, status: 404 };
    });
    const result = await createVersion('example', 'website', '/page');
    assert.equal(result.success, false);
    assert.equal(result.error, 'Source check failed: 404');
    assert.deepEqual(calls, ['HEAD']);
  });

  it('creates a Helix 6 version in the source bus with the label as its comment', async () => {
    const calls = [];
    const { createVersion } = versionApi(async (url, opts) => {
      calls.push([url, opts.method, opts.body]);
      return { ok: true };
    }, { hlx6: true });
    assert.equal((await createVersion('example', 'website', '/page')).success, true);
    // No HEAD first: the version POST checks the source itself.
    assert.deepEqual(calls, [
      ['https://api.aem.live/example/sites/website/source/page.html/.versions?comment=Approved%20%26%20Published', 'POST', undefined],
    ]);
  });

  it('reports a missing Helix 6 source from the version POST, which creates nothing', async () => {
    const calls = [];
    const { createVersion } = versionApi(async (url) => {
      calls.push(url);
      return { ok: false, status: 404 };
    }, { hlx6: true });
    const result = await createVersion('example', 'website', '/page');
    assert.equal(result.error, 'Version failed: 404');
    assert.equal(calls.length, 1);
  });

  it('retries a Helix 6 version the API host rate-limited', async () => {
    let count = 0;
    const { createVersion } = versionApi(async () => {
      count += 1;
      return count === 1 ? new Response(null, { status: 429, headers: { 'retry-after': '0' } }) : { ok: true };
    }, { hlx6: true });
    assert.equal((await createVersion('example', 'website', '/page')).success, true);
    assert.equal(count, 2);
  });

  it('says the site is busy when the API host still rate-limits the version', async (test) => {
    fakeApiClock(test);
    const limited = versionApi(async () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }), { hlx6: true });
    assert.deepEqual({ ...await limited.createVersion('example', 'website', '/page') }, {
      success: false, busy: true, error: shared.SITE_BUSY,
    });
  });

  it('reports a network error on the version as a failed version, not a busy site', async (test) => {
    fakeApiClock(test);
    const blocked = versionApi(async () => { throw new TypeError('Failed to fetch'); }, { hlx6: true });
    assert.deepEqual({ ...await blocked.createVersion('example', 'website', '/blocked') }, {
      success: false, error: 'Version failed: 500',
    });
  });

  it('versions in the source bus when the admin ping flags the site, with no sidekick read', async (test) => {
    test.mock.method(global, 'fetch', async () => new Response(null, { headers: { 'x-api-upgrade-available': 'true' } }));
    const calls = [];
    const { createVersion } = versionApi(async (url, opts) => {
      calls.push([url, opts.method]);
      return { ok: true };
    }, { siteBackend: (org, site) => shared.v1Backend(org, site, null) });
    assert.equal((await createVersion('example', 'by-ping', '/page')).success, true);
    assert.deepEqual(calls, [
      ['https://api.aem.live/example/sites/by-ping/source/page.html/.versions?comment=Approved%20%26%20Published', 'POST'],
    ]);
  });

  it('versions on DA, as before, when the admin ping fails', async (test) => {
    test.mock.method(global, 'fetch', async () => { throw new TypeError('network'); });
    const calls = [];
    const { createVersion } = versionApi(async (url, opts) => {
      calls.push([url, opts.method]);
      return { ok: true };
    }, { siteBackend: (org, site) => shared.v1Backend(org, site, null) });
    assert.equal((await createVersion('example', 'ping-down', '/page')).success, true);
    assert.deepEqual(calls, [
      ['https://admin.da.live/source/example/ping-down/page.html', 'HEAD'],
      ['https://admin.da.live/versionsource/example/ping-down/page.html', 'POST'],
    ]);
  });

  it('versions where the user\'s token resolves the site, the worker\'s answer first', async () => {
    const seen = [];
    const calls = [];
    const { createVersion } = versionApi(async (url) => {
      calls.push(url);
      return { ok: true };
    }, {
      siteBackend: async (...args) => {
        seen.push(args);
        return args[2] === 'tok' ? 'hlx6' : 'legacy';
      },
    });
    assert.equal((await createVersion('example', 'website', '/page', 'tok')).success, true);
    assert.deepEqual(seen, [['example', 'website', 'tok']]);
    assert.match(calls[0], /^https:\/\/api\.aem\.live\/example\/sites\/website\/source\/page\.html\/\.versions/);
  });

  it('passes the user\'s token to publish, bulk publish and version', async () => {
    const tokens = [];
    const record = (name, index, result) => async (...args) => {
      tokens.push([name, args[index]]);
      return result;
    };
    const inbox = app({
      publishContent: record('publish', 3, { success: true }),
      createVersion: record('version', 3, { success: true }),
      bulkPublishContent: record('bulk', 3, { success: true, links: { self: 'https://admin.example/job' } }),
      pollJobStatus: async () => ({ success: true, job: { data: { resources: [{ path: '/page', status: 200 }] } } }),
    });
    await inbox.handleApprove();
    inbox._pendingRequests = [{ path: '/page' }];
    await inbox.handleApproveAll();
    assert.deepEqual(tokens, [
      ['publish', 'token'], ['version', 'token'], ['bulk', 'token'], ['version', 'token'],
    ]);
  });

  // A .da folder holds site configuration and Request Publish data, and on
  // Helix 6 a previewed /.da/*.json is public: Approve All leaves such
  // requests out, publishes the rest, and says why.
  it('leaves requests in a .da folder out of Approve All and says why', async () => {
    const calls = [];
    const inbox = app({
      bulkPublishContent: async (_org, _site, paths) => {
        calls.push(`bulk ${paths.join(', ')}`);
        return { success: true, links: { self: 'https://admin.example/job' } };
      },
      pollJobStatus: async () => ({ success: true, job: { data: { resources: [{ path: '/one', status: 200 }] } } }),
      approveRequests: async (_org, _site, paths) => {
        calls.push(`approve ${paths.join(', ')}`);
        return { success: true };
      },
      createVersion: async () => ({ success: true }),
    });
    inbox._pendingRequests = [{ path: '/one' }, { path: '/.da/notes' }];
    await inbox.handleApproveAll();
    assert.deepEqual(calls, ['bulk /one', 'approve /one']);
    assert.equal(inbox._message.type, 'error');
    assert.ok(inbox._message.text.endsWith(`Not published: /.da/notes. ${daFolder.DA_FOLDER_REFUSAL}`), inbox._message.text);
    assert.deepEqual(inbox._pendingRequests.map((row) => row.path), ['/.da/notes']);
  });

  it('publishes nothing when every request in Approve All is in a .da folder', async () => {
    const calls = [];
    const inbox = app({
      bulkPublishContent: async () => { calls.push('bulk'); return { success: true }; },
    });
    inbox._pendingRequests = [{ path: '/.da/notes' }];
    await inbox.handleApproveAll();
    assert.deepEqual(calls, []);
    assert.deepEqual([inbox._message.type, inbox._message.text], ['error', `Not published: /.da/notes. ${daFolder.DA_FOLDER_REFUSAL}`]);
    assert.equal(inbox._approveAllProcessing, false);
  });

  // On Helix 6 a watch can fail after some pages went live: the job was
  // cancelled or expired, the time ran out while it was still running, or its
  // status read was refused. Approve All records the pages the job had
  // confirmed by its last read and reports the rest as not confirmed, as the v2
  // inbox does. A failed legacy watch records nothing, as before.
  describe('Approve All after a failed Helix 6 watch', () => {
    const PATHS = ['/one', '/two', '/three', '/four'];
    const CHECK = 'Check the live pages before retrying.';
    const failed = (error, job) => async () => ({
      success: false, partial: true, error, job,
    });
    const ended = (state, resources) => failed(`The publish job was ${state}.`, { state, data: { resources } });
    let recordAs;
    beforeEach(() => {
      recordAs = (paths) => ({
        success: true, approved: paths, notFound: [], unauthorized: [],
      });
    });
    function approveAll(pollJobStatus, self = 'https://api.aem.live/example/sites/website/jobs/live-publish/job-1') {
      const calls = [];
      const inbox = app({
        bulkPublishContent: async () => {
          calls.push('bulk');
          return { success: true, links: { self } };
        },
        pollJobStatus,
        // The worker's answer: what it recorded, and why it didn't record the rest.
        approveRequests: async (_org, _site, paths) => {
          calls.push(`approve ${paths.join(', ')}`);
          return recordAs(paths);
        },
        createVersion: async (_org, _site, path) => {
          calls.push(`version ${path}`);
          return { success: true };
        },
      });
      inbox._pendingRequests = PATHS.map((path) => ({ path }));
      return { inbox, calls };
    }
    const outcome = (inbox) => ({
      type: inbox._message.type,
      text: inbox._message.text,
      pending: inbox._pendingRequests.map((row) => row.path),
      processing: inbox._approveAllProcessing,
    });

    ['cancelled', 'expired'].forEach((state) => {
      it(`records the pages the job confirmed before it was ${state}, and reports the rest`, async () => {
        const { inbox, calls } = approveAll(ended(state, [
          { path: '/one', status: 200 }, { path: '/two', status: 304 }, { path: '/three', status: 500 },
        ]));
        await inbox.handleApproveAll();
        assert.deepEqual(calls, ['bulk', 'approve /one, /two', 'version /one', 'version /two']);
        assert.deepEqual(outcome(inbox), {
          type: 'error',
          text: `Published 2 of 4. Publication not confirmed for: /three, /four. The publish job was ${state}. ${CHECK}`,
          pending: ['/three', '/four'],
          processing: false,
        });
      });
    });

    it('reports success when the job had confirmed every page before it ended', async () => {
      const { inbox, calls } = approveAll(ended('cancelled', PATHS.map((path) => ({ path, status: 200 }))));
      await inbox.handleApproveAll();
      assert.deepEqual(calls.slice(0, 2), ['bulk', 'approve /one, /two, /three, /four']);
      assert.deepEqual(outcome(inbox), {
        type: 'success', text: 'All 4 requests published successfully!', pending: [], processing: false,
      });
    });

    it('records nothing when the job ended before confirming a page', async () => {
      const { inbox, calls } = approveAll(ended('expired', []));
      await inbox.handleApproveAll();
      assert.deepEqual(calls, ['bulk']);
      assert.equal(inbox._message.text, `Published 0 of 4. Publication not confirmed for: /one, /two, /three, /four. The publish job was expired. ${CHECK}`);
      assert.equal(inbox._pendingRequests.length, 4);
    });

    it('records what the job had confirmed when the time ran out while it was running', async () => {
      const { inbox, calls } = approveAll(failed('Job polling timed out or encountered an error', {
        state: 'running', data: { resources: [{ path: '/one', status: 200 }] },
      }));
      await inbox.handleApproveAll();
      assert.deepEqual(calls, ['bulk', 'approve /one', 'version /one']);
      assert.deepEqual(outcome(inbox), {
        type: 'error',
        text: `Published 1 of 4. Publication not confirmed for: /two, /three, /four. Job polling timed out or encountered an error. ${CHECK}`,
        pending: ['/two', '/three', '/four'],
        processing: false,
      });
    });

    it('records what the job had confirmed when its status read was refused', async () => {
      const { inbox, calls } = approveAll(failed('Job status check failed: 404', {
        state: 'running', data: { resources: [{ path: '/one', status: 200 }, { path: '/two', status: 304 }] },
      }));
      await inbox.handleApproveAll();
      assert.deepEqual(calls, ['bulk', 'approve /one, /two', 'version /one', 'version /two']);
      assert.equal(inbox._message.text, `Published 2 of 4. Publication not confirmed for: /three, /four. Job status check failed: 404. ${CHECK}`);
      assert.deepEqual(inbox._pendingRequests.map((row) => row.path), ['/three', '/four']);
    });

    it('reports every page as not confirmed when the watch never read the job', async () => {
      const { inbox, calls } = approveAll(failed('Job status check failed: 403', undefined));
      await inbox.handleApproveAll();
      assert.deepEqual(calls, ['bulk']);
      assert.deepEqual(outcome(inbox), {
        type: 'error',
        text: `Published 0 of 4. Publication not confirmed for: /one, /two, /three, /four. Job status check failed: 403. ${CHECK}`,
        pending: PATHS,
        processing: false,
      });
    });

    // The worker records only requests still pending and the caller's to
    // approve: on Helix 6 only those leave the list, and the rest say why,
    // never as an author notification failure.
    it('keeps the requests the worker did not record, and says why', async () => {
      recordAs = (paths) => ({
        success: true, approved: paths.filter((p) => p === '/one'), notFound: ['/two'], unauthorized: [],
      });
      const { inbox } = approveAll(ended('cancelled', [{ path: '/one', status: 200 }, { path: '/two', status: 304 }]));
      await inbox.handleApproveAll();
      assert.deepEqual(outcome(inbox), {
        type: 'error',
        text: `Published 2 of 4. Publication not confirmed for: /three, /four. The publish job was cancelled. ${CHECK} Published, but no longer pending, so not recorded: /two.`,
        pending: ['/two', '/three', '/four'],
        processing: false,
      });
    });

    it('keeps every published request when the approval was not recorded', async () => {
      recordAs = () => ({ success: false, error: 'Publish requests changed while saving. Please retry.' });
      const { inbox, calls } = approveAll(ended('expired', [{ path: '/one', status: 200 }, { path: '/two', status: 200 }]));
      await inbox.handleApproveAll();
      assert.deepEqual(calls, ['bulk', 'approve /one, /two', 'version /one', 'version /two']);
      assert.deepEqual(outcome(inbox), {
        type: 'error',
        text: `Published 2 of 4. Publication not confirmed for: /three, /four. The publish job was expired. ${CHECK} Published, but the approval wasn't recorded for: /one, /two (Publish requests changed while saving. Please retry.). Refresh to check them.`,
        pending: PATHS,
        processing: false,
      });
      assert.doesNotMatch(inbox._message.text, /Author notification/);
    });

    it('keeps a request the caller may not approve after a completed job too', async () => {
      recordAs = (paths) => ({
        success: true, approved: paths.filter((p) => p !== '/four'), notFound: [], unauthorized: ['/four'],
      });
      const { inbox } = approveAll(async () => ({
        success: true, job: { state: 'stopped', data: { resources: PATHS.map((path) => ({ path, status: 200 })) } },
      }));
      await inbox.handleApproveAll();
      assert.deepEqual(outcome(inbox), {
        type: 'error',
        text: "All 4 requests published. Published, but not recorded: you can't approve /four.",
        pending: ['/four'],
        processing: false,
      });
    });

    it('names a request the worker left out of its answer', async () => {
      recordAs = () => ({
        success: true, approved: ['/one'], notFound: [], unauthorized: [],
      });
      const { inbox } = approveAll(ended('cancelled', [{ path: '/one', status: 200 }, { path: '/two', status: 200 }]));
      await inbox.handleApproveAll();
      assert.match(inbox._message.text, /Published, but the approval wasn't recorded for: \/two\. Refresh to check them\.$/);
      assert.deepEqual(inbox._pendingRequests.map((row) => row.path), ['/two', '/three', '/four']);
    });

    // Legacy sites keep their answers, the optimistic list included.
    it('keeps the legacy answers when the worker records only some requests', async () => {
      recordAs = (paths) => ({
        success: true, approved: paths.filter((p) => p === '/one'), notFound: ['/two'], unauthorized: [],
      });
      const { inbox } = approveAll(async () => ({
        success: true, job: { data: { resources: [{ path: '/one', status: 200 }, { path: '/two', status: 200 }] } },
      }), 'https://admin.example/job');
      await inbox.handleApproveAll();
      assert.deepEqual(outcome(inbox), {
        type: 'error',
        text: 'Published 2 of 4. Publication not confirmed for: /three, /four.',
        pending: ['/three', '/four'],
        processing: false,
      });
    });

    it('records nothing when a legacy watch fails, as before', async () => {
      const { inbox, calls } = approveAll(async () => ({ success: false, error: 'Job polling timed out or encountered an error' }));
      await inbox.handleApproveAll();
      assert.deepEqual(calls, ['bulk']);
      assert.deepEqual(outcome(inbox), {
        type: 'error',
        text: 'Bulk publish job did not complete in time. Some pages may still be publishing. Job polling timed out or encountered an error',
        pending: PATHS,
        processing: false,
      });
    });
  });

  it('records approval before creating a version after a single publish', async () => {
    const calls = [];
    const inbox = app({
      createVersion: async (_org, _site, path) => { calls.push(`version ${path}`); return { success: true }; },
      publishContent: async () => { calls.push('publish'); return { success: true }; },
      approveRequests: async () => { calls.push('approve'); return { success: true }; },
    });
    await inbox.handleApprove();
    assert.deepEqual(calls, ['publish', 'approve', 'version /page']);
    assert.equal(inbox._state, 'approved');
    assert.equal(inbox._message, null);
  });

  it('does not version a failed publish from the inbox', async () => {
    const calls = [];
    const inbox = app({
      createVersion: async () => { calls.push('version'); return { success: true }; },
      publishContent: async () => { calls.push('publish'); return { success: false, error: '403' }; },
    });
    inbox._pendingRequests = [{ path: '/page' }];
    await inbox.handleInboxApprove({ path: '/page' });
    assert.deepEqual(calls, ['publish']);
    assert.equal(inbox._message.type, 'error');
  });

  it('still publishes and warns when the version fails', async () => {
    const calls = [];
    const inbox = app({
      createVersion: async () => { calls.push('version'); return { success: false, error: 'Version failed: 500' }; },
      approveRequests: async () => { calls.push('approve'); return { success: true }; },
      publishContent: async () => { calls.push('publish'); return { success: true }; },
    });
    inbox._pendingRequests = [{ path: '/page' }];
    await inbox.handleInboxApprove({ path: '/page' });
    assert.deepEqual(calls, ['publish', 'approve', 'version']);
    assert.equal(inbox._message.type, 'info');
    assert.match(inbox._message.text, /Published: \/page DA version not created \(Version failed: 500\)/);
  });

  it('versions only confirmed bulk resources and names version failures', async () => {
    const calls = [];
    const inbox = app({
      createVersion: async (_org, _site, path) => {
        calls.push(`version ${path}`);
        return { success: path !== '/two', error: 'Version failed: 500' };
      },
      bulkPublishContent: async () => {
        calls.push('bulk');
        return { success: true, links: { self: 'https://admin.example/job' } };
      },
      pollJobStatus: async () => {
        calls.push('poll');
        return {
          success: true,
          job: {
            data: {
              resources: [
                { path: '/one', status: 200 },
                { path: '/two', status: 304 },
                { path: '/failed', status: 500 },
              ],
            },
          },
        };
      },
      approveRequests: async (_org, _site, paths) => {
        calls.push(`approve ${paths.join(', ')}`);
        return { success: true };
      },
    });
    inbox._pendingRequests = [{ path: '/one' }, { path: '/two' }, { path: '/failed' }, { path: '/unknown' }];
    await inbox.handleApproveAll();
    assert.deepEqual(calls, ['bulk', 'poll', 'approve /one, /two', 'version /one', 'version /two']);
    assert.equal(inbox._message.type, 'error');
    assert.match(inbox._message.text, /Published 2 of 4.*DA version not created for: \/two\./);
    assert.deepEqual(inbox._pendingRequests.map((row) => row.path), ['/failed', '/unknown']);
  });

  it('limits concurrent version requests', async () => {
    let inFlight = 0;
    let peak = 0;
    const calls = [];
    const inbox = app({
      createVersion: async (_org, _site, path) => {
        calls.push(path);
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await Promise.resolve();
        inFlight -= 1;
        return { success: true };
      },
    });
    const paths = Array.from({ length: 8 }, (_, index) => `/page-${index}`);
    assert.equal(await inbox.versionPublishedPaths(paths), '');
    assert.deepEqual(calls, paths);
    assert.equal(peak, 6);
  });

  it('stops versioning at the first busy answer and names the pages left without a version', async () => {
    const calls = [];
    const inbox = app({
      createVersion: async (_org, _site, path) => {
        calls.push(path);
        return path === '/page-2' ? { success: false, busy: true, error: shared.SITE_BUSY } : { success: true };
      },
    });
    const paths = Array.from({ length: 8 }, (_, index) => `/page-${index}`);
    assert.equal(
      await inbox.versionPublishedPaths(paths),
      ' The site was busy, so no DA version was created for: /page-2, /page-6, /page-7.',
    );
    assert.deepEqual(calls, paths.slice(0, 6));
  });

  it('does not approve or version a bulk response without a job link', async () => {
    const calls = [];
    const inbox = app({
      createVersion: async () => { calls.push('version'); return { success: true }; },
      bulkPublishContent: async () => ({ success: true }),
      approveRequests: async () => { calls.push('approve'); return { success: true }; },
    });
    inbox._pendingRequests = [{ path: '/page' }];
    await inbox.handleApproveAll();
    assert.deepEqual(calls, []);
    assert.equal(inbox._message.type, 'error');
    assert.equal(inbox._pendingRequests.length, 1);
  });
});
