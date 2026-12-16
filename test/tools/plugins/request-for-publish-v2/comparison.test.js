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
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as workflow from '../../../../tools/plugins/request-for-publish-v2/workflow.js';

async function panelFixture() {
  const source = await readFile(new URL('../../../../tools/plugins/request-for-publish-v2/panel.js', import.meta.url), 'utf8');
  const start = source.indexOf('class RequestForPublish');
  const end = source.indexOf("customElements.define('request-for-publish'");
  const App = vm.runInNewContext(`${source.slice(start, end)}; RequestForPublish`, {
    ...workflow,
    URLSearchParams,
    window: { location: { search: '' } },
    LitElement: class {},
    html: (strings, ...values) => strings.reduce((text, part, index) => `${text}${part}${values[index] ?? ''}`, ''),
    nothing: '',
    peopleList: () => '',
  });
  return new App();
}

describe('review step controls', () => {
  it('uses worker finality for the approval label even when local steps disagree', async () => {
    const panel = await panelFixture();
    panel.renderLinks = () => '';
    const step = {
      index: 1, state: 'current', approvers: [], cc: [],
    };
    [true, false].forEach((isFinal) => {
      const markup = panel.renderStepBody(step, {
        canApprove: true,
        current: isFinal ? 1 : 2,
        lastStaffed: isFinal ? 2 : 1,
        request: { isFinal },
      });
      assert.equal(markup.includes('Approve & publish'), isFinal);
    });
  });

  it('renders a redacted observer without inventing progress or mutation controls', async () => {
    const panel = await panelFixture();
    panel.context = { org: 'example', site: 'website', path: '/page' };
    Object.assign(panel, {
      _data: {
        own: [],
        approvable: [],
        page: [{ path: '/page', status: 'pending', created: '2026-01-01' }],
        approvers: ['reviewer@example.com'],
        steps: [{ index: 1, approvers: ['reviewer@example.com'] }],
        settings: {},
      },
    });
    const markup = panel.renderContent();
    assert.match(markup, /Awaiting approval/);
    assert.doesNotMatch(markup, /Step 1 of|Approved by|Approve<|Approve & publish|Withdraw|Resend notification/);
  });

  it('does not offer approval outside the expanded review body', async () => {
    const panel = await panelFixture();
    const step = {
      index: 1, state: 'current', title: 'Legal', approvers: [], cc: [],
    };
    const state = { canApprove: true, request: { comment: 'Review this note' } };
    panel.renderLinks = () => 'View preview';
    const collapsed = panel.renderStep(step, state);
    assert.doesNotMatch(collapsed, /Approve|step-action/);
    panel.toggle(1);
    const expanded = panel.renderStep(step, state);
    assert.match(expanded, /aria-current=step/);
    assert.match(expanded, /step-body[\s\S]*Review this note[\s\S]*View preview[\s\S]*Approve/);
  });

  it('offers manual page links when native comparison is unavailable', async () => {
    const panel = await panelFixture();
    panel.context = { org: 'example', site: 'website', path: '/page' };
    const markup = panel.renderLinks();
    assert.match(markup, /Comparison is not available in this editor/);
    assert.match(markup, /Open live page/);
    assert.doesNotMatch(markup, /Review changes<|Compare the current/);
  });

  it('offers preview and live links instead of a comparison for a /media file', async () => {
    const panel = await panelFixture();
    panel.workspace = { canCompare: true };
    panel.context = {
      org: 'example', site: 'website', path: '/docs/brochure.pdf', view: 'media',
    };
    const markup = panel.renderLinks();
    assert.doesNotMatch(markup, /Review changes<|Compare the current|not available in this editor/);
    assert.match(markup, /aem\.page\/docs\/brochure\.pdf[\s\S]*aem\.live\/docs\/brochure\.pdf/);
  });

  const pendingRow = {
    path: '/page', status: 'pending', requester: 'author@example.com', isFinal: true, canApproveNow: true, stepInfo: { current: 1 },
  };
  const loaded = (rows) => ({
    own: [],
    approvable: [],
    page: [],
    approvers: ['reviewer@example.com'],
    steps: [{ index: 1, approvers: ['reviewer@example.com'] }],
    settings: {},
    ...rows,
  });

  // On Helix 6, Review changes is a plain new-tab link to the Page Status diff of the page,
  // labelled as the optional last-preview comparison it is, with its sign-in and access caveat.
  const CAVEAT = 'It signs in with the AEM Sidekick extension and may refuse access when your role on this site comes only from a group.';
  const REQUEST_HINT = `Optional. Opens AEM Page Status in a new tab, which compares the last preview with the live page, so unsaved or unpreviewed edits aren't included. ${CAVEAT}`;
  const PENDING_HINT = `Optional. Opens AEM Page Status in a new tab, which compares the last preview with the live page. ${CAVEAT}`;
  const pageStatusLink = /<a class="review-link" href=https:\/\/tools\.aem\.live\/tools\/page-status\/diff\.html\?org=example&site=website&path=%2Fpage target="_blank" rel="noopener noreferrer" aria-describedby="review-hint">Compare last preview with live <span aria-hidden="true">↗<\/span><\/a>/;
  const pageLinksShown = /href=https:\/\/main--website--example\.aem\.page\/page[\s\S]*href=https:\/\/main--website--example\.aem\.live\/page[^>]*>Open live page</;

  it('links Review changes to Page Status on Helix 6 before submission, and says it shows the last preview', async () => {
    const opened = [];
    let saves = 0;
    const workspace = workflow.createWorkspaceActions({
      actions: {
        openComparison: (selection) => { opened.push(selection); },
        saveDocument: async () => { saves += 1; return { ok: true }; },
      },
      hlx6: true,
    });
    const panel = await panelFixture();
    Object.assign(panel, { context: { org: 'example', site: 'website', path: '/page' }, workspace, _data: loaded() });
    const markup = panel.renderContent();
    assert.match(markup, pageStatusLink);
    assert.ok(markup.includes(`<p class="hint" id="review-hint">${REQUEST_HINT}</p>`), 'wrong Review changes hint');
    assert.match(markup, pageLinksShown);
    assert.doesNotMatch(markup, />Review changes<\/button>|Coming soon|Compare preview with live|Compare the current|not available in this editor/);
    await panel.reviewChanges();
    assert.equal(Reflect.get(panel, '_notice'), undefined);
    assert.deepEqual(opened, []);
    assert.equal(saves, 0);
  });

  it('links Review changes to Page Status on Helix 6 for pending authors and approvers, with a brief hint', async () => {
    const opened = [];
    const workspace = workflow.createWorkspaceActions({
      actions: { openComparison: (selection) => { opened.push(selection); } },
      hlx6: true,
    });
    const views = [loaded({ own: [pendingRow] }), loaded({ approvable: [pendingRow] })];
    await Promise.all(views.map(async (data) => {
      const panel = await panelFixture();
      Object.assign(panel, { context: { org: 'example', site: 'website', path: '/page' }, workspace, _data: data });
      const markup = panel.renderContent();
      assert.match(markup, pageStatusLink);
      assert.ok(markup.includes(`<p class="hint" id="review-hint">${PENDING_HINT}</p>`), 'wrong Review changes hint');
      assert.match(markup, pageLinksShown);
      assert.doesNotMatch(markup, />Review changes<\/button>|Coming soon|Compare preview with live|Compare the current|not available in this editor|unpreviewed/);
      await panel.reviewChanges();
      assert.equal(Reflect.get(panel, '_notice'), undefined);
    }));
    assert.deepEqual(opened, []);
  });

  it('never links to Page Status on legacy sites, for observers or in an editor that cannot compare', async () => {
    const openComparison = () => {};
    const views = [loaded(), loaded({ own: [pendingRow] }), loaded({ approvable: [pendingRow] })];
    const cases = [
      ...views.flatMap((data) => [
        // Legacy sites keep the native comparison.
        { workspace: workflow.createWorkspaceActions({ actions: { openComparison } }), data },
        {
          workspace: workflow.createWorkspaceActions({ actions: { openComparison }, hlx6: false }),
          data,
        },
        // Without openComparison there is no native comparison to stand in for, Helix 6 or not.
        { workspace: workflow.createWorkspaceActions({ hlx6: true }), data },
        { workspace: workflow.createWorkspaceActions(), data },
      ]),
      // An observer gets no review links, on Helix 6 either.
      {
        workspace: workflow.createWorkspaceActions({ actions: { openComparison }, hlx6: true }),
        data: loaded({ page: [pendingRow] }),
      },
    ];
    await Promise.all(cases.map(async ({ workspace, data }) => {
      const panel = await panelFixture();
      Object.assign(panel, { context: { org: 'example', site: 'website', path: '/page' }, workspace, _data: data });
      assert.doesNotMatch(panel.renderContent(), /tools\.aem\.live|Page Status/);
    }));
  });

  it('keeps the native Review changes, without a badge or Page Status, on legacy sites', async () => {
    const workspace = workflow.createWorkspaceActions({
      actions: { openComparison: () => {} }, hlx6: false,
    });
    const views = [
      [loaded(), 'document'], [loaded({ own: [pendingRow] }), 'document'], [loaded({ approvable: [pendingRow] }), 'preview'],
    ];
    await Promise.all(views.map(async ([data, candidate]) => {
      const panel = await panelFixture();
      Object.assign(panel, { context: { org: 'example', site: 'website', path: '/page' }, workspace, _data: data });
      const markup = panel.renderContent();
      assert.match(markup, /<button class="review-link" \?disabled=false[\s\S]*>Review changes<\/button>/);
      assert.match(markup, new RegExp(`Compare the current ${candidate} with the live page\\.`));
      assert.doesNotMatch(markup, /Coming soon|Helix 6|Open live page|tools\.aem\.live|Page Status/);
    }));
  });

  it('keeps the file links for a /media file on Helix 6', async () => {
    const panel = await panelFixture();
    panel.workspace = workflow.createWorkspaceActions({
      actions: { openComparison: () => {} }, hlx6: true,
    });
    panel.context = {
      org: 'example', site: 'website', path: '/docs/brochure.pdf', view: 'media',
    };
    const markup = panel.renderLinks();
    assert.doesNotMatch(markup, /Review changes|Coming soon|Helix 6|tools\.aem\.live|Page Status/);
    assert.match(markup, /Open the preview and live file to compare\./);
  });

  it('keeps the editor hint on Helix 6 when the editor cannot compare', async () => {
    const panel = await panelFixture();
    panel.context = { org: 'example', site: 'website', path: '/page' };
    panel.workspace = workflow.createWorkspaceActions({ hlx6: true });
    const markup = panel.renderLinks();
    assert.match(markup, /Comparison is not available in this editor/);
    assert.doesNotMatch(markup, /Review changes|Coming soon|Helix 6/);
  });
});

describe('mutation notification results', () => {
  const operations = [
    { action: 'submit' }, { action: 'reject' }, { action: 'withdraw' },
    { action: 'resend' }, { action: 'complete' },
    { action: 'approve', isFinal: true }, { action: 'approve', isFinal: false },
  ];
  operations.forEach(({ action, isFinal = true }) => {
    [true, false].forEach((emailFailed) => {
      it(`${action} (final=${isFinal}) preserves success with emailFailed=${emailFailed}`, async () => {
        const panel = await panelFixture();
        const request = {
          path: '/page',
          status: 'pending',
          comment: 'Ready',
          isFinal,
          canApproveNow: true,
          stepInfo: { current: 1 },
        };
        let mutations = 0;
        let refreshed = 0;
        let closed = 0;
        Object.assign(panel, {
          context: { org: 'example', site: 'website', path: '/page' },
          _epoch: 1,
          _comment: 'Ready',
          _reason: 'Not ready',
          _receipt: action === 'complete' ? request : undefined,
          _data: {
            own: ['withdraw', 'resend'].includes(action) ? [request] : [],
            approvable: ['approve', 'reject', 'complete'].includes(action) ? [request] : [],
            page: [],
            approvers: ['reviewer@example.com'],
            steps: [{ index: 1, approvers: ['reviewer@example.com'] }],
            settings: {},
          },
          client: {
            [action]: async () => {
              mutations += 1;
              return { success: true, emailErrors: emailFailed ? [{ error: 'Delivery failed' }] : [] };
            },
          },
          workspace: { close: async () => { closed += 1; } },
          refresh: async () => { refreshed += 1; },
        });
        await panel.act(action);
        const notice = Reflect.get(panel, '_notice');
        assert.equal(mutations, 1);
        assert.equal(refreshed, 1);
        assert.equal(closed, ['submit', 'approve', 'reject', 'withdraw'].includes(action) ? 1 : 0);
        assert.equal(notice.type, emailFailed ? 'info' : 'success');
        if (emailFailed) assert.match(notice.text, /notification.*fail/i);
        else assert.doesNotMatch(notice.text, /notification.*fail/i);
        assert.equal(Reflect.get(panel, '_receipt'), undefined);
      });
    });
  });

  it('does not mutate a redacted observer request', async () => {
    const panel = await panelFixture();
    let mutations = 0;
    Object.assign(panel, {
      context: { org: 'example', site: 'website', path: '/page' },
      _data: {
        own: [],
        approvable: [],
        page: [{ path: '/page', status: 'pending' }],
        approvers: [],
        steps: [],
        settings: {},
      },
      client: {
        approve: async () => { mutations += 1; },
        withdraw: async () => { mutations += 1; },
      },
    });
    await panel.act('approve');
    await panel.act('withdraw');
    assert.equal(mutations, 0);
  });
});

describe('native workspace comparison adapter', () => {
  it('dispatches synchronous undefined review actions without capability declarations', async () => {
    const calls = [];
    const workspace = workflow.createWorkspaceActions({
      actions: {
        openComparison: (options) => { calls.push(options); },
        saveDocument: () => { throw new Error('Read-only review must not save'); },
      },
    });
    assert.equal(workspace.canCompare, true);
    assert.equal(await workspace.review('request'), undefined);
    assert.equal(await workspace.review('approver'), undefined);
    assert.equal(await workspace.review('requester'), undefined);
    assert.deepEqual(calls, [
      { candidate: 'document', baseline: 'live' },
      { candidate: 'preview', baseline: 'live' },
      { candidate: 'document', baseline: 'live' },
    ]);
  });

  it('does not wait for or validate a comparison reply', async () => {
    const workspace = workflow.createWorkspaceActions({
      actions: { openComparison: () => new Promise(() => {}) },
    });
    assert.equal(await workspace.review('request'), undefined);
  });

  it('detects only missing SDK methods, without claiming host support', async () => {
    const workspace = workflow.createWorkspaceActions();
    assert.equal(workspace.canCompare, false);
    await assert.rejects(workspace.review('request'), /editor could not complete/i);
    assert.equal(await workspace.close(), undefined);
    const present = workflow.createWorkspaceActions({ actions: { openComparison: () => {} } });
    assert.equal(present.canCompare, true);
  });

  it('holds the comparison back on Helix 6 and says why, without dispatching it', async () => {
    const opened = [];
    const workspace = workflow.createWorkspaceActions({
      actions: { openComparison: (selection) => { opened.push(selection); } },
      hlx6: true,
    });
    assert.equal(workspace.canCompare, false);
    assert.equal(workspace.compareComingSoon, "Comparing changes isn't available on Helix 6 sites yet.");
    await assert.rejects(workspace.review('request'), /Helix 6/);
    await assert.rejects(workspace.review('approver'), /Helix 6/);
    assert.deepEqual(opened, []);
  });

  it('has nothing coming soon on legacy sites or in an editor that cannot compare', () => {
    const openComparison = () => {};
    [
      workflow.createWorkspaceActions({ actions: { openComparison } }),
      workflow.createWorkspaceActions({ actions: { openComparison }, hlx6: false }),
    ].forEach((workspace) => {
      assert.equal(workspace.canCompare, true);
      assert.equal(workspace.compareComingSoon, '');
    });
    const editorOnly = workflow.createWorkspaceActions({ hlx6: true });
    assert.equal(editorOnly.canCompare, false);
    assert.equal(editorOnly.compareComingSoon, '');
  });

  it('keeps the Helix 6 condition in comparisonComingSoon until helix-api-service#525 ships', () => {
    assert.equal(workflow.comparisonComingSoon(true), "Comparing changes isn't available on Helix 6 sites yet.");
    assert.equal(workflow.comparisonComingSoon(false), '');
  });

  it('builds the Page Status diff of the delivered page, without a content ref', () => {
    const url = new URL(workflow.pageStatusDiffUrl({ org: 'example', site: 'site', path: '/drafts/page.html' }));
    assert.equal(`${url.origin}${url.pathname}`, 'https://tools.aem.live/tools/page-status/diff.html');
    assert.deepEqual(Object.fromEntries(url.searchParams), { org: 'example', site: 'site', path: '/drafts/page' });
    const index = new URL(workflow.pageStatusDiffUrl({ org: 'example', site: 'site', path: '/drafts/index' }));
    assert.equal(index.searchParams.get('path'), '/drafts/');
    // Helix 6 has no content ref: Page Status compares main, whatever the editor's ref.
    const ref = new URL(workflow.pageStatusDiffUrl({
      org: 'example', site: 'site', path: '/page', ref: 'release-42',
    }));
    assert.deepEqual([...ref.searchParams.keys()], ['org', 'site', 'path']);
  });

  it('dispatches synchronous undefined close actions with safe catch callers', async () => {
    let closed = 0;
    const workspace = workflow.createWorkspaceActions({
      actions: { closeComparison: () => { closed += 1; } },
    });
    const result = workspace.close();
    assert.equal(typeof result.catch, 'function');
    assert.equal(await result, undefined);
    assert.equal(closed, 1);
  });

  it('reports synchronous dispatch errors through the async adapter', async () => {
    const workspace = workflow.createWorkspaceActions({
      actions: {
        openComparison: () => { throw new Error('Open dispatch failed'); },
        closeComparison: () => { throw new Error('Close dispatch failed'); },
      },
    });
    await assert.rejects(workspace.review('request'), /Open dispatch failed/);
    await assert.rejects(workspace.close(), /Close dispatch failed/);
  });

  it('requires a confirmed save independently of comparison method presence', async () => {
    let saved = 0;
    const workspace = workflow.createWorkspaceActions({
      actions: { saveDocument: async () => { saved += 1; return { ok: true }; } },
    });
    assert.deepEqual(await workspace.save(), { ok: true });
    assert.equal(saved, 1);
    await assert.rejects(workflow.createWorkspaceActions().save(), /editor could not complete/i);
    const compareOnly = workflow.createWorkspaceActions({ actions: { openComparison: () => {} } });
    await assert.rejects(compareOnly.save(), /editor could not complete/i);
  });

  it('rejects failed, missing and invalid save replies', async () => {
    const failed = workflow.createWorkspaceActions({
      actions: { saveDocument: async () => ({ ok: false, error: 'save-failed' }) },
    });
    await assert.rejects(failed.save(), /save-failed/);
    await Promise.all([undefined, null, {}, { ok: 'true' }, { ok: 1 }].map(async (reply) => {
      const workspace = workflow.createWorkspaceActions({
        actions: { saveDocument: async () => reply },
      });
      await assert.rejects(workspace.save(), /unavailable/);
    }));
  });

  it('does not retain capability declarations or an external comparator beyond the Helix 6 Page Status link', async () => {
    const paths = ['request-for-publish-v2.js', 'workflow.js', 'panel.js'];
    const [entry, workflowSource, panel] = await Promise.all(paths.map((path) => readFile(new URL(`../../../../tools/plugins/request-for-publish-v2/${path}`, import.meta.url), 'utf8')));
    [entry, workflowSource, panel].forEach((source) => {
      assert.doesNotMatch(source, /capabilities|links\.diff/);
    });
    [entry, panel].forEach((source) => assert.doesNotMatch(source, /tools\.aem\.live/));
    // Until helix-api-service#525 ships, the Page Status diff (pageStatusDiffUrl) is the only one.
    assert.deepEqual(workflowSource.match(/tools\.aem\.live[^\s'"`]*/g), ['tools.aem.live/tools/page-status/diff.html']);
    assert.equal(Object.hasOwn(workflow.pageLinks({ org: 'example', site: 'site', path: '/page' }), 'diff'), false);
  });
});

describe('save before preview sequencing', () => {
  const context = { org: 'example', site: 'site', path: '/page' };
  it('waits for editor confirmation before preview and request even without review', async () => {
    const calls = [];
    let confirmSave;
    const workspace = workflow.createWorkspaceActions({
      actions: {
        saveDocument: () => {
          calls.push('save');
          return new Promise((resolve) => { confirmSave = resolve; });
        },
        openComparison: () => { throw new Error('Submission must not open review'); },
      },
    });
    const phases = [];
    const client = workflow.createClient({
      base: 'https://workflow.example',
      beforePreview: () => workspace.save(),
      resolveBackend: async () => 'legacy',
      preview: async () => { calls.push('preview'); return new Response(''); },
      request: async () => { calls.push('submit'); return new Response('{}'); },
    });
    const submitting = client.submit(context, 'note', (phase) => phases.push(phase));
    await Promise.resolve();
    assert.deepEqual(calls, ['save']);
    confirmSave({ ok: true });
    await submitting;
    assert.deepEqual(calls, ['save', 'preview', 'submit']);
    assert.deepEqual(phases, ['Saving current edits…', 'Updating preview…', 'Sending request…']);
  });

  it('blocks preview and submission when the SDK save method is missing', async () => {
    let calls = 0;
    const client = workflow.createClient({
      base: 'https://workflow.example',
      beforePreview: () => workflow.createWorkspaceActions().save(),
      preview: async () => { calls += 1; return new Response(''); },
      request: async () => { calls += 1; return new Response('{}'); },
    });
    await assert.rejects(client.submit(context, 'note'), /editor could not complete/i);
    assert.equal(calls, 0);
  });

  it('blocks preview and submission for failed or invalid save confirmations', async () => {
    await Promise.all([undefined, null, {}, { ok: false, error: 'save-failed' }].map(async (reply) => {
      let calls = 0;
      const workspace = workflow.createWorkspaceActions({
        actions: { saveDocument: async () => reply },
      });
      const client = workflow.createClient({
        base: 'https://workflow.example',
        beforePreview: () => workspace.save(),
        preview: async () => { calls += 1; return new Response(''); },
        request: async () => { calls += 1; return new Response('{}'); },
      });
      await assert.rejects(client.submit(context, 'note'));
      assert.equal(calls, 0);
    }));
  });

  it('blocks preview and submission after a rejected save', async () => {
    let calls = 0;
    const client = workflow.createClient({
      base: 'https://workflow.example',
      beforePreview: async () => { throw new Error('Save not confirmed'); },
      preview: async () => { calls += 1; return new Response(''); },
      request: async () => { calls += 1; return new Response('{}'); },
    });
    await assert.rejects(client.submit(context, 'note'), /Save not confirmed/);
    assert.equal(calls, 0);
  });

  it('fails closed when the client is missing a save gate or its confirmation', async () => {
    await Promise.all([undefined, async () => undefined].map(async (beforePreview) => {
      let calls = 0;
      const client = workflow.createClient({
        base: 'https://workflow.example',
        beforePreview,
        preview: async () => { calls += 1; return new Response(''); },
        request: async () => { calls += 1; return new Response('{}'); },
      });
      await assert.rejects(client.submit(context, 'note'), /sav/i);
      assert.equal(calls, 0);
    }));
  });

  it('approves without saving or previewing for both intermediate and final steps', async () => {
    const pending = { path: context.path, status: 'pending', requester: 'author@example.com' };
    await Promise.all([false, true].map(async (final) => {
      const calls = [];
      const client = workflow.createClient({
        base: 'https://workflow.example',
        beforePreview: async () => { throw new Error('Approval must not save'); },
        resolveBackend: async () => 'legacy',
        preview: async () => { throw new Error('Approval must not preview'); },
        publish: async () => { calls.push('publish'); return new Response(''); },
        request: async (href) => {
          const route = new URL(href).pathname;
          calls.push(route);
          return new Response(JSON.stringify(route.endsWith('/approve')
            ? {
              approved: [context.path],
              completed: final ? [context.path] : [],
              advanced: final ? [] : [context.path],
            }
            : {
              requests: [{
                ...pending, isFinal: final, canApproveNow: true, stepInfo: { current: 1 },
              }],
            }));
        },
      });
      await client.approve(context, pending, { step: 1, final });
      assert.deepEqual(calls, final
        ? ['/api/v2/requests', 'publish', '/api/v2/requests/approve']
        : ['/api/v2/requests', '/api/v2/requests/approve']);
    }));
  });
});
