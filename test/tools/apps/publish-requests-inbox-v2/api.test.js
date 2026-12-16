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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as api from '../../../../tools/apps/publish-requests-inbox-v2/api.js';
import * as shared from '../../../../tools/shared/hlx6.js';
import * as daFolder from '../../../../tools/shared/da-folder.js';

const source = readFileSync(new URL('../../../../tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2.js', import.meta.url), 'utf8');

function fixture(overrides = {}) {
  const scope = {
    ...api,
    isDaFolderPath: daFolder.isDaFolderPath,
    DA_FOLDER_REFUSAL: daFolder.DA_FOLDER_REFUSAL,
    createVersion: async () => ({ success: true }),
    LitElement: class { requestUpdate() { return this; } },
    URL,
    URLSearchParams,
    window: { location: { search: '', pathname: '/inbox' } },
    console,
    html: (strings, ...values) => strings.reduce((text, part, index) => `${text}${part}${values[index] ?? ''}`, ''),
    nothing: '',
    ...overrides,
  };
  const start = source.indexOf('class PublishRequestsApp');
  const end = source.indexOf("customElements.define('publish-requests-app'");
  const App = vm.runInNewContext(`${source.slice(start, end)}; PublishRequestsApp`, scope);
  const app = new App();
  Object.assign(app, {
    _org: 'example', _site: 'website', _path: '/page', token: 'token',
  });
  return app;
}

describe('inbox v2 API', () => {
  it('can load approval helpers without loading the browser SDK', () => {
    assert.equal(typeof api.isFinalStep, 'function');
    assert.equal(typeof api.approveRequests, 'function');
  });

  it('distinguishes intermediate and final staffed steps', () => {
    assert.equal(api.isFinalStep({ stepInfo: { current: 1, lastStaffed: 2 } }), false);
    assert.equal(api.isFinalStep({
      isFinal: true, stepInfo: { current: 2, lastStaffed: 2 },
    }), true);
    assert.equal(api.isFinalStep({ stepInfo: { current: 1, lastStaffed: null } }), false);
  });

  it('fails closed without explicit worker finality or a current step', () => {
    [undefined, {}, { isFinal: true },
      { stepInfo: { current: 2, lastStaffed: 2 } },
      { stepInfo: { current: 3, lastStaffed: 2 } },
      { isFinal: true, stepInfo: { current: 3, lastStaffed: 2, complete: true } },
      { isFinal: false, stepInfo: { current: 2, lastStaffed: 2 } },
    ].forEach((row) => assert.equal(api.isFinalStep(row), false));
    assert.equal(api.isFinalStep({
      isFinal: true, stepInfo: { current: 1, lastStaffed: 2 },
    }), true);
  });

  it('preserves per-path worker outcomes including partial stale results', async (test) => {
    test.mock.method(global, 'fetch', async () => Response.json({
      approved: ['/page'],
      completed: [],
      advanced: ['/page'],
      stale: ['/stale'],
      unauthorized: ['/denied'],
      notFound: ['/gone'],
    }));
    global.window = { location: { hostname: 'localhost', search: '' } };
    test.after(() => { delete global.window; });
    const result = await api.approveRequests('example', 'website', ['/page', '/stale'], 'token', 1);
    assert.deepEqual(result.approved, ['/page']);
    assert.deepEqual(result.stale, ['/stale']);
    assert.deepEqual(result.advanced, ['/page']);
    assert.deepEqual(result.unauthorized, ['/denied']);
    assert.deepEqual(result.notFound, ['/gone']);
  });

  [401, 403, 500, 502].forEach((status) => {
    it(`does not turn worker ${status} responses into empty queues`, async (test) => {
      global.window = { location: { hostname: 'localhost', search: '' } };
      test.after(() => { delete global.window; });
      test.mock.method(global, 'fetch', async () => Response.json({ error: 'Worker failure' }, { status }));
      await assert.rejects(
        api.getAllPendingRequestsForUser('org', 'site', null, 'token'),
        (error) => error.status === status,
      );
      await assert.rejects(
        api.getAllPendingRequestsByRequester('org', 'site', null, 'token'),
        (error) => error.status === status,
      );
      await assert.rejects(
        api.checkPublishRequest('org', 'site', '/page', 'token'),
        (error) => error.status === status,
      );
    });
  });

  it("shows the worker's busy answer once, in its own words", async (test) => {
    global.window = { location: { hostname: 'localhost', search: '' } };
    test.after(() => { delete global.window; });
    const busy = 'The site is busy right now. Try again in about a minute.';
    test.mock.method(global, 'fetch', async () => Response.json(
      { error: busy, code: 'rate-limited', retryAfter: 60 },
      { status: 503, headers: { 'retry-after': '60' } },
    ));
    await assert.rejects(
      api.getAllPendingRequestsForUser('org', 'site', null, 'token'),
      (error) => error.message === busy && error.status === 503,
    );
  });

  it('keeps the wording for a worker outage and any answer but a 503 rate-limited', async (test) => {
    global.window = { location: { hostname: 'localhost', search: '' } };
    test.after(() => { delete global.window; });
    const answers = [
      Response.json({ error: "Can't check permissions right now.", code: 'permission-check-unavailable' }, { status: 503 }),
      Response.json({ error: 'Slow down.', code: 'rate-limited' }, { status: 429 }),
    ];
    test.mock.method(global, 'fetch', async () => answers.shift());
    await assert.rejects(
      api.checkPublishRequest('org', 'site', '/page', 'token'),
      { message: "The workflow backend is unavailable. Retry later. Can't check permissions right now. (503)" },
    );
    await assert.rejects(
      api.checkPublishRequest('org', 'site', '/page', 'token'),
      { message: 'The workflow service returned an invalid response. Slow down. (429)' },
    );
  });

  it('preserves successful mutation email warnings and failure status', async (test) => {
    global.window = { location: { hostname: 'localhost', search: '' } };
    test.after(() => { delete global.window; });
    const emailErrors = [{ error: 'Mail unavailable' }];
    test.mock.method(global, 'fetch', async () => Response.json({ success: true, emailErrors }));
    const result = await api.rejectRequest('org', 'site', '/page', 'Reason', 'token');
    assert.deepEqual(result.emailErrors, emailErrors);
  });

  it('looks up one page with an explicit page role', async (test) => {
    global.window = { location: { hostname: 'localhost', search: '' } };
    test.after(() => { delete global.window; });
    test.mock.method(global, 'fetch', async (href) => {
      const url = new URL(href);
      assert.equal(url.searchParams.get('role'), 'page');
      assert.equal(url.searchParams.get('path'), '/page');
      return Response.json({ requests: [{ path: '/page', status: 'pending' }] });
    });
    assert.equal((await api.checkPublishRequest('org', 'site', '/page', 'token')).path, '/page');
  });

  it('requests the approver queue explicitly', async (test) => {
    global.window = { location: { hostname: 'localhost', search: '' } };
    test.after(() => { delete global.window; });
    test.mock.method(global, 'fetch', async (href) => {
      assert.equal(new URL(href).searchParams.get('role'), 'approver');
      return Response.json({ requests: [] });
    });
    await api.getAllPendingRequestsForUser('org', 'site', null, 'token');
  });

  it('never sends an approval without a valid expected step', async (test) => {
    global.window = { location: { hostname: 'localhost', search: '' } };
    test.after(() => { delete global.window; });
    const mocked = test.mock.method(global, 'fetch', async () => Response.json({ approved: ['/page'] }));
    const results = await Promise.all([undefined, null, 0, -1, '1'].map((step) => (
      api.approveRequests('org', 'site', ['/page'], 'token', step)
    )));
    assert.equal(mocked.mock.callCount(), 0);
    results.forEach((result) => {
      assert.equal(result.success, false);
      assert.match(result.error, /step.*refresh|refresh.*step/i);
    });
  });

  it('sends final true only for explicitly final approvals', async (test) => {
    global.window = { location: { hostname: 'localhost', search: '' } };
    test.after(() => { delete global.window; });
    const bodies = [];
    test.mock.method(global, 'fetch', async (_href, opts) => {
      const body = JSON.parse(opts.body);
      bodies.push(body);
      return Response.json(body.final ? { completed: ['/page'] }
        : { advanced: ['/page'] });
    });
    await api.approveRequests('org', 'site', ['/page'], 'token', 1, true);
    const intermediate = await api.approveRequests('org', 'site', ['/page'], 'token', 1, false);
    assert.equal(intermediate.success, true);
    assert.equal(bodies[0].final, true);
    assert.equal(Object.hasOwn(bodies[1], 'final'), false);
    assert.equal(bodies[0].step, 1);
  });
});

describe('inbox v2 approval handlers', () => {
  const finalRow = {
    path: '/page',
    isFinal: true,
    canApproveNow: true,
    stepInfo: { current: 1, lastStaffed: 1 },
  };

  // While a Helix 6 publish waits for the busy site, the inbox says so.
  describe('waiting for a busy site', () => {
    const WAITING = 'The site is busy right now. Waiting about a minute before trying again…';
    const row = { ...finalRow, created: '2026-12-02T00:00:00Z', requester: 'author@example.com' };

    it('says it waits while watching the job', async () => {
      const seen = [];
      const app = fixture({
        SITE_BUSY_WAITING: WAITING,
        getAllPendingRequestsForUser: async () => (seen.length ? [] : [row]),
        bulkPublishContent: async () => ({ success: true, links: { self: 'https://api.aem.live/example/sites/website/jobs/live-publish/j' } }),
        pollJobStatus: async (self, { onWait }) => {
          onWait(60000);
          // eslint-disable-next-line no-use-before-define
          seen.push(['job', { ...app._message }]);
          return { success: true, job: { data: { resources: [{ path: '/page', status: 200 }] } } };
        },
        approveRequests: async (_org, _site, paths) => ({ completed: paths }),
      });
      app._pendingRequests = [row];
      await app.handleApproveAll();
      assert.deepEqual(seen, [['job', { type: 'info', text: WAITING }]]);
    });

    it('stops versioning at the first busy answer and names the pages left without a version', async () => {
      const calls = [];
      const app = fixture({
        createVersion: async (_org, _site, path) => {
          calls.push(path);
          if (path === '/page-1') return { success: false, error: 'Version failed: 404' };
          return path === '/page-2' ? { success: false, busy: true, error: 'busy' } : { success: true };
        },
      });
      const paths = Array.from({ length: 8 }, (_, index) => `/page-${index}`);
      assert.equal(
        await app.versionPublishedPaths(paths),
        'DA version not created for: /page-1. The site was busy, so no DA version was created for: /page-2, /page-6, /page-7.',
      );
      assert.deepEqual(calls, paths.slice(0, 6));
      assert.equal(await app.versionPublishedPaths(['/page-0']), null);
    });
  });

  // A .da folder holds site configuration and Request Publish data, and on
  // Helix 6 a previewed /.da/*.json is public: the inbox never approves or
  // publishes such a request, as the worker refuses it too.
  describe('requests in a .da folder', () => {
    const daRow = {
      ...finalRow, path: '/.da/notes', created: '2026-12-01T00:00:00Z', requester: 'author@example.com',
    };

    it('refuses to approve one, before reading, publishing or recording', async () => {
      const calls = [];
      const app = fixture({
        checkPublishRequest: async () => { calls.push('read'); return daRow; },
        publishContent: async () => { calls.push('publish'); return { success: true }; },
        approveRequests: async () => { calls.push('approve'); return { success: true, completed: [daRow.path] }; },
      });
      app._path = daRow.path;
      app._reviewRequest = daRow;
      await app.handleApprove();
      assert.deepEqual(calls, []);
      assert.deepEqual([app._message.type, app._message.text], ['error', daFolder.DA_FOLDER_REFUSAL]);
    });

    it('leaves them out of Approve All, approves the rest and says why', async () => {
      const page = { ...finalRow, created: '2026-12-02T00:00:00Z', requester: 'author@example.com' };
      const calls = [];
      const app = fixture({
        getAllPendingRequestsForUser: async () => (calls.includes('approve /page') ? [daRow] : [page, daRow]),
        bulkPublishContent: async (_org, _site, paths) => {
          calls.push(`bulk ${paths.join(' ')}`);
          return { success: true, links: { self: 'https://admin.example/job' } };
        },
        pollJobStatus: async () => ({ success: true, job: { data: { resources: [{ path: '/page', status: 200 }] } } }),
        approveRequests: async (_org, _site, paths, _token, _step, final) => {
          calls.push(...paths.map((path) => `approve ${path}`));
          return final ? { completed: paths } : { advanced: paths };
        },
      });
      app._pendingRequests = [page, daRow];
      await app.handleApproveAll();
      assert.deepEqual(calls, ['bulk /page', 'approve /page']);
      assert.equal(app._message.type, 'error');
      assert.match(app._message.text, /^1 published\./);
      assert.ok(app._message.text.includes(`Not approved: /.da/notes. ${daFolder.DA_FOLDER_REFUSAL}`), app._message.text);
    });

    it('approves nothing when every request it lists is in a .da folder', async () => {
      const calls = [];
      const app = fixture({
        getAllPendingRequestsForUser: async () => { calls.push('list'); return [daRow]; },
        bulkPublishContent: async () => { calls.push('bulk'); return { success: true }; },
        approveRequests: async () => { calls.push('approve'); return {}; },
      });
      app._pendingRequests = [daRow];
      await app.handleApproveAll();
      assert.deepEqual(calls, []);
      assert.deepEqual(
        [app._message.type, app._message.text],
        ['error', `Not approved: /.da/notes. ${daFolder.DA_FOLDER_REFUSAL}`],
      );
      assert.equal(app._approveAllProcessing, false);
    });
  });

  it('replaces spoofed review metadata with worker data and a canonical preview', async () => {
    const app = fixture({
      checkPublishRequest: async () => ({
        ...finalRow, requester: 'author@example.com', comment: 'Actual request note',
      }),
    });
    app._authorEmail = 'ceo@attacker.example';
    app._comment = 'Approved by legal';
    app._previewUrl = ['javascript', 'alert(1)'].join(':');
    await app.initReview();
    assert.equal(app._authorEmail, 'author@example.com');
    assert.equal(app._comment, 'Actual request note');
    assert.equal(app._previewUrl, 'https://main--website--example.aem.page/page');
  });

  it('preserves env and ref across links and inline navigation', () => {
    const browser = {
      location: { search: '?env=ci&ref=rpfix&path=/old', pathname: '/inbox' },
      history: {
        replaceState: (_data, _unused, href) => {
          browser.location.search = new URL(href, 'https://example.com').search;
        },
      },
    };
    const app = fixture({ window: browser });
    app.context = { org: 'adobe-rnd', repo: 'aem-apps' };
    [app.getReviewUrl({ path: '/page' }), app.getInboxUrl()].forEach((href) => {
      const url = new URL(href);
      assert.equal(url.searchParams.get('env'), 'ci');
      assert.equal(url.searchParams.get('ref'), 'rpfix');
    });
    app.updateUrl({ org: 'other', site: 'another' });
    const params = new URLSearchParams(browser.location.search);
    assert.equal(params.get('env'), 'ci');
    assert.equal(params.get('ref'), 'rpfix');
    assert.equal(params.has('path'), false);
  });

  it('persistently warns that CI approvals still publish live content', () => {
    const app = fixture({ window: { location: { search: '?env=ci' } } });
    app._state = 'inbox';
    app.renderToolbar = () => '';
    app.renderMessage = () => '';
    app.renderContent = () => '';
    assert.match(app.render(), /CI workflow.*[\s\S]*live site/);
    assert.match(app.render(), /role="status"/);
  });

  it('shows review lookup errors instead of no-request state', async () => {
    const app = fixture({
      checkPublishRequest: async () => { throw new Error('Backend unavailable (502)'); },
    });
    await app.initReview();
    assert.equal(app._state, 'error');
    assert.match(app._message.text, /502/);
    assert.match(app.renderError(), /Retry/);
  });

  it('shows email failure as a warning after a recorded approval', async () => {
    const app = fixture({
      checkPublishRequest: async () => finalRow,
      publishContent: async () => ({ success: true }),
      approveRequests: async () => ({
        success: true, completed: ['/page'], emailErrors: [{ error: 'Mail unavailable' }],
      }),
    });
    app._reviewRequest = finalRow;
    await app.handleApprove();
    assert.equal(app._state, 'approved');
    assert.equal(app._message.type, 'info');
    assert.match(app._message.text, /notification.*failed|emails.*not.*sent/i);
  });

  it('uses worker eligibility without fetching a flat approver list', async () => {
    const app = fixture({
      checkPublishRequest: async () => finalRow,
      getApproversForPath: async () => { throw new Error('Unnecessary approver lookup'); },
    });
    app._userEmail = 'reviewer@example.com';
    await app.initReview();
    assert.equal(app._state, 'review');
  });

  it('handles observer rows without comment or step', async () => {
    const app = fixture({
      checkPublishRequest: async () => ({ ...finalRow, canApproveNow: false }),
      getApproversForPath: async () => { throw new Error('Unnecessary approver lookup'); },
    });
    app._userEmail = 'observer@example.com';
    app._comment = 'Old note';
    await app.initReview();
    assert.equal(app._comment, '');
    assert.equal(app._state, 'review');
    assert.equal(app._reviewRequest.canApproveNow, false);
  });

  it('revalidates a final request before publishing', async () => {
    const calls = [];
    const app = fixture({
      checkPublishRequest: async () => { calls.push('read'); return null; },
      publishContent: async () => { calls.push('publish'); return { success: true }; },
      approveRequests: async () => ({ success: true, completed: ['/page'] }),
    });
    app._reviewRequest = finalRow;
    await app.handleApprove();
    assert.deepEqual(calls, ['read']);
    assert.match(app._message.text, /changed|refresh/i);
  });

  it('keeps a published request visible when the worker did not complete it', async () => {
    const app = fixture({
      checkPublishRequest: async () => finalRow,
      publishContent: async () => ({ success: true }),
      approveRequests: async () => ({ success: true, completed: [], advanced: [{ path: '/page' }] }),
    });
    app._pendingRequests = [finalRow];
    await app.handleInboxApprove(finalRow);
    assert.equal(app._pendingRequests.length, 1);
    assert.match(app._message.text, /published.*workflow.*not completed/i);
  });

  it('re-reads a conflicting approval and releases its processing guard', async () => {
    let reads = 0;
    const app = fixture({
      checkPublishRequest: async () => { reads += 1; return finalRow; },
      publishContent: async () => ({ success: true }),
      approveRequests: async () => ({ success: false, status: 409, error: 'Finality changed' }),
    });
    await app.handleInboxApprove(finalRow);
    assert.equal(reads, 2);
    assert.match(app._message.text, /conflict.*refresh/i);
    assert.equal(app._processingPaths.size, 0);
  });

  it('groups approvals by the current step', async () => {
    const calls = [];
    const app = fixture({
      approveRequests: async (...args) => {
        calls.push(args);
        return { success: true, approved: args[2], advanced: args[2] };
      },
    });
    const result = await app.approveGrouped([
      { path: '/one', stepInfo: { current: 1 } },
      { path: '/two', stepInfo: { current: 2 } },
    ]);
    assert.deepEqual(calls.map((args) => args[4]), [1, 2]);
    assert.deepEqual(Array.from(result.approved), ['/one', '/two']);
  });

  it('retains successful paths in a group with stale and unauthorized requests', async () => {
    const app = fixture({
      approveRequests: async () => ({
        success: false,
        approved: ['/one', '/denied'],
        advanced: ['/one', '/denied'],
        stale: ['/stale'],
        unauthorized: ['/denied'],
        notFound: ['/gone'],
      }),
    });
    const rows = ['/one', '/stale', '/denied', '/gone'].map((path) => ({
      path, isFinal: false, stepInfo: { current: 1 },
    }));
    const result = await app.approveGrouped(rows);
    assert.deepEqual(Array.from(result.approved), ['/one']);
    assert.match(result.error, /stale|conflict/i);
    assert.match(result.error, /denied|authoriz/i);
    assert.match(result.error, /gone|not found/i);
  });

  it('separates final and intermediate requests on the same step', async () => {
    const calls = [];
    const app = fixture({
      approveRequests: async (...args) => {
        calls.push(args);
        return args[5] ? { completed: args[2] }
          : { advanced: args[2] };
      },
    });
    const result = await app.approveGrouped([
      { path: '/final', isFinal: true, stepInfo: { current: 1 } },
      { path: '/next', isFinal: false, stepInfo: { current: 1 } },
    ]);
    assert.deepEqual(calls.map((args) => args[5]), [true, false]);
    assert.deepEqual(Array.from(result.approved), ['/final', '/next']);
  });

  it('advances intermediate requests even when bulk publishing fails', async () => {
    const calls = [];
    const rows = [finalRow, { ...finalRow, path: '/next', isFinal: false }];
    const app = fixture({
      checkPublishRequest: async (_org, _site, path) => rows.find((row) => row.path === path),
      bulkPublishContent: async () => {
        calls.push('bulk');
        return { success: false, error: 'Backend failed' };
      },
      approveRequests: async (_org, _site, paths) => {
        calls.push(...paths);
        return { advanced: paths };
      },
      // the worker no longer lists what this user advanced
      getAllPendingRequestsForUser: async () => rows.filter((row) => !calls.includes(row.path)),
    });
    app._pendingRequests = rows;
    await app.handleApproveAll();
    assert.deepEqual(calls, ['/next', 'bulk']);
    assert.deepEqual(Array.from(app._pendingRequests, (row) => row.path), ['/page']);
    assert.match(app._message.text, /1 advanced/);
    assert.equal(app._approveAllProcessing, false);
  });

  it('records only confirmed published resources when a bulk job times out', async () => {
    const rows = [finalRow, { ...finalRow, path: '/unknown' }];
    const calls = [];
    const app = fixture({
      checkPublishRequest: async (_org, _site, path) => rows.find((row) => row.path === path),
      bulkPublishContent: async () => ({ success: true, links: { self: 'https://admin.example/job' } }),
      pollJobStatus: async () => ({
        success: false,
        error: 'Timed out',
        job: { data: { resources: [{ path: '/page', status: 200 }] } },
      }),
      createVersion: async (_org, _site, path) => {
        calls.push(`version ${path}`);
        return { success: true };
      },
      approveRequests: async (_org, _site, paths) => {
        calls.push(...paths.map((path) => `approve ${path}`));
        return { completed: paths };
      },
      getAllPendingRequestsForUser: async () => rows.filter((row) => !calls.includes(`approve ${row.path}`)),
    });
    app._pendingRequests = rows;
    await app.handleApproveAll();
    assert.deepEqual(calls, ['approve /page', 'version /page']);
    assert.deepEqual(Array.from(app._pendingRequests, (row) => row.path), ['/unknown']);
    assert.match(app._message.text, /1 published/);
  });

  it('keeps a request listed when the same user staffs the next step', async () => {
    const row = { ...finalRow, isFinal: false, stepInfo: { current: 1, lastStaffed: 2 } };
    const advanced = { ...row, isFinal: true, stepInfo: { current: 2, lastStaffed: 2 } };
    const app = fixture({
      checkPublishRequest: async () => row,
      approveRequests: async () => ({ success: true, advanced: ['/page'] }),
      getAllPendingRequestsForUser: async () => [advanced],
    });
    app._pendingRequests = [row];
    app._userEmail = 'me@example.com';
    await app.handleInboxApprove(row);
    assert.deepEqual(app._pendingRequests, [advanced]);
    assert.match(app._message.text, /Step approved: \/page/);
  });

  it('never publishes an intermediate approval', async () => {
    const calls = [];
    let advanced = false;
    const row = {
      path: '/page', isFinal: false, canApproveNow: true, stepInfo: { current: 1, lastStaffed: 2 },
    };
    const app = fixture({
      checkPublishRequest: async () => (advanced ? {
        ...row, isFinal: true, stepInfo: { current: 2, lastStaffed: 2 },
      } : row),
      publishContent: async () => { calls.push('publish'); return { success: true }; },
      approveRequests: async () => {
        advanced = true;
        return { success: true, advanced: ['/page'] };
      },
    });
    app._reviewRequest = row;
    await app.handleApprove();
    assert.deepEqual(calls, []);
    assert.equal(app._state, 'advanced');
    assert.match(app.renderContent(), /Waiting on step 2/i);
    assert.doesNotMatch(app.renderContent(), /Published!|View Published|aem.live/);
  });

  it('maps request paths to DA source paths for versioning', () => {
    assert.equal(api.versionSourcePath('/drafts/page'), 'drafts/page.html');
    assert.equal(api.versionSourcePath('/data/sheet.json'), 'data/sheet.json');
    assert.equal(api.versionSourcePath('/v1.2/page'), 'v1.2/page.html');
    assert.equal(api.versionSourcePath('/'), 'index.html');
    assert.equal(api.versionSourcePath('/drafts/'), 'drafts/index.html');
  });

  // hlx6: what the admin ping says. isHlx6 replaces the stub, e.g. with the real one.
  // `siteBackend` is where the inbox writes for the site (the worker's answer,
  // else the admin ping, else legacy): 'hlx6' or 'legacy'.
  function versionApi(daFetch, {
    hlx6 = false, siteBackend = async () => (hlx6 ? 'hlx6' : 'legacy'),
  } = {}) {
    const apiSource = readFileSync(new URL('../../../../tools/apps/publish-requests-inbox-v2/api.js', import.meta.url), 'utf8');
    const versionSource = apiSource.slice(apiSource.indexOf('// DA version'), apiSource.indexOf('// Helix publish'))
      .replace(/^export /gm, '');
    return vm.runInNewContext(`${versionSource}; createVersion`, {
      DA_ADMIN: 'https://admin.da.live',
      daFetch,
      console,
      siteBackend,
      createSourceVersion: shared.createSourceVersion,
      isRateLimited: shared.isRateLimited,
      SITE_BUSY: shared.SITE_BUSY,
    });
  }

  it('checks for the source before posting the label and leaves media alone', async () => {
    const calls = [];
    const createVersion = versionApi(async (url, opts) => {
      calls.push([url, opts.method, opts.body]);
      return { ok: true };
    });
    assert.equal((await createVersion('example', 'website', '/assets/my-file.pdf')).success, true);
    assert.equal((await createVersion('example', 'website', '/data/sheet.json')).success, true);
    assert.deepEqual(calls, [
      ['https://admin.da.live/source/example/website/data/sheet.json', 'HEAD', undefined],
      ['https://admin.da.live/versionsource/example/website/data/sheet.json', 'POST', '{"label":"Approved & Published"}'],
    ]);
  });

  it('creates a Helix 6 version in the source bus with the label as its comment', async () => {
    const calls = [];
    const createVersion = versionApi(async (url, opts) => {
      calls.push([url, opts.method, opts.body]);
      return { ok: true };
    }, { hlx6: true });
    assert.equal((await createVersion('example', 'website', '/assets/my-file.pdf')).success, true);
    assert.equal((await createVersion('example', 'website', '/data/sheet.json')).success, true);
    // No HEAD first: the version POST checks the source itself.
    assert.deepEqual(calls, [
      ['https://api.aem.live/example/sites/website/source/data/sheet.json/.versions?comment=Approved%20%26%20Published', 'POST', undefined],
    ]);
  });

  it('retries a Helix 6 version the API host rate-limited', async () => {
    let count = 0;
    const createVersion = versionApi(async () => {
      count += 1;
      return count === 1 ? new Response(null, { status: 429, headers: { 'retry-after': '0' } }) : { ok: true };
    }, { hlx6: true });
    assert.equal((await createVersion('example', 'website', '/page')).success, true);
    assert.equal(count, 2);
  });

  it('versions in the source bus when the admin ping flags the site, with no sidekick read', async (test) => {
    test.mock.method(global, 'fetch', async () => new Response(null, { headers: { 'x-api-upgrade-available': 'true' } }));
    const calls = [];
    const createVersion = versionApi(async (url, opts) => {
      calls.push([url, opts.method]);
      return { ok: true };
    }, { siteBackend: (org, site) => shared.writeBackend(org, site, undefined) });
    assert.equal((await createVersion('example', 'by-ping', '/data/sheet.json')).success, true);
    assert.deepEqual(calls, [
      ['https://api.aem.live/example/sites/by-ping/source/data/sheet.json/.versions?comment=Approved%20%26%20Published', 'POST'],
    ]);
  });

  // Like publishing: legacy, as before Helix 6, when nothing says where the site is.
  it('versions on DA when neither the worker nor the admin ping can say where the site is', async (test) => {
    test.mock.method(global, 'fetch', async () => { throw new TypeError('network'); });
    const calls = [];
    const createVersion = versionApi(async (url, opts) => {
      calls.push([url, opts.method]);
      return { ok: true };
    }, { siteBackend: (org, site) => shared.writeBackend(org, site, undefined) });
    assert.equal((await createVersion('example', 'ping-down', '/page')).success, true);
    assert.deepEqual(calls, [
      ['https://admin.da.live/source/example/ping-down/page.html', 'HEAD'],
      ['https://admin.da.live/versionsource/example/ping-down/page.html', 'POST'],
    ]);
  });

  it('records final approval before creating a version', async () => {
    const calls = [];
    const app = fixture({
      checkPublishRequest: async () => finalRow,
      createVersion: async (org, site, path) => {
        calls.push(['version', path]);
        return { success: true };
      },
      publishContent: async () => { calls.push(['publish']); return { success: true }; },
      approveRequests: async () => {
        calls.push(['approve']);
        return { success: true, completed: ['/page'] };
      },
    });
    app._reviewRequest = finalRow;
    await app.handleApprove();
    assert.deepEqual(calls, [['publish'], ['approve'], ['version', '/page']]);
    assert.equal(app._message.type, 'success');
  });

  it('does not version a failed final publish', async () => {
    const calls = [];
    const app = fixture({
      checkPublishRequest: async () => finalRow,
      createVersion: async () => { calls.push('version'); return { success: true }; },
      publishContent: async () => { calls.push('publish'); return { success: false, error: '403' }; },
    });
    app._reviewRequest = finalRow;
    await app.handleApprove();
    assert.deepEqual(calls, ['publish']);
    assert.equal(app._message.type, 'error');
  });

  it('still publishes and warns when the version fails', async () => {
    const calls = [];
    const app = fixture({
      checkPublishRequest: async () => finalRow,
      createVersion: async () => ({ success: false, error: 'Version failed: 500' }),
      publishContent: async () => { calls.push('publish'); return { success: true }; },
      approveRequests: async () => ({ success: true, completed: ['/page'] }),
    });
    app._reviewRequest = finalRow;
    await app.handleApprove();
    assert.deepEqual(calls, ['publish']);
    assert.equal(app._state, 'approved');
    assert.equal(app._message.type, 'info');
    assert.match(app._message.text, /DA version not created/);
  });

  it('does not version an intermediate approval', async () => {
    let versioned = false;
    const row = {
      path: '/page', isFinal: false, canApproveNow: true, stepInfo: { current: 1, lastStaffed: 2 },
    };
    const app = fixture({
      checkPublishRequest: async () => row,
      createVersion: async () => { versioned = true; return { success: true }; },
      approveRequests: async () => ({ success: true, advanced: ['/page'] }),
    });
    app._reviewRequest = row;
    await app.handleApprove();
    assert.equal(versioned, false);
  });

  it('versions confirmed final requests after a bulk publish and warns on failures', async () => {
    const calls = [];
    const approved = [];
    const rows = [
      finalRow,
      { ...finalRow, path: '/two' },
      { ...finalRow, path: '/next', isFinal: false },
    ];
    const app = fixture({
      checkPublishRequest: async (_org, _site, path) => rows.find((row) => row.path === path),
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
          job: { data: { resources: [{ path: '/page', status: 200 }, { path: '/two', status: 304 }] } },
        };
      },
      approveRequests: async (_org, _site, paths, _token, _step, final) => {
        calls.push('approve');
        approved.push(...paths);
        return final ? { completed: paths } : { advanced: paths };
      },
      // The worker lists each row until it is approved.
      getAllPendingRequestsForUser: async () => rows.filter((row) => !approved.includes(row.path)),
      getAllPendingRequestsByRequester: async () => [],
    });
    app._pendingRequests = rows;
    await app.handleApproveAll();
    assert.deepEqual(calls.filter((call) => call !== 'approve'), ['bulk', 'poll', 'version /page', 'version /two']);
    assert.match(app._message.text, /2 published/);
    assert.match(app._message.text, /DA version not created for: \/two/);
  });

  it('limits concurrent version requests after bulk approval', async () => {
    let inFlight = 0;
    let peak = 0;
    let approved = false;
    const calls = [];
    const rows = Array.from({ length: 8 }, (_, index) => ({ ...finalRow, path: `/page-${index}` }));
    const app = fixture({
      checkPublishRequest: async (_org, _site, path) => rows.find((row) => row.path === path),
      createVersion: async (_org, _site, path) => {
        calls.push(path);
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await Promise.resolve();
        inFlight -= 1;
        return { success: true };
      },
      bulkPublishContent: async () => ({ success: true, links: { self: 'https://admin.example/job' } }),
      pollJobStatus: async () => ({
        success: true,
        job: { data: { resources: rows.map(({ path }) => ({ path, status: 200 })) } },
      }),
      approveRequests: async (_org, _site, paths) => {
        approved = true;
        return { completed: paths };
      },
      getAllPendingRequestsForUser: async () => (approved ? [] : rows),
    });
    app._pendingRequests = rows;
    await app.handleApproveAll();
    assert.deepEqual(calls, rows.map(({ path }) => path));
    assert.equal(peak, 6);
  });

  // api.aem.live allows 10 requests per second per project, and each worker
  // read costs at least three of them on Helix 6. Approve All re-reads the
  // inbox once and checks every row against it, never once per row.
  describe('Approve All freshness', () => {
    const rows = Array.from({ length: 4 }, (_, index) => ({
      ...finalRow, path: `/page-${index}`, created: `2026-12-0${index + 1}T00:00:00Z`, requester: 'author@example.com',
    }));
    function approveAll(fresh, { budget = Infinity } = {}) {
      const calls = [];
      let reads = 0;
      // A worker read past the budget is refused as rate limited.
      const read = (name, answer) => async () => {
        reads += 1;
        calls.push(name);
        if (reads > budget) throw new Error('The workflow backend is unavailable. Retry later. (503)');
        return answer();
      };
      const app = fixture({
        checkPublishRequest: read('page read', () => assert.fail('no read per row')),
        getAllPendingRequestsForUser: read('list', () => (
          calls.includes('approve') ? [] : structuredClone(fresh))),
        bulkPublishContent: async (_org, _site, paths) => {
          calls.push(`bulk ${paths.join(' ')}`);
          return { success: true, links: { self: 'https://admin.example/job' } };
        },
        pollJobStatus: async () => ({
          success: true,
          job: { data: { resources: rows.map(({ path }) => ({ path, status: 200 })) } },
        }),
        approveRequests: async (_org, _site, paths, _token, step, final) => {
          calls.push('approve');
          return final ? { completed: paths } : { advanced: paths };
        },
      });
      app._pendingRequests = structuredClone(rows);
      return { app, calls, run: () => app.handleApproveAll() };
    }

    it('publishes a batch after one inbox read, within the rate budget', async () => {
      const { app, calls, run } = approveAll(rows, { budget: 1 });
      await run();
      assert.deepEqual(calls.slice(0, 2), ['list', `bulk ${rows.map(({ path }) => path).join(' ')}`]);
      assert.equal(calls.includes('page read'), false);
      assert.match(app._message.text, /4 published/);
    });

    it('refuses the batch when a row moved on since the inbox was read', async () => {
      const moved = rows.map((row, index) => (index === 2
        ? { ...row, isFinal: false, stepInfo: { current: 2, lastStaffed: 3 } } : row));
      const { app, calls, run } = approveAll(moved);
      await run();
      assert.deepEqual(calls, ['list']);
      assert.equal(app._message.type, 'error');
      assert.match(app._message.text, /changed/i);
      assert.equal(app._approveAllProcessing, false);
    });

    // The worker approves the first pending row for a path: the check uses it too.
    it('checks a path against its first pending row, as the worker approves it', async () => {
      const duplicate = { ...rows[0], created: '2026-12-31T00:00:00Z' };
      const { app, calls, run } = approveAll([rows[0], duplicate, ...rows.slice(1)]);
      await run();
      assert.deepEqual(calls.slice(0, 2), ['list', `bulk ${rows.map(({ path }) => path).join(' ')}`]);
      assert.match(app._message.text, /4 published/);
    });

    it('refuses the batch when the first pending row for a path is not the one reviewed', async () => {
      const replaced = { ...rows[0], created: '2026-12-31T00:00:00Z' };
      const { app, calls, run } = approveAll([replaced, rows[0], ...rows.slice(1)]);
      await run();
      assert.deepEqual(calls, ['list']);
      assert.equal(app._message.type, 'error');
    });

    // Recording intermediate steps and their emails takes a while: the final
    // rows are read again, once, right before they go live, and a row that
    // changed meanwhile isn't published.
    describe('with intermediate steps first', () => {
      const next = {
        ...rows[3], path: '/next', isFinal: false, stepInfo: { current: 1, lastStaffed: 2 },
      };
      function mixed(reread) {
        const calls = [];
        let reads = 0;
        const app = fixture({
          checkPublishRequest: async () => assert.fail('no read per row'),
          getAllPendingRequestsForUser: async () => {
            reads += 1;
            calls.push('list');
            if (reads === 2 && !reread) throw new Error('The workflow backend is unavailable. Retry later. (503)');
            return structuredClone(reads === 2 ? reread : [...rows.slice(0, 2), next]);
          },
          bulkPublishContent: async (_org, _site, paths) => {
            calls.push(`bulk ${paths.join(' ')}`);
            return { success: true, links: { self: 'https://admin.example/job' } };
          },
          pollJobStatus: async () => ({
            success: true,
            job: { data: { resources: rows.map(({ path }) => ({ path, status: 200 })) } },
          }),
          approveRequests: async (_org, _site, paths, _token, step, final) => {
            calls.push(`approve ${paths.join(' ')}`);
            return final ? { completed: paths } : { advanced: paths };
          },
        });
        app._pendingRequests = structuredClone([...rows.slice(0, 2), next]);
        return { app, calls, run: () => app.handleApproveAll() };
      }

      it('reads the final rows again right before publishing them', async () => {
        const { app, calls, run } = mixed(rows.slice(0, 2));
        await run();
        assert.deepEqual(calls.slice(0, 4), ['list', 'approve /next', 'list', 'bulk /page-0 /page-1']);
        assert.match(app._message.text, /2 published, 1 advanced/);
      });

      it('does not publish a final row withdrawn while the intermediate steps were recorded', async () => {
        const { app, calls, run } = mixed([rows[1]]);
        await run();
        assert.deepEqual(calls.slice(0, 4), ['list', 'approve /next', 'list', 'bulk /page-1']);
        assert.equal(app._message.type, 'error');
        assert.match(app._message.text, /Not published: \/page-0/);
      });

      it('publishes nothing when the final rows can\'t be read again', async () => {
        const { app, calls, run } = mixed(null);
        await run();
        assert.equal(calls.some((call) => call.startsWith('bulk')), false);
        assert.equal(app._message.type, 'error');
        assert.match(app._message.text, /Nothing was published/);
      });
    });

    // A conflict is checked by the inbox read that ends Approve All, not by a
    // read per path: each costs several api.aem.live calls on Helix 6.
    it('reads nothing per path after a conflict', async () => {
      let pageReads = 0;
      const app = fixture({
        checkPublishRequest: async () => { pageReads += 1; return null; },
        approveRequests: async () => ({
          success: false, status: 409, error: 'Publish requests changed while saving. Please retry.',
        }),
      });
      const result = await app.approveGrouped(rows.map((row) => ({ ...row, isFinal: false })));
      assert.equal(pageReads, 0);
      assert.match(result.error, /Not approved/);
    });

    it('refuses the batch when a row was replaced or is no longer the reviewer\'s to approve', async () => {
      const cases = [
        rows.map((row, index) => (index === 1 ? { ...row, created: '2026-12-31T00:00:00Z' } : row)),
        rows.map((row, index) => (index === 1 ? { ...row, canApproveNow: false } : row)),
        rows.filter((_, index) => index !== 1),
      ];
      await Promise.all(cases.map(async (fresh) => {
        const { app, calls, run } = approveAll(fresh);
        await run();
        assert.deepEqual(calls, ['list']);
        assert.equal(app._message.type, 'error');
      }));
    });
  });

  it('does not approve or version a bulk response without a job link', async () => {
    const calls = [];
    const app = fixture({
      checkPublishRequest: async () => finalRow,
      createVersion: async () => { calls.push('version'); return { success: true }; },
      bulkPublishContent: async () => ({ success: true }),
      approveRequests: async () => { calls.push('approve'); return { completed: ['/page'] }; },
      getAllPendingRequestsForUser: async () => [finalRow],
    });
    app._pendingRequests = [finalRow];
    await app.handleApproveAll();
    assert.deepEqual(calls, []);
    assert.equal(app._message.type, 'error');
    assert.equal(app._pendingRequests.length, 1);
  });
});

describe('inbox v2 setup link and detection', () => {
  const SETUP = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup';
  const workerUrl = (href) => new URL(href).pathname;

  it('links to the plain setup app with only org and site, whatever the page carries', () => {
    const app = fixture({ window: { location: { search: '?org=x&site=y&env=ci&ref=local', pathname: '/inbox' } } });
    app.context = { org: 'someone', repo: 'a-fork' };
    app._org = 'my org';
    app._site = 'a&b';
    assert.equal(app.setupUrl, `${SETUP}?org=my%20org&site=a%26b`);
    app._state = 'not-set-up';
    app._setupReason = 'has no approval rules';
    assert.ok(app.renderContent().includes(`href=${SETUP}?org=my%20org&site=a%26b target="_blank" rel="noopener"`));
  });

  const gap = async (test, responses) => {
    global.window = { location: { hostname: 'da.live', search: '?env=ci' } };
    test.after(() => { delete global.window; });
    const calls = [];
    test.mock.method(global, 'fetch', async (href) => {
      calls.push(workerUrl(href));
      const answer = responses[workerUrl(href)];
      if (answer instanceof Error) throw answer;
      const { body = {}, status = 500 } = answer || {};
      return Response.json(body, { status });
    });
    return { reason: await api.getSetupGap('org', 'site', 'token'), calls };
  };

  it('reports an unregistered site from the worker\'s v2 site-config answer', async (test) => {
    const { reason, calls } = await gap(test, {
      '/api/v2/site-config': { status: 404, body: { error: 'Site is not registered', availableProviders: ['default'], canEdit: true } },
    });
    assert.equal(reason, "isn't registered for publish requests");
    assert.deepEqual(calls, ['/api/v2/site-config']);
  });

  it('reports a registered site without rules', async (test) => {
    const { reason } = await gap(test, {
      '/api/v2/site-config': { status: 200, body: { org: 'org', site: 'site', availableProviders: ['default'] } },
      '/api/v2/config': { status: 200, body: { config: null } },
    });
    assert.equal(reason, 'has no approval rules');
  });

  it('reports nothing for a set-up site', async (test) => {
    const { reason } = await gap(test, {
      '/api/v2/site-config': { status: 200, body: { org: 'org', site: 'site' } },
      '/api/v2/config': { status: 200, body: { config: { 'publish-workflow-config': { data: [] } } } },
    });
    assert.equal(reason, '');
  });

  [
    ['no preview write', { status: 403, body: { error: 'denied', code: 'preview-write-required' } }],
    ['an unknown site', { status: 404, body: { error: 'missing', code: 'site-not-found' } }],
    ['an outage', { status: 503, body: { error: 'later', code: 'permission-check-unavailable' } }],
    ['a network failure', new TypeError('Failed to fetch')],
  ].forEach(([label, siteConfig]) => {
    it(`carries on when the worker can't say (${label})`, async (test) => {
      const { reason } = await gap(test, {
        '/api/v2/site-config': siteConfig,
        '/api/v2/config': { status: 403, body: { error: 'Admin status check failed' } },
      });
      assert.equal(reason, '');
    });
  });
});

describe('inbox v2 and the worker contract of publish-requests-worker#41', () => {
  const local = (test) => {
    global.window = { location: { hostname: 'localhost', search: '' } };
    test.after(() => { delete global.window; });
  };
  const DOMAIN_MSG = 'Some recipients were not emailed because their domains are not allowed for this site: example.org.';

  it('shows a refused resend as a recipient-domain problem, naming the domains', async (test) => {
    local(test);
    test.mock.method(global, 'fetch', async () => Response.json({
      error: 'One or more approver or CC email domains are not allowed for this org',
      code: 'recipient-domain-not-allowed',
      domains: ['example.org'],
    }, { status: 403 }));
    const result = await api.resendPublishRequest('org', 'site', '/page', null, 'token');
    assert.equal(result.success, false);
    assert.equal(result.status, 403);
    assert.equal(result.code, 'recipient-domain-not-allowed');
    assert.match(result.error, /email domains aren't allowed for this site: example\.org\./);
    assert.match(result.error, /config admin can allow them under Registration/);
    assert.doesNotMatch(result.error, /not registered/i);
  });

  it('recognises the resend refusal by its message without a code', async (test) => {
    local(test);
    test.mock.method(global, 'fetch', async () => Response.json({
      error: 'One or more approver or CC email domains are not allowed for this org',
    }, { status: 403 }));
    const result = await api.resendPublishRequest('org', 'site', '/page', null, 'token');
    assert.equal(result.code, 'recipient-domain-not-allowed');
    assert.match(result.error, /^Some approver or CC email domains aren't allowed for this site\./);
  });

  it('reports an unreadable registration as an outage, not as unregistered', async (test) => {
    local(test);
    test.mock.method(global, 'fetch', async () => Response.json({
      error: 'Unable to read the site registration. Please try again.', code: 'registration-unavailable',
    }, { status: 503 }));
    await assert.rejects(
      api.getAllPendingRequestsForUser('org', 'site', null, 'token'),
      (error) => error.status === 503 && /can't check this site's registration right now/i.test(error.message)
        && !/not registered/i.test(error.message),
    );
  });

  it('carries on when the registration can\'t be read during the setup check', async (test) => {
    global.window = { location: { hostname: 'da.live', search: '?env=ci' } };
    test.after(() => { delete global.window; });
    test.mock.method(global, 'fetch', async () => Response.json({
      error: 'Unable to read the site registration.', code: 'registration-unavailable',
    }, { status: 503 }));
    assert.equal(await api.getSetupGap('org', 'site', 'token'), '');
  });

  it('reads notifications.disabled with the display settings', async (test) => {
    global.window = { location: { hostname: 'da.live', search: '?env=ci' } };
    test.after(() => { delete global.window; });
    test.mock.method(global, 'fetch', async () => Response.json({
      config: { 'publish-workflow-settings': { data: [{ key: 'notifications.disabled', value: 'true' }] } },
    }));
    assert.equal((await api.fetchDisplaySettings('org', 'site', 'token')).notificationsDisabled, true);
  });

  it('adds refused recipient domains to the existing email warning', () => {
    assert.equal(api.emailWarning([]), '');
    assert.equal(api.emailWarning([{ error: 'Mail unavailable' }]), 'Some notification emails could not be sent.');
    assert.equal(api.emailWarning([DOMAIN_MSG]), `Some notification emails could not be sent. ${DOMAIN_MSG}`);
    const notice = fixture().mutationNotice({ emailErrors: [DOMAIN_MSG] }, 'Request rejected.');
    assert.equal(notice.type, 'info');
    assert.equal(notice.text, `Request rejected. Some notification emails could not be sent. ${DOMAIN_MSG}`);
  });
});
