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
import { webcrypto } from 'node:crypto';
import {
  normalizeContext, deriveView, pageLinks, workerOrigin, createClient, buildStepModel, setupUrl,
  emailWarning, deliveryContext,
} from '../../../../tools/plugins/request-for-publish-v2/workflow.js';
import * as workflowModule from '../../../../tools/plugins/request-for-publish-v2/workflow.js';
import { DA_FOLDER_REFUSAL } from '../../../../tools/shared/da-folder.js';

const context = { org: 'example', site: 'website', path: '/drafts/page' };
describe('content refs', () => {
  it('defaults to main and accepts hostname/path-safe refs', () => {
    assert.equal(normalizeContext(context).ref, 'main');
    assert.equal(normalizeContext({ ...context, ref: 'Release-42' }).ref, 'Release-42');
  });

  it('rejects invalid context refs', () => {
    ['', null, 42, '../main', 'draft/ref', 'draft.ref', 'draft_ref', 'draft?ref',
      'draft#ref', 'draft\\ref', 'draft ref', 'draft\n'].forEach((ref) => {
      assert.equal(normalizeContext({ ...context, ref }), null, `Invalid ref: ${ref}`);
    });
  });

  it('uses the content ref for page links and the module ref for inbox links', () => {
    const links = pageLinks(
      normalizeContext({ ...context, path: '/drafts/page.html', ref: 'release-42' }),
      'ci',
      'https://rpfix--aem-apps--adobe-rnd.aem.page/tools/plugins/request-for-publish-v2/workflow.js',
    );
    assert.equal(links.preview, 'https://release-42--website--example.aem.page/drafts/page');
    assert.equal(links.live, 'https://release-42--website--example.aem.live/drafts/page');
    assert.equal(new URL(links.inbox).searchParams.get('ref'), 'rpfix');
    assert.equal(new URL(links.myRequests).searchParams.get('ref'), 'rpfix');
  });
});

// api.aem.live previews and publishes a Helix 6 page without a ref, on main: its links point
// there too. Legacy sites keep the content ref, and inbox links the plugin's code ref.
describe('delivery links on Helix 6', () => {
  const code = 'https://rpfix--aem-apps--adobe-rnd.aem.page/tools/plugins/request-for-publish-v2/workflow.js';
  const page = normalizeContext({ ...context, path: '/drafts/page.html', ref: 'release-42' });

  it('links a Helix 6 page on main', () => {
    const links = pageLinks(deliveryContext(page, 'hlx6'), 'ci', code);
    assert.equal(links.preview, 'https://main--website--example.aem.page/drafts/page');
    assert.equal(links.live, 'https://main--website--example.aem.live/drafts/page');
    assert.equal(new URL(links.inbox).searchParams.get('ref'), 'rpfix');
  });

  it('keeps the content ref elsewhere', () => {
    ['legacy', 'unknown', null, undefined].forEach((backend) => {
      assert.equal(deliveryContext(page, backend), page);
      assert.equal(pageLinks(deliveryContext(page, backend), 'ci', code).preview, 'https://release-42--website--example.aem.page/drafts/page');
    });
  });
});

describe('setup link', () => {
  const SETUP = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup';

  it('is the plain setup app URL with only org and site, even from a CI branch build', () => {
    const links = pageLinks(
      normalizeContext({ ...context, ref: 'release-42' }),
      'ci',
      'https://rpfix--aem-apps--adobe-rnd.aem.page/tools/plugins/request-for-publish-v2/workflow.js',
    );
    assert.equal(links.setup, `${SETUP}?org=example&site=website`);
    assert.equal(setupUrl(context), `${SETUP}?org=example&site=website`);
  });

  it('encodes org and site and ignores the code host', () => {
    assert.equal(
      setupUrl({ org: 'my org', site: 'a&b=c' }),
      `${SETUP}?org=my%20org&site=a%26b%3Dc`,
    );
    const links = pageLinks(context, 'ci', 'http://localhost:3000/tools/plugins/request-for-publish-v2/workflow.js');
    assert.equal(links.setup, `${SETUP}?org=example&site=website`);
  });
});

const pending = {
  path: context.path,
  isFinal: true,
  canApproveNow: true,
  stepInfo: { current: 1, lastStaffed: 1 },
  status: 'pending',
  requester: 'author@example.com',
  created: '2026-01-01T10:00:00Z',
  comment: 'Updated introduction',
};
const oneStep = [{
  index: 1, title: 'Review', description: 'Sign off before publishing.', approvers: ['reviewer@example.com'], cc: [],
}];
const twoSteps = [
  {
    index: 1, title: 'Legal review', description: 'Claims.', approvers: ['legal@example.com'], cc: [],
  },
  {
    index: 2, title: 'Brand review', description: 'Tone.', approvers: ['brand@example.com'], cc: ['watcher@example.com'],
  },
];
const data = (overrides = {}) => ({
  own: [],
  approvable: [],
  page: [],
  approvers: ['reviewer@example.com'],
  cc: [],
  steps: oneStep,
  settings: { commentsRequired: false, commentsMinLength: 1 },
  ...overrides,
});
const last = { step: 1, final: true };
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });

describe('worker-authoritative view', () => {
  it('requires explicit eligibility, finality, and a valid worker current step to approve', () => {
    const authorized = { ...pending, stepInfo: { current: 1 } };
    assert.equal(deriveView(context, data({ approvable: [authorized] })).canApprove, true);
    [
      { canApproveNow: undefined }, { canApproveNow: false }, { canApproveNow: 'true' },
      { isFinal: undefined }, { isFinal: 'false' }, { stepInfo: undefined },
      { stepInfo: { current: 0 } }, { stepInfo: { current: '1' } },
    ].forEach((patch) => {
      const state = deriveView(context, data({ approvable: [{ ...authorized, ...patch }] }));
      assert.equal(state.canApprove, false);
    });
  });

  it('does not reconstruct an observer approval log from local definitions', () => {
    const state = deriveView(context, data({ page: [{ path: context.path, status: 'pending' }] }));
    assert.equal(state.view, 'observer');
    assert.equal(state.canApprove, false);
    assert.equal(state.canWithdraw, false);
    assert.equal(state.current, null);
    assert.deepEqual(state.steps, []);
  });
});

// The worker's `backend` (worker#42) on its answers: one value, or a function
// of the request URL; undefined leaves it out, like an older worker. `ping` is
// what the page's own admin ping would answer ('hlx6', 'legacy', or null).
// `panel` is how the worker answers GET /api/v2/panel: 'together' (worker#42)
// with the five separate answers put together, in one call; 'missing' with a
// 404, like a worker without the route. `fail` applies to the separate answers
// it puts together too.
function fixture({
  own = [], approvable = [], page = [], fail, publishFail = false, backend, ping = 'legacy',
  resolveBackend = async (_, named) => (['hlx6', 'legacy'].includes(named) ? named : ping),
  panel = 'together', content, settings = [],
} = {}) {
  const calls = [];
  const named = (url) => (typeof backend === 'function' ? backend(url) : backend);
  const worker = (url, body) => response(named(url) === undefined
    ? body : { ...body, backend: named(url) });
  // eslint-disable-next-line no-use-before-define
  const answerPanel = (url) => (panel === 'missing' ? response({ error: 'Not found' }, 404) : together(url));
  const answer = (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (fail) {
      const failed = fail(url, opts);
      if (failed) return failed;
    }
    if (url.pathname === '/api/v2/panel' && !opts.method) return answerPanel(url);
    if (url.pathname === '/api/v2/config') return worker(url, { config: { 'publish-workflow-settings': { data: settings } } });
    if (url.pathname === '/api/v2/approvers') return worker(url, { approvers: ['reviewer@example.com'], cc: [], steps: oneStep });
    if (url.pathname === '/api/v2/requests' && !opts.method) {
      const role = url.searchParams.get('role');
      if (role === 'page') return worker(url, { requests: page });
      return worker(url, {
        requests: ({ requester: own, approver: approvable }[role] || [])
          .map((row) => ({ stepInfo: { current: 1, lastStaffed: 1 }, ...row })),
      });
    }
    if (url.pathname.endsWith('/approve')) {
      return worker(url, {
        approved: [context.path],
        notFound: [],
        unauthorized: [],
        completed: body.final ? [context.path] : [],
        advanced: body.final ? [] : [context.path],
      });
    }
    return worker(url, { success: true, notifiedApprovers: ['reviewer@example.com'] });
  };
  // GET /api/v2/panel: the separate answers put together, else the first that failed.
  async function together(url) {
    const separate = [
      ['/api/v2/config'], ['/api/v2/approvers'],
      ['/api/v2/requests', 'requester'], ['/api/v2/requests', 'approver'], ['/api/v2/requests', 'page'],
    ].map(([pathname, role]) => {
      const part = new URL(pathname, url);
      ['org', 'site', 'path'].forEach((key) => part.searchParams.set(key, url.searchParams.get(key)));
      if (role) part.searchParams.set('role', role);
      return answer(part);
    });
    const failed = separate.find((resp) => !resp.ok);
    if (failed) return failed;
    const [config, people, requester, approver, pageList] = await Promise.all(
      separate.map((resp) => resp.json()),
    );
    return worker(url, {
      config: config.config,
      approvers: people.approvers,
      cc: people.cc,
      workflow: people.workflow,
      steps: people.steps,
      requests: {
        requester: requester.requests, approver: approver.requests, page: pageList.requests,
      },
    });
  }
  const client = createClient({
    base: 'https://workflow.example',
    beforePreview: async () => ({ ok: true }),
    // Like the entry's (writeBackend): the worker's answer, else the page ping.
    ...(resolveBackend && { resolveBackend }),
    request: async (href, opts = {}) => {
      const url = new URL(href);
      calls.push({
        path: url.pathname,
        role: url.searchParams.get('role'),
        queryPath: url.searchParams.get('path'),
        body: opts.body ? JSON.parse(opts.body) : null,
      });
      return answer(url, opts);
    },
    preview: async (target, options) => {
      calls.push({ path: 'preview', backend: target.backend });
      if (content) return content(target, options);
      return response({}, publishFail ? 500 : 200);
    },
    publish: async (target, options) => {
      calls.push({ path: 'publish', backend: target.backend });
      if (content) return content(target, options);
      return response({}, publishFail ? 500 : 200);
    },
  });
  return { client, calls };
}

describe('email notifications off', () => {
  it('reads notifications.disabled from the site settings', async () => {
    const settings = [{ key: 'notifications.disabled', value: 'TRUE' }];
    const off = await fixture({ settings }).client.load(context);
    assert.equal(off.settings.notificationsDisabled, true);
    assert.equal((await fixture().client.load(context)).settings.notificationsDisabled, false);
  });
});

describe('context-derived views', () => {
  it('uses the same page identity for side-panel and Prepare HTML contexts', () => {
    const sidePanel = normalizeContext(context);
    const prepare = normalizeContext({ ...context, path: `${context.path}.html` });
    assert.deepEqual(prepare, sidePanel);
    const view = deriveView(prepare, data({ own: [pending], approvable: [pending] }));
    assert.equal(view.view, 'approver');
    assert.equal(view.canWithdraw, true);
    assert.equal(view.canApprove, true);
  });

  it('accepts both EW site and legacy repo context, without changing the request path', () => {
    assert.deepEqual(normalizeContext({ ...context, ref: 'feature' }), { ...context, ref: 'feature' });
    const legacy = { org: context.org, repo: context.site, path: context.path };
    assert.equal(normalizeContext(legacy).site, context.site);
    assert.equal(normalizeContext({ ...context, path: '/drafts/index' }).path, '/drafts/index');
  });
  it('rejects incomplete, non-page and unsafe context', () => {
    [{}, { ...context, path: '' }, { ...context, path: '/a/../b' }, { ...context, path: '/data.json' }, { ...context, org: 'a/b' }].forEach((ctx) => {
      assert.equal(normalizeContext(ctx), null);
    });
  });
  it('accepts a file opened in /media and keeps its extension', () => {
    const file = normalizeContext({ ...context, path: '/docs/brochure.pdf', view: 'media' });
    assert.deepEqual(file, {
      org: 'example', site: 'website', path: '/docs/brochure.pdf', ref: 'main', file: true,
    });
    assert.equal(pageLinks(file).preview, 'https://main--website--example.aem.page/docs/brochure.pdf');
    assert.equal(pageLinks(file).live, 'https://main--website--example.aem.live/docs/brochure.pdf');
  });
  it('rejects non-HTML paths outside /media', () => {
    ['edit', 'sheet', undefined].forEach((view) => {
      assert.equal(normalizeContext({ ...context, path: '/docs/brochure.pdf', view }), null);
      assert.equal(normalizeContext({ ...context, path: '/data.json', view }), null);
    });
  });
  it('derives initiation only after loaded data and a matching rule', () => {
    assert.equal(deriveView(context, undefined).view, 'loading');
    assert.equal(deriveView(context, data()).view, 'request');
    assert.equal(deriveView(context, data({ approvers: [] })).view, 'blocked');
  });
  it('derives requester state from the worker own queue', () => {
    const view = deriveView(context, data({ own: [pending] }));
    assert.equal(view.view, 'requester');
    assert.equal(view.canWithdraw, true);
    assert.equal(view.canApprove, false);
    assert.deepEqual(view.request, pending);
  });
  it('derives approver state from the worker approvable queue, not a client email guess', () => {
    const view = deriveView(context, data({ approvable: [pending] }));
    assert.equal(view.view, 'approver');
    assert.equal(view.canWithdraw, false);
    assert.equal(view.canApprove, true);
  });
  it('handles overlapping roles without a role selector', () => {
    const view = deriveView(context, data({ own: [pending], approvable: [pending] }));
    assert.equal(view.view, 'approver');
    assert.equal(view.canWithdraw, true);
    assert.equal(view.canApprove, true);
  });
  it('does not treat requests on another page as this page', () => {
    assert.equal(deriveView(context, data({ own: [{ ...pending, path: '/other' }] })).view, 'request');
  });
  it('blocks anomalous duplicate rows rather than offering path-wide mutations', () => {
    const view = deriveView(context, data({ approvable: [pending, { ...pending, requester: 'other@example.com' }] }));
    assert.equal(view.view, 'blocked');
    assert.equal(view.canApprove, false);
  });
  it('preserves index identity and derives delivery links', () => {
    const links = pageLinks({ ...context, path: '/drafts/index' });
    assert.equal(links.preview, 'https://main--website--example.aem.page/drafts/');
    assert.equal(links.live, 'https://main--website--example.aem.live/drafts/');
    assert.equal(Object.hasOwn(links, 'diff'), false);
    assert.equal(new URL(links.myRequests).searchParams.get('requester'), 'true');
  });
  it('opens the inbox on the plugin branch rather than the editor context ref', () => {
    const moduleUrl = 'https://ewws0926--aem-apps--adobe-rnd.aem.page/tools/plugins/request-for-publish-v2/workflow.js';
    const links = pageLinks({
      org: 'scdemos', site: 'benp5', path: '/guided-journey.html', ref: 'main',
    }, undefined, moduleUrl);
    assert.equal(
      links.inbox,
      'https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2?org=scdemos&site=benp5&ref=ewws0926',
    );
    assert.equal(links.myRequests, `${links.inbox}&requester=true`);
    assert.equal(new URL(pageLinks(context, 'ci', moduleUrl).inbox).searchParams.get('env'), 'ci');
  });
  it('omits the inbox ref for main and non-AEM plugin origins', () => {
    [
      'https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/request-for-publish-v2/workflow.js',
      'http://localhost:3000/tools/plugins/request-for-publish-v2/workflow.js',
    ].forEach((moduleUrl) => {
      const links = pageLinks({ ...context, ref: 'other-branch' }, undefined, moduleUrl);
      assert.equal(new URL(links.inbox).searchParams.has('ref'), false);
      assert.equal(new URL(links.myRequests).searchParams.has('ref'), false);
    });
  });
  it('uses only explicit known worker environments', () => {
    assert.match(workerOrigin(new URL('http://localhost:3000/')), /localhost:8787/);
    assert.match(workerOrigin(new URL('http://localhost:3000/?env=ci')), /publish-requests-ci/);
    assert.equal(workerOrigin(new URL('http://localhost:3000/?env=prod')), 'https://publish-requests.aem-poc-lab.workers.dev');
    assert.throws(() => workerOrigin(new URL('https://example.com/?env=unknown')), /environment/i);
  });
});

describe('approval steps', () => {
  it('marks the first step current and the rest upcoming for a fresh request', () => {
    const model = buildStepModel(twoSteps, '');
    assert.deepEqual(model.steps.map((step) => step.state), ['current', 'upcoming']);
    assert.equal(model.current, 1);
    assert.equal(model.complete, false);
  });
  it('advances past an approved step and records who approved it and when', () => {
    const model = buildStepModel(twoSteps, 'legal@example.com:1:2026-01-02T09:30:00Z');
    assert.deepEqual(model.steps.map((step) => step.state), ['approved', 'current']);
    assert.equal(model.steps[0].approvedBy, 'legal@example.com');
    assert.equal(model.steps[0].approvedAt, '2026-01-02T09:30:00Z');
    assert.equal(model.current, 2);
  });
  it('reports completion once the last step is approved', () => {
    const model = buildStepModel(twoSteps, 'legal@example.com:1:T, brand@example.com:2:T');
    assert.equal(model.complete, true);
    assert.equal(model.current, 3);
  });
  it('skips a step with no approvers instead of deadlocking', () => {
    const unstaffed = {
      index: 2, title: 'Unstaffed', approvers: [], cc: [],
    };
    const gapped = [twoSteps[0], unstaffed, { ...twoSteps[1], index: 3 }];
    const model = buildStepModel(gapped, 'legal@example.com:1:T');
    assert.deepEqual(model.steps.map((step) => step.state), ['approved', 'skipped', 'current']);
    assert.equal(model.current, 3);
  });
  it('collapses duplicate approvals of one step rather than skipping the next', () => {
    const model = buildStepModel(twoSteps, 'legal@example.com:1:T, other@example.com:1:T');
    assert.equal(model.current, 2);
  });
  it('falls back to a generic title and tolerates a malformed log', () => {
    const model = buildStepModel([{ index: 1, approvers: ['a@example.com'], cc: [] }], 'garbage, :2:, a@example.com');
    assert.equal(model.steps[0].title, 'Step 1');
    assert.equal(model.current, 1);
  });
  it('marks a lone unlabelled step as bare so no stepper is shown', () => {
    assert.equal(buildStepModel([{ index: 1, approvers: ['a@example.com'], cc: [] }], '').bare, true);
    assert.equal(buildStepModel(oneStep, '').bare, false);
    assert.equal(buildStepModel(twoSteps, '').bare, false);
  });
  it('reports the last approvable step, ignoring an unstaffed tail', () => {
    const trailing = [
      twoSteps[0],
      { ...twoSteps[1], index: 2 },
      {
        index: 3, title: 'Empty', approvers: [], cc: [],
      },
      {
        index: 4, title: 'Also empty', approvers: [], cc: [],
      },
    ];
    assert.equal(buildStepModel(trailing, '').lastStaffed, 2);
    assert.equal(buildStepModel(twoSteps, '').lastStaffed, 2);
    assert.equal(buildStepModel([], '').lastStaffed, 0);
  });
  it('treats an untitled step as bare even when it carries a description', () => {
    const untitled = [{
      index: 1, title: '', description: 'Sign off.', approvers: ['a@example.com'], cc: [],
    }];
    assert.equal(buildStepModel(untitled, '').bare, true);
  });
  it('derives the current step for the view and defers approver eligibility to the worker', () => {
    const advanced = { ...pending, step: 'legal@example.com:1:T', stepInfo: { current: 2 } };
    const view = deriveView(context, data({ steps: twoSteps, approvable: [advanced] }));
    assert.equal(view.current, 2);
    assert.equal(view.count, 2);
    assert.equal(view.canApprove, true);
    const blocked = { ...advanced, canApproveNow: false };
    const later = deriveView(context, data({ steps: twoSteps, approvable: [blocked] }));
    assert.equal(later.canApprove, false);
  });
  it('treats an advanced step log as a different request', () => {
    const view = deriveView(context, data({ steps: twoSteps, approvable: [{ ...pending, step: 'legal@example.com:1:T' }], own: [pending] }));
    assert.equal(view.view, 'blocked');
  });
  it('takes the current step from the worker stepInfo when present', () => {
    // The worker is authoritative: its position wins over a client-side derivation of the log.
    const model = buildStepModel(twoSteps, '', { current: 2 });
    assert.equal(model.current, 2);
    assert.deepEqual(model.steps.map((step) => step.state), ['upcoming', 'current']);
    const row = { ...pending, step: '', stepInfo: { current: 3, count: 2, complete: true } };
    assert.equal(deriveView(context, data({ steps: twoSteps, own: [row] })).complete, true);
    assert.equal(buildStepModel(twoSteps, 'legal@example.com:1:T', { current: 0 }).current, 2);
  });
});

describe('uninvolved viewers', () => {
  it('shows a read-only pending state instead of an initiation form', () => {
    const view = deriveView(context, data({ page: [pending] }));
    assert.equal(view.view, 'observer');
    assert.equal(view.canApprove, false);
    assert.equal(view.canWithdraw, false);
    assert.deepEqual(view.request, pending);
  });
  it('withholds private progress for an uninvolved viewer', () => {
    const advanced = { ...pending, step: 'legal@example.com:1:T' };
    const view = deriveView(context, data({ steps: twoSteps, page: [advanced] }));
    assert.equal(view.current, null);
    assert.deepEqual(view.steps, []);
  });
  it('prefers the role queues so participants keep their actions', () => {
    const asOwner = deriveView(context, data({ own: [pending], page: [pending] }));
    assert.equal(asOwner.view, 'requester');
    assert.equal(asOwner.canWithdraw, true);
    const asApprover = deriveView(context, data({ approvable: [pending], page: [pending] }));
    assert.equal(asApprover.view, 'approver');
    assert.equal(asApprover.canApprove, true);
  });
  it('offers initiation only when no request exists for the page', () => {
    assert.equal(deriveView(context, data()).view, 'request');
  });
  it('blocks on duplicate page records', () => {
    const view = deriveView(context, data({ page: [pending, { ...pending, requester: 'other@example.com' }] }));
    assert.equal(view.view, 'blocked');
  });
  it('flags the worker\'s unregistered response on any v2 read as needing setup', async () => {
    // Exactly what the CI worker returns for an unregistered site: a 403 without a code.
    const unregistered = () => response({ error: 'sagarsane/devlive-da-lab is not registered for publish workflow' }, 403);
    const routes = ['/api/v2/config', '/api/v2/approvers', '/api/v2/requests'];
    await Promise.all(routes.map(async (route) => {
      const fail = (url) => (url.pathname === route ? unregistered() : null);
      const { client } = fixture({ fail });
      await assert.rejects(client.load(context), (error) => error.setup && error.status === 403);
    }));
  });
  it('flags the worker\'s site-not-registered code as needing setup, whatever the message', async () => {
    // Workers with publish-requests-worker#41 send code: 'site-not-registered' on the v2 403.
    const { client } = fixture({
      fail: () => response({ error: 'Registration missing', code: 'site-not-registered' }, 403),
    });
    await assert.rejects(
      client.load(context),
      (error) => error.setup === true && error.status === 403 && error.code === 'site-not-registered',
    );
  });
  it('does not flag setup for a 403 with another code, even if the message says registered', async () => {
    const { client } = fixture({
      fail: () => response({ error: 'Site is not registered with this IdP', code: 'preview-write-required' }, 403),
    });
    await assert.rejects(client.load(context), (error) => !error.setup && error.code === 'preview-write-required');
  });
  it('flags a registered site without rules as needing setup', async () => {
    // The CI worker's answers for a registered site with no publish-workflow-config.
    const { client } = fixture({
      fail: (url) => {
        if (url.pathname === '/api/v2/config') return response({ config: null });
        if (url.pathname === '/api/v2/approvers') {
          return response({
            approvers: [], cc: [], workflow: '', steps: [],
          });
        }
        return url.pathname === '/api/v2/requests' ? response({ requests: [] }) : null;
      },
    });
    await assert.rejects(client.load(context), (error) => error.setup === true && /not configured/.test(error.message));
  });
  it('does not flag setup when the worker cannot say', async () => {
    const cases = [
      () => response({ error: 'Admin status check failed' }, 403),
      () => response({ error: 'Unable to read publish requests.' }, 502),
      () => response({ error: 'Service unavailable' }, 503),
      () => { throw new TypeError('Failed to fetch'); },
    ];
    await Promise.all(cases.map(async (fail) => {
      const { client } = fixture({ fail });
      await assert.rejects(client.load(context), (error) => !error.setup);
    }));
  });
  it('flags an unregistered site as needing setup', async () => {
    const { client } = fixture({
      fail: () => response({ error: 'example/website is not registered for publish workflow' }, 403),
    });
    await assert.rejects(client.load(context), (error) => error.setup === true && /isn't registered/.test(error.message));
  });
  it('flags a site without workflow config as needing setup', async () => {
    const { client } = fixture({
      fail: (url) => (url.pathname === '/api/v2/config' ? response({ config: null }) : null),
    });
    await assert.rejects(client.load(context), (error) => error.setup === true);
  });
  it('keeps other access denials as plain errors', async () => {
    const { client } = fixture({ fail: () => response({ error: 'User does not have minimum permissions' }, 403) });
    await assert.rejects(client.load(context), (error) => !error.setup && error.status === 403);
  });
  it('reads the explicit page queue from an older worker', async () => {
    const { client, calls } = fixture({ page: [pending], panel: 'missing' });
    const loaded = await client.load(context);
    assert.deepEqual(loaded.page, [pending]);
    const pageCall = calls.find((call) => call.role === 'page');
    assert.ok(pageCall, 'no page-scoped read issued');
  });
  it('reads the page queue from the one-call answer', async () => {
    const { client, calls } = fixture({ page: [pending] });
    const loaded = await client.load(context);
    assert.deepEqual(loaded.page, [pending]);
    assert.deepEqual(calls.map((call) => [call.path, call.queryPath]), [['/api/v2/panel', context.path]]);
  });
});

describe('workflow operations', () => {
  it('loads explicit page-scoped role queues from an older worker without discarding participant roles', async () => {
    const future = { ...pending, canApproveNow: false };
    const { client, calls } = fixture({
      own: [pending], approvable: [future], page: [{ path: context.path, status: 'pending' }], panel: 'missing',
    });
    const loaded = await client.load(context);
    // The one-call route answered 404, then the five separate loads.
    assert.equal(calls.length, 6);
    const queues = calls.filter((call) => call.path === '/api/v2/requests');
    assert.deepEqual(queues.map((call) => call.role), ['requester', 'approver', 'page']);
    assert.equal(queues.every((call) => call.queryPath === context.path), true);
    const state = deriveView(context, loaded);
    assert.equal(state.view, 'approver');
    assert.equal(state.canApprove, false);
    assert.equal(state.canWithdraw, true);
  });

  ['approve', 'reject', 'complete', 'withdraw', 'resend'].forEach((action) => {
    it(`revalidates ${action} with an explicit page-scoped role`, async () => {
      const { client, calls } = fixture({ own: [pending], approvable: [pending] });
      if (action === 'approve') await client.approve(context, pending, last);
      else if (action === 'complete') await client.complete(context, pending, { step: 1 });
      else if (action === 'reject') await client.reject(context, pending, 'Not ready');
      else await client[action](context, pending);
      assert.equal(calls[0].role, ['withdraw', 'resend'].includes(action) ? 'requester' : 'approver');
      assert.equal(calls[0].queryPath, context.path);
    });
  });

  it('loads both role queues and server-resolved recipients from an older worker', async () => {
    const { client, calls } = fixture({ own: [pending], panel: 'missing' });
    const loaded = await client.load(context);
    assert.equal(loaded.own[0].requester, pending.requester);
    assert.deepEqual(loaded.approvers, ['reviewer@example.com']);
    // requester, approver and page-scoped reads
    assert.equal(calls.filter((call) => call.path === '/api/v2/requests').length, 3);
    // Every worker call goes to the v2 API; v1 routes stay for existing clients.
    assert.equal(calls.every((call) => call.path.startsWith('/api/v2/')), true);
  });
  it('reads the site theme from the settings tab and leaves it empty when unset', async () => {
    const themed = fixture({
      fail: (url) => url.pathname === '/api/v2/config' && response({
        config: {
          'publish-workflow-settings': {
            data: [
              { key: 'theme.accent-color', value: '#903' },
              { key: 'theme.accent-color-hover', value: '#730026' },
            ],
          },
        },
      }),
    });
    const { settings } = await themed.client.load(context);
    assert.equal(settings.accentColor, '#903');
    assert.equal(settings.accentColorHover, '#730026');
    const plain = await fixture().client.load(context);
    assert.equal(plain.settings.accentColor, '');
    assert.equal(plain.settings.accentColorHover, '');
  });
  it('reads optional submission guidance from the settings tab in item order', async () => {
    const guided = fixture({
      fail: (url) => url.pathname === '/api/v2/config' && response({
        config: {
          'publish-workflow-settings': {
            data: [
              { key: 'request.guidance.title', value: 'Content Changes' },
              { key: 'request.guidance.text', value: 'Have you been SMART?' },
              { key: 'request.guidance.item.10', value: 'Tested all links' },
              { key: 'request.guidance.item.10.marker', value: 'T' },
              { key: 'request.guidance.item.2', value: 'Metadata for SEO' },
              { key: 'request.guidance.item.1', value: 'Streamline Site Structure' },
              { key: 'request.guidance.item.1.marker', value: 'S' },
              { key: 'request.guidance.item.3', value: '' },
            ],
          },
        },
      }),
    });
    const { settings } = await guided.client.load(context);
    assert.deepEqual(settings.guidance, {
      title: 'Content Changes',
      text: 'Have you been SMART?',
      items: [
        { marker: 'S', text: 'Streamline Site Structure' },
        { marker: '', text: 'Metadata for SEO' },
        { marker: 'T', text: 'Tested all links' },
      ],
    });
    const plain = await fixture().client.load(context);
    assert.equal(plain.settings.guidance, null);
  });
  it('does not convert failed reads to an empty queue', async () => {
    const { client } = fixture({ fail: (url) => url.pathname === '/api/v2/requests' && response({ error: 'Session expired' }, 401) });
    await assert.rejects(client.load(context), (error) => error.status === 401 && /Session expired/.test(error.message));
  });
  it('rejects a malformed successful queue response', async () => {
    const { client } = fixture({ fail: (url) => url.pathname === '/api/v2/requests' && response({}) });
    await assert.rejects(client.load(context), /request list/i);
  });
  it('does not submit if preview fails', async () => {
    const { client, calls } = fixture({ publishFail: true });
    await assert.rejects(client.submit(context, 'A note'), /preview/i);
    assert.deepEqual(calls.map((call) => call.path), ['preview']);
  });
  it('submits a /media file without asking the editor to save', async () => {
    const calls = [];
    const client = createClient({
      base: 'https://workflow.example',
      resolveBackend: async () => 'legacy',
      beforePreview: async () => { calls.push('save'); return { ok: false, error: 'no-document' }; },
      preview: async () => { calls.push('preview'); return response({}); },
      request: async (href, opts = {}) => {
        calls.push(JSON.parse(opts.body));
        return response({ success: true });
      },
    });
    const file = normalizeContext({ ...context, path: '/docs/brochure.pdf', view: 'media' });
    await client.submit(file, 'A note');
    assert.deepEqual(calls, ['preview', {
      org: 'example', site: 'website', path: '/docs/brochure.pdf', comment: 'A note',
    }]);
  });
  it('previews before submission and sends no client-selected identity or approvers', async () => {
    const { client, calls } = fixture();
    await client.submit(context, 'A note');
    assert.deepEqual(calls.map((call) => call.path), ['preview', '/api/v2/requests']);
    assert.deepEqual(calls[1].body, { ...context, comment: 'A note' });
  });
  it('revalidates before publishing and records only after success', async () => {
    const { client, calls } = fixture({ approvable: [pending] });
    await client.approve(context, pending, last);
    assert.deepEqual(calls.map((call) => call.path), ['/api/v2/requests', 'publish', '/api/v2/requests/approve']);
    assert.equal(calls[2].body.step, 1);
    assert.equal(calls[2].body.final, true);
  });
  it('does not publish when fresh worker finality differs from the loaded row', async () => {
    const { client, calls } = fixture({ approvable: [{ ...pending, isFinal: false }] });
    await assert.rejects(client.approve(context, pending, last), /changed|refresh|conflict/i);
    assert.equal(calls.some((call) => call.path === 'publish'), false);
  });
  it('does not accept an advanced result after final publishing', async () => {
    const { client } = fixture({
      approvable: [pending],
      fail: (url) => url.pathname.endsWith('/approve') && response({
        approved: [context.path], completed: [], advanced: [{ path: context.path, step: 2 }],
      }),
    });
    await assert.rejects(client.approve(context, pending, last), /workflow.*not completed/i);
  });
  it('re-reads after an approval conflict and tells the reviewer to refresh', async () => {
    const { client, calls } = fixture({
      approvable: [pending],
      fail: (url) => url.pathname.endsWith('/approve') && response({ error: 'Finality changed' }, 409),
    });
    await assert.rejects(client.approve(context, pending, last), /conflict.*refresh/i);
    assert.equal(calls.filter((call) => call.path === '/api/v2/requests').length, 2);
  });
  it('does not publish a replaced or missing request', async () => {
    const { client, calls } = fixture({ approvable: [{ ...pending, created: '2026-02-01T10:00:00Z' }] });
    await assert.rejects(client.approve(context, pending, last), /changed|pending/i);
    assert.equal(calls.some((call) => call.path === 'publish'), false);
  });
  it('does not record approval after publishing fails', async () => {
    const { client, calls } = fixture({ approvable: [pending], publishFail: true });
    await assert.rejects(client.approve(context, pending, last), /publish/i);
    assert.equal(calls.some((call) => call.path.endsWith('/approve')), false);
  });
  it('keeps known publication success when recording fails', async () => {
    const { client } = fixture({ approvable: [pending], fail: (url) => url.pathname.endsWith('/approve') && response({ error: 'Email failed' }, 400) });
    await assert.rejects(client.approve(context, pending, last), (error) => error.published === true && /Email failed/.test(error.message));
  });
  it('checks per-path approval results even on HTTP 200', async () => {
    const { client } = fixture({ approvable: [pending], fail: (url) => url.pathname.endsWith('/approve') && response({ approved: [], unauthorized: [context.path], notFound: [] }) });
    await assert.rejects(client.approve(context, pending, last), (error) => error.published === true && /record|authoriz/i.test(error.message));
  });
  it('marks a failed publish response as an unknown publication outcome', async () => {
    const { client } = fixture({ approvable: [pending], publishFail: true });
    await assert.rejects(
      client.approve(context, pending, last),
      (error) => error.publishUnknown === true,
    );
  });
  it('approves an intermediate step without publishing', async () => {
    const row = { ...pending, isFinal: false };
    const { client, calls } = fixture({ approvable: [row] });
    await client.approve(context, row, { step: 1, final: false });
    assert.deepEqual(calls.map((call) => call.path), ['/api/v2/requests', '/api/v2/requests/approve']);
    assert.equal(calls[1].body.step, 1);
  });
  it('accepts the worker path-array advanced result without a false warning', async () => {
    const row = { ...pending, isFinal: false };
    const { client, calls } = fixture({
      approvable: [row],
      fail: (url) => url.pathname.endsWith('/approve') && response({
        approved: [context.path], completed: [], advanced: [context.path],
      }),
    });
    const result = await client.approve(context, row, { step: 1, final: false });
    assert.deepEqual(result.advanced, [context.path]);
    assert.equal(calls.some((call) => call.path === 'publish'), false);
  });
  it('does not claim publication when an intermediate step fails to record', async () => {
    const row = { ...pending, isFinal: false };
    const { client } = fixture({ approvable: [row], fail: (url) => url.pathname.endsWith('/approve') && response({ error: 'Email failed' }, 400) });
    const stepOnly = { step: 1, final: false };
    await assert.rejects(
      client.approve(context, row, stepOnly),
      (error) => error.published === false,
    );
  });
  it('reports a step the worker considers already advanced', async () => {
    const stale = {
      approved: [], notFound: [], unauthorized: [], stale: [context.path],
    };
    const { client } = fixture({
      approvable: [pending],
      page: [pending],
      fail: (url) => url.pathname.endsWith('/approve') && response(stale),
    });
    await assert.rejects(client.approve(context, pending, last), /advanced|refresh/i);
  });

  it('does not claim publication when an intermediate approval is denied', async () => {
    const row = { ...pending, isFinal: false };
    const { client } = fixture({
      approvable: [row],
      fail: (url) => url.pathname.endsWith('/approve') && response({
        approved: [], unauthorized: [context.path],
      }),
    });
    await assert.rejects(client.approve(context, row, { step: 1, final: false }), (error) => {
      assert.doesNotMatch(error.message, /published/i);
      return error.published === false;
    });
  });

  it('recognizes a final publication already completed by another reviewer', async () => {
    const { client } = fixture({
      approvable: [pending],
      page: [],
      fail: (url) => url.pathname.endsWith('/approve') && response({ notFound: [context.path] }),
    });
    const result = await client.approve(context, pending, last);
    assert.equal(result.alreadyCompleted, true);
    assert.deepEqual(result.completed, [context.path]);
  });

  it('clears stale publication receipts when the request has changed', async () => {
    const { client } = fixture({
      approvable: [pending],
      page: [pending],
      fail: (url) => url.pathname.endsWith('/approve') && response({ stale: [context.path] }),
    });
    await assert.rejects(client.approve(context, pending, last), (error) => {
      assert.match(error.message, /published|live/i);
      return error.published && error.clearReceipt;
    });
  });

  it('finishes a receipt without publishing again when the request is gone', async () => {
    const { client, calls } = fixture();
    const result = await client.complete(context, pending, last);
    assert.equal(result.alreadyCompleted, true);
    assert.equal(calls.some((call) => call.path === 'publish'), false);
  });

  it('retries completion without publishing a second time', async () => {
    const { client, calls } = fixture({ approvable: [pending] });
    await client.complete(context, pending, { step: 1 });
    assert.deepEqual(calls.map((call) => call.path), ['/api/v2/requests', '/api/v2/requests/approve']);
  });
  it('rejects empty reasons without a network request', async () => {
    const { client, calls } = fixture({ approvable: [pending] });
    await assert.rejects(client.reject(context, pending, '  '), /reason/i);
    assert.equal(calls.length, 0);
  });
  it('does not report a no-op rejection as success', async () => {
    const { client } = fixture({ approvable: [pending], fail: (url) => url.pathname.endsWith('/reject') && response({ success: false }) });
    await assert.rejects(client.reject(context, pending, 'Please fix'), /pending|changed/i);
  });
  it('only resends a current own request and preserves its original note', async () => {
    const { client, calls } = fixture({ own: [pending] });
    await client.resend(context, pending);
    assert.equal(calls[0].role, 'requester');
    assert.deepEqual(calls[1].body, { ...context, resend: true, comment: pending.comment });
  });
  it('does not withdraw a request no longer in the own queue', async () => {
    const { client, calls } = fixture();
    await assert.rejects(client.withdraw(context, pending), /pending|changed/i);
    assert.equal(calls.length, 1);
  });
});

// A .da folder holds site configuration and Request Publish data, and on
// Helix 6 a previewed /.da/*.json is public. The panel never submits,
// previews, approves or publishes such a page, as the worker refuses it too
// (path-not-allowed); an older request can still be withdrawn.
describe('pages in a .da folder', () => {
  const daPage = { ...context, path: '/.da/notes' };
  const row = { ...pending, path: daPage.path };

  it('refuses to submit, before saving, previewing or sending', async () => {
    const { client, calls } = fixture();
    await assert.rejects(client.submit(daPage, 'A note'), { message: DA_FOLDER_REFUSAL });
    assert.deepEqual(calls, []);
  });

  [true, false].forEach((final) => {
    it(`refuses to approve ${final ? 'the final' : 'an earlier'} step, before reading, publishing or recording`, async () => {
      const request = { ...row, isFinal: final };
      const { client, calls } = fixture({ approvable: [request] });
      await assert.rejects(
        client.approve(daPage, request, { step: 1, final }),
        { message: DA_FOLDER_REFUSAL },
      );
      assert.deepEqual(calls, []);
    });
  });

  it('still loads and withdraws an older request for such a page', async () => {
    const { client, calls } = fixture({ own: [row] });
    const loaded = await client.load(daPage);
    assert.equal(loaded.own[0].path, daPage.path);
    const result = await client.withdraw(daPage, row);
    assert.equal(result.success, true);
    assert.equal(calls.at(-1).path, '/api/v2/requests/withdraw');
  });

  it('leaves look-alike paths alone', async () => {
    const { client, calls } = fixture();
    await client.submit({ ...context, path: '/data/report.data' }, 'A note');
    assert.deepEqual(calls.map((call) => call.path), ['preview', '/api/v2/requests']);
  });
});

// The five separate loads cost Helix 6 sites 13 api.aem.live calls, where a
// project gets 10 per second. worker#42 answers them in one call, GET
// /api/v2/panel; an older worker answers it 404, and the panel then loads
// separately as before.
describe('one call for the page load', () => {
  const rows = {
    own: [pending], approvable: [{ ...pending, canApproveNow: false }], page: [pending],
  };
  const SEPARATE = ['/api/v2/config', '/api/v2/approvers', '/api/v2/requests', '/api/v2/requests', '/api/v2/requests'];
  const failPanel = (resp) => (url) => url.pathname === '/api/v2/panel' && resp();

  it('loads the page with one call', async () => {
    const { client, calls } = fixture(rows);
    await client.load(context);
    assert.deepEqual(calls.map(({ path, role, queryPath }) => [path, role, queryPath]), [
      ['/api/v2/panel', null, context.path],
    ]);
  });

  it('loads what an older worker\'s five separate loads load', async () => {
    const together = await fixture({ ...rows, backend: 'hlx6' }).client.load(context);
    const separately = await fixture({ ...rows, backend: 'hlx6', panel: 'missing' }).client.load(context);
    assert.deepEqual(together, separately);
    assert.equal(together.backend, 'hlx6');
    assert.deepEqual(together.own, [{ stepInfo: { current: 1, lastStaffed: 1 }, ...pending }]);
  });

  it('previews on the backend the one-call answer names', async () => {
    const { client, calls } = fixture({ backend: 'hlx6', ping: 'legacy' });
    await client.load(context);
    await client.submit(context, 'A note');
    assert.deepEqual(calls.filter((call) => call.path === 'preview').map((call) => call.backend), ['hlx6']);
  });

  it('falls back to the five separate loads on a 404, and stays on them', async () => {
    const { client, calls } = fixture({ ...rows, panel: 'missing' });
    const loaded = await client.load(context);
    assert.deepEqual(calls.map((call) => call.path), ['/api/v2/panel', ...SEPARATE]);
    assert.deepEqual(loaded.page, [pending]);
    calls.length = 0;
    await client.load(context);
    assert.deepEqual(calls.map((call) => call.path), SEPARATE);
  });

  [
    ['a 403', () => response({ error: 'User does not have minimum permissions', code: 'preview-write-required' }, 403)],
    ['a 401', () => response({ error: 'Token verification failed' }, 401)],
    ['a retryable 503', () => response({ error: 'Unable to check your permissions right now. Please try again.', code: 'permission-check-unavailable' }, 503)],
    ['a network error', () => { throw new TypeError('Failed to fetch'); }],
  ].forEach(([name, answer]) => {
    it(`does not fall back on ${name}`, async () => {
      const { client, calls } = fixture({ ...rows, fail: failPanel(answer) });
      await assert.rejects(client.load(context), (error) => !error.setup);
      assert.deepEqual(calls.map((call) => call.path), ['/api/v2/panel']);
    });
  });

  it('flags an unregistered site from the one-call answer as needing setup', async () => {
    const { client, calls } = fixture({
      fail: failPanel(() => response({ error: 'example/website is not registered for publish workflow', code: 'site-not-registered' }, 403)),
    });
    await assert.rejects(client.load(context), (error) => error.setup === true && error.code === 'site-not-registered');
    assert.equal(calls.length, 1);
  });

  it('refuses a one-call answer without its request lists', async () => {
    const { client } = fixture({
      fail: failPanel(() => response({
        config: { 'publish-workflow-settings': { data: [] } },
        approvers: ['reviewer@example.com'],
        cc: [],
        steps: oneStep,
        requests: { requester: [], approver: [] },
      })),
    });
    await assert.rejects(client.load(context), /request list/i);
  });
});

// worker#42 names the backend it used on every v2 answer. Preview and publish
// go there: the page's own ping is only a fallback for a worker that can't
// tell, and with neither nothing is previewed, published or submitted.
describe('backend for preview and publish', () => {
  const backendsOf = (path) => (calls) => calls.filter((call) => call.path === path)
    .map((call) => call.backend);
  const previews = backendsOf('preview');
  const publishes = backendsOf('publish');

  it('previews on the backend the worker named, not on the page ping', async () => {
    const { client, calls } = fixture({ backend: 'hlx6', ping: 'legacy' });
    assert.equal((await client.load(context)).backend, 'hlx6');
    await client.submit(context, 'A note');
    assert.deepEqual(previews(calls), ['hlx6']);
  });

  it('keeps a site the worker calls legacy on legacy, whatever the page ping says', async () => {
    const { client, calls } = fixture({ backend: 'legacy', ping: 'hlx6' });
    await client.load(context);
    await client.submit(context, 'A note');
    assert.deepEqual(previews(calls), ['legacy']);
  });

  it('publishes on the backend of the re-read just before publishing', async () => {
    let current = 'legacy';
    const { client, calls } = fixture({
      approvable: [pending], backend: () => current, ping: null,
    });
    await client.load(context);
    current = 'hlx6';
    await client.approve(context, pending, last);
    assert.deepEqual(publishes(calls), ['hlx6']);
  });

  it('refuses to submit while the backend is unknown, before previewing or sending', async () => {
    const { client, calls } = fixture({ backend: 'unknown', ping: null });
    await client.load(context);
    const before = calls.length;
    await assert.rejects(client.submit(context, 'A note'), (error) => error.backendUnknown === true
      && /try again/i.test(error.message) && !error.publishUnknown && !error.published);
    assert.deepEqual(calls.slice(before), []);
  });

  it('refuses a final approval while the backend is unknown, before publishing', async () => {
    const { client, calls } = fixture({ approvable: [pending], backend: 'unknown', ping: null });
    await assert.rejects(client.approve(context, pending, last), (error) => (
      error.backendUnknown === true && error.published !== true && !error.publishUnknown));
    const written = calls.filter((call) => ['publish', '/api/v2/requests/approve'].includes(call.path));
    assert.deepEqual(written, []);
  });

  it('approves an intermediate step while the backend is unknown: it publishes nothing', async () => {
    const row = { ...pending, isFinal: false };
    const { client, calls } = fixture({ approvable: [row], backend: 'unknown', ping: null });
    await client.approve(context, row, { step: 1, final: false });
    assert.equal(calls.some((call) => call.path === '/api/v2/requests/approve'), true);
    assert.deepEqual(publishes(calls), []);
  });

  it('uses the page ping when the worker names no backend', async () => {
    const { client, calls } = fixture({ ping: 'hlx6' });
    await client.submit(context, 'A note');
    assert.deepEqual(previews(calls), ['hlx6']);
  });

  it('without a resolver, previews and publishes only on a backend the worker named', async () => {
    const unknown = fixture({ approvable: [pending], resolveBackend: null });
    await assert.rejects(unknown.client.submit(context, 'A note'), (error) => error.backendUnknown === true);
    await assert.rejects(
      unknown.client.approve(context, pending, last),
      (error) => error.backendUnknown === true,
    );
    assert.deepEqual([...previews(unknown.calls), ...publishes(unknown.calls)], []);
    const named = fixture({ approvable: [pending], backend: 'legacy', resolveBackend: null });
    await named.client.load(context);
    await named.client.submit(context, 'A note');
    await named.client.approve(context, pending, last);
    assert.deepEqual([...previews(named.calls), ...publishes(named.calls)], ['legacy', 'legacy']);
  });
});

describe('worker contract of publish-requests-worker#41', () => {
  const refused = () => response({
    error: 'One or more approver or CC email domains are not allowed for this org',
    code: 'recipient-domain-not-allowed',
    domains: ['example.org', 'partner.example'],
  }, 403);
  const isDomainError = (error) => error.status === 403
    && error.code === 'recipient-domain-not-allowed'
    && !error.setup
    && /example\.org, partner\.example/.test(error.message)
    && /config admin can allow them under Registration/i.test(error.message)
    && !/not registered|finish setup|isn't set up/i.test(error.message);

  it('shows a refused submit as a recipient-domain problem, naming the domains', async () => {
    const { client } = fixture({ fail: (url, opts) => opts.method === 'POST' && refused() });
    await assert.rejects(client.submit(context, 'A note'), isDomainError);
  });

  it('shows a refused resend as a recipient-domain problem', async () => {
    const { client } = fixture({ own: [pending], fail: (url, opts) => opts.method === 'POST' && refused() });
    await assert.rejects(client.resend(context, pending), isDomainError);
  });

  it('recognises the refusal by its message from a worker that sends no code', async () => {
    const { client } = fixture({
      fail: (url, opts) => opts.method === 'POST' && response({ error: 'One or more approver or CC email domains are not allowed for this org' }, 403),
    });
    await assert.rejects(client.submit(context, 'A note'), (error) => !error.setup
      && /email domains aren't allowed for this site\./.test(error.message)
      && /Registration/.test(error.message));
  });

  it('does not treat an unreadable registration as not registered', async () => {
    const { client } = fixture({
      fail: () => response({ error: 'Unable to read the site registration. Please try again.', code: 'registration-unavailable' }, 503),
    });
    await assert.rejects(client.load(context), (error) => !error.setup
      && error.status === 503 && error.code === 'registration-unavailable'
      && /can't check this site's registration right now/i.test(error.message));
  });

  it('adds refused recipient domains to the email warning', () => {
    assert.equal(emailWarning(undefined), '');
    assert.equal(emailWarning([]), '');
    assert.equal(emailWarning([{ error: 'Delivery failed' }]), 'Email notification delivery failed for one or more recipients.');
    assert.equal(
      emailWarning(['Some recipients were not emailed because their domains are not allowed for this site: example.org.', 'Notification email could not be sent.']),
      'Email notification delivery failed for one or more recipients. Some recipients were not emailed because their domains are not allowed for this site: example.org.',
    );
  });
});

// On Helix 6 the entry's preview and publish wait while the API host rate-limits
// the site, then give up with the busy message (rateLimited). Nothing ran then.
describe('a busy Helix 6 site', () => {
  const BUSY = 'The site is busy right now. Try again in about a minute.';
  const busy = async () => { throw Object.assign(new Error(BUSY), { rateLimited: true }); };

  it('says the site is busy and sends no request when the preview gives up', async () => {
    const { client, calls } = fixture({ backend: 'hlx6', content: busy });
    await client.load(context);
    await assert.rejects(client.submit(context, 'A note'), (error) => error.message === BUSY
      && !error.publishUnknown && !error.published);
    assert.equal(calls.some((call) => call.path === '/api/v2/requests' && call.body), false);
  });

  it('says the site is busy, not "could not be confirmed", when the publish gives up', async () => {
    const { client, calls } = fixture({ approvable: [pending], backend: 'hlx6', content: busy });
    await assert.rejects(client.approve(context, pending, last), (error) => error.message === BUSY
      && !error.publishUnknown && !error.published);
    assert.equal(calls.some((call) => call.path.endsWith('/approve')), false);
  });

  it('shows that it waits for the site in the phase text', async () => {
    const waiting = async (target, { onWait }) => {
      onWait(60000);
      onWait(0);
      return response({});
    };
    const submitted = fixture({ backend: 'hlx6', content: waiting });
    await submitted.client.load(context);
    const phases = [];
    await submitted.client.submit(context, 'A note', (phase) => phases.push(phase));
    assert.deepEqual(phases, [
      'Saving current edits…',
      'Updating preview…',
      'The site is busy right now. Waiting about a minute before trying again…',
      'Updating preview…',
      'Sending request…',
    ]);
    const approved = fixture({ approvable: [pending], backend: 'hlx6', content: waiting });
    const approvePhases = [];
    await approved.client.approve(context, pending, last, (phase) => approvePhases.push(phase));
    assert.deepEqual(approvePhases, [
      'Publishing page…',
      'The site is busy right now. Waiting about a minute before trying again…',
      'Publishing page…',
      'Updating request…',
    ]);
  });
});

// Fewer worker loads: the panel re-reads only when its data is older than a minute, keeps a
// per-tab cache and joins a load already running. A clean withdraw, resend or reject also
// updates the view at once, before the re-read after the action.
// Through the module namespace so a missing export fails only these tests.
describe('panel loads', () => {
  const {
    PANEL_FRESH_MS, isFresh, settledLocally, createPanelLoader,
  } = workflowModule;
  const other = { ...pending, path: '/drafts/other' };
  const loaded = () => data({
    own: [pending, other], approvable: [pending], page: [pending], backend: 'hlx6',
  });
  const memoryStorage = () => {
    const items = new Map();
    return {
      items,
      getItem: (key) => (items.has(key) ? items.get(key) : null),
      setItem: (key, value) => { items.set(key, String(value)); },
      removeItem: (key) => { items.delete(key); },
    };
  };
  const held = () => {
    let release;
    const promise = new Promise((resolve) => { release = resolve; });
    return { promise, release };
  };
  // A client whose loads are counted, and answer `answers` in order (the last one repeats).
  const loadingClient = (...answers) => {
    const client = {
      loads: 0,
      backends: [],
      async load() {
        const answer = answers[Math.min(client.loads, answers.length - 1)];
        client.loads += 1;
        const value = typeof answer === 'function' ? await answer() : answer;
        if (value instanceof Error) throw value;
        return structuredClone(value);
      },
      useBackend(page, backend) { client.backends.push(backend); },
    };
    return client;
  };
  const { subtle } = webcrypto;
  const tokenHash = async (token) => Array.from(
    new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(token))),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');

  it('counts a load as fresh for one minute', () => {
    assert.equal(PANEL_FRESH_MS, 60000);
    const now = 1_000_000;
    assert.equal(isFresh(undefined, now), false);
    assert.equal(isFresh(now - 59999, now), true);
    assert.equal(isFresh(now - 60000, now), false);
    // A clock that went back is not trusted.
    assert.equal(isFresh(now + 1000, now), false);
  });

  it('drops the withdrawn request for the page from every queue, without touching its input', () => {
    const before = loaded();
    const copy = structuredClone(before);
    const after = settledLocally('withdraw', before, context.path, { success: true });
    assert.deepEqual(before, copy);
    assert.deepEqual(after.own, [other]);
    assert.deepEqual(after.approvable, []);
    assert.deepEqual(after.page, []);
    assert.equal(after.backend, 'hlx6');
    assert.deepEqual(after.settings, before.settings);
    assert.equal(deriveView(context, after).view, 'request');
  });

  it('drops the rejected request and keeps the data of a resend', () => {
    const before = loaded();
    const rejected = settledLocally('reject', before, context.path, { success: true });
    assert.deepEqual(rejected.approvable, []);
    assert.deepEqual(rejected.page, []);
    assert.deepEqual(rejected.own, [other]);
    assert.deepEqual(settledLocally('resend', before, context.path, { success: true, notifiedApprovers: [] }), before);
  });

  it('skips the instant update after an email failure, an unconfirmed result, or another action', () => {
    const before = loaded();
    assert.equal(settledLocally('withdraw', before, context.path, { success: true, emailErrors: ['x'] }), null);
    assert.equal(settledLocally('resend', before, context.path, { success: true, emailErrors: ['x'] }), null);
    assert.equal(settledLocally('reject', before, context.path, { success: false }), null);
    assert.equal(settledLocally('withdraw', before, context.path, undefined), null);
    assert.equal(settledLocally('withdraw', undefined, context.path, { success: true }), null);
    ['submit', 'approve', 'complete'].forEach((action) => {
      assert.equal(settledLocally(action, before, context.path, { success: true }), null, action);
    });
  });

  it('joins a load of the same page that is already running', async () => {
    const gate = held();
    const client = loadingClient(async () => { await gate.promise; return loaded(); });
    const loader = createPanelLoader({ client });
    const first = loader.load(context);
    const second = loader.load(context);
    gate.release();
    const [a, b] = await Promise.all([first, second]);
    assert.equal(client.loads, 1);
    assert.deepEqual(a.data, b.data);
    assert.equal(typeof a.at, 'number');
  });

  it('never joins or caches a load that started before an action', async () => {
    const gate = held();
    const storage = memoryStorage();
    const client = loadingClient(async () => { await gate.promise; return loaded(); }, data());
    const loader = createPanelLoader({
      client, token: 'token-a', storage, subtle,
    });
    const before = loader.load(context);
    await loader.invalidate(context);
    const after = await loader.load(context);
    assert.equal(client.loads, 2);
    assert.deepEqual(after.data.own, []);
    gate.release();
    await before;
    // The cache holds the answer read after the action, not the one from before it.
    const cached = await createPanelLoader({
      client: loadingClient(new Error('no call expected')), token: 'token-a', storage, subtle,
    }).load(context);
    assert.deepEqual(cached.data.own, []);
  });

  it('serves a remount within a minute from the tab cache, with the worker backend', async () => {
    const storage = memoryStorage();
    let now = 5_000_000;
    const first = loadingClient(loaded());
    const a = await createPanelLoader({
      client: first, token: 'token-a', storage, subtle, now: () => now,
    }).load(context);
    assert.equal(a.at, 5_000_000);
    now += 59_000;
    const second = loadingClient(new Error('no call expected'));
    const b = await createPanelLoader({
      client: second, token: 'token-a', storage, subtle, now: () => now,
    }).load(context);
    assert.equal(second.loads, 0);
    assert.equal(b.at, 5_000_000);
    assert.deepEqual(b.data, a.data);
    assert.deepEqual(second.backends, ['hlx6']);
    now += 1000;
    const third = loadingClient(data());
    await createPanelLoader({
      client: third, token: 'token-a', storage, subtle, now: () => now,
    }).load(context);
    assert.equal(third.loads, 1, 'a cached answer a minute old is reloaded');
  });

  it('keys the cache by page and a SHA-256 of the token, never the token itself', async () => {
    const storage = memoryStorage();
    const token = 'secret-ims-token';
    await createPanelLoader({
      client: loadingClient(loaded()), token, storage, subtle,
    }).load(context);
    assert.equal(storage.items.size, 1);
    const [[key, value]] = [...storage.items];
    assert.ok(key.includes(await tokenHash(token)), key);
    assert.ok(key.includes(`${context.org}/${context.site}${context.path}`), key);
    assert.ok(!key.includes(token) && !value.includes(token));
    const otherUser = loadingClient(data());
    await createPanelLoader({
      client: otherUser, token: 'another-token', storage, subtle,
    }).load(context);
    assert.equal(otherUser.loads, 1);
    const otherPage = loadingClient(data());
    await createPanelLoader({
      client: otherPage, token, storage, subtle,
    }).load({ ...context, path: '/drafts/other' });
    assert.equal(otherPage.loads, 1);
  });

  it('forgets the page when an action starts or a read fails, and a forced load skips the cache', async () => {
    const storage = memoryStorage();
    const options = { token: 'token-a', storage, subtle };
    const cachedLoads = async () => {
      const probe = loadingClient(data());
      await createPanelLoader({ client: probe, ...options }).load(context);
      return probe.loads;
    };
    const loader = createPanelLoader({ client: loadingClient(loaded()), ...options });
    await loader.load(context);
    await loader.invalidate(context);
    assert.equal(await cachedLoads(), 1, 'an action left the page cached');

    const failing = createPanelLoader({ client: loadingClient(new Error('down')), ...options });
    await assert.rejects(failing.load(context, { force: true }), /down/);
    assert.equal(await cachedLoads(), 1, 'a failed read left the page cached');

    const forced = loadingClient(loaded());
    await createPanelLoader({ client: forced, ...options }).load(context, { force: true });
    assert.equal(forced.loads, 1, 'a forced load used the cache');
  });

  it('does not cache a load another panel in the tab started before its action', async () => {
    const storage = memoryStorage();
    const options = { token: 'token-a', storage, subtle };
    const gate = held();
    let now = 1000;
    const slow = createPanelLoader({
      client: loadingClient(async () => { await gate.promise; return loaded(); }),
      ...options,
      now: () => now,
    });
    const acting = createPanelLoader({
      client: loadingClient(loaded()), ...options, now: () => now,
    });
    const before = slow.load(context);
    now += 5;
    await acting.invalidate(context);
    gate.release();
    await before;
    const probe = loadingClient(data());
    await createPanelLoader({ client: probe, ...options, now: () => now }).load(context);
    assert.equal(probe.loads, 1, 'a read from before the other panel\'s action was cached');
  });

  it('works without a cache when storage or crypto.subtle is unavailable', async () => {
    const throwing = {
      getItem() { throw new Error('denied'); },
      setItem() { throw new Error('denied'); },
      removeItem() { throw new Error('denied'); },
    };
    const client = loadingClient(loaded());
    const loader = createPanelLoader({
      client, token: 'token-a', storage: throwing, subtle,
    });
    await loader.load(context);
    await loader.invalidate(context);
    await loader.load(context);
    assert.equal(client.loads, 2);

    const storage = memoryStorage();
    const noCrypto = loadingClient(loaded());
    const plain = createPanelLoader({ client: noCrypto, token: 'token-a', storage });
    await plain.load(context);
    await plain.load(context);
    assert.equal(noCrypto.loads, 2);
    assert.equal(storage.items.size, 0);
  });

  it('caches the five separate loads of a worker without /api/v2/panel', async () => {
    const storage = memoryStorage();
    const options = { token: 'token-a', storage, subtle };
    const older = fixture({ own: [pending], panel: 'missing', backend: 'legacy' });
    const first = await createPanelLoader({ client: older.client, ...options }).load(context);
    assert.equal(older.calls.length, 6);
    assert.deepEqual(first.data.own.map((row) => row.path), [context.path]);
    const again = fixture({ own: [pending], panel: 'missing', backend: 'legacy' });
    const second = await createPanelLoader({ client: again.client, ...options }).load(context);
    assert.equal(again.calls.length, 0);
    assert.deepEqual(second.data, first.data);
  });

  // sessionStorage is shared by every aem-apps tool of the origin in the tab: the cache keeps
  // only about a minute of answers, and a full storage never leaves an older answer behind.
  const PREFIX = 'request-for-publish-v2:panel:';
  const listStorage = (seed = {}, { failSet = () => false } = {}) => {
    const items = new Map(Object.entries(seed));
    return {
      items,
      get length() { return items.size; },
      key: (index) => [...items.keys()][index] ?? null,
      getItem: (key) => (items.has(key) ? items.get(key) : null),
      setItem: (key, value) => {
        if (failSet(key, value)) throw new Error('QuotaExceededError');
        items.set(key, String(value));
      },
      removeItem: (key) => { items.delete(key); },
    };
  };

  it('drops expired, cleared and unreadable answers of any token when it writes', async () => {
    const now = 9_000_000;
    const old = now - PANEL_FRESH_MS;
    const recent = now - 1000;
    const seed = {
      [`${PREFIX}aaa:example/website/old`]: JSON.stringify({ at: old, data: loaded() }),
      [`${PREFIX}bbb:example/website/old`]: JSON.stringify({ at: old - 5000, data: loaded() }),
      [`${PREFIX}aaa:example/website/cleared`]: JSON.stringify({ cleared: old - 1 }),
      [`${PREFIX}aaa:example/website/broken`]: '{not json',
      [`${PREFIX}aaa:example/website/fresh`]: JSON.stringify({ at: recent, data: loaded() }),
      [`${PREFIX}bbb:example/website/just-cleared`]: JSON.stringify({ cleared: recent }),
      'other-tool:state': '{not json',
      'request-for-publish-v2:settings': JSON.stringify({ at: old }),
    };
    const expected = [
      `${PREFIX}aaa:example/website/fresh`,
      `${PREFIX}bbb:example/website/just-cleared`,
      'other-tool:state',
      'request-for-publish-v2:settings',
    ];
    const options = { token: 'token-a', subtle, now: () => now };
    const pageKey = `${PREFIX}${await tokenHash('token-a')}:${context.org}/${context.site}${context.path}`;

    const writing = listStorage(seed);
    await createPanelLoader({
      client: loadingClient(loaded()), storage: writing, ...options,
    }).load(context);
    assert.deepEqual([...writing.items.keys()].sort(), [...expected, pageKey].sort());

    const clearing = listStorage(seed);
    await createPanelLoader({ client: loadingClient(loaded()), storage: clearing, ...options })
      .invalidate(context);
    assert.deepEqual([...clearing.items.keys()].sort(), [...expected, pageKey].sort());
    assert.deepEqual(JSON.parse(clearing.items.get(pageKey)), { cleared: now });
  });

  it('leaves no older answer for the page when the storage is full, and still loads', async () => {
    const token = 'token-a';
    const pageKey = `${PREFIX}${await tokenHash(token)}:${context.org}/${context.site}${context.path}`;
    const before = JSON.stringify({ at: Date.now(), data: loaded() });
    const full = listStorage({ [pageKey]: before }, { failSet: () => true });
    const probe = async () => {
      const client = loadingClient(data());
      await createPanelLoader({
        client, token, storage: listStorage(Object.fromEntries(full.items)), subtle,
      }).load(context);
      return client.loads;
    };

    // An action clears the page: the tombstone can't be written, the older answer must go.
    await createPanelLoader({
      client: loadingClient(data()), token, storage: full, subtle,
    }).invalidate(context);
    assert.equal(full.items.has(pageKey), false, 'the answer from before the action survived');

    // A forced read can't replace the cached answer: it must not stay behind either.
    full.items.set(pageKey, before);
    const answer = await createPanelLoader({
      client: loadingClient(data()), token, storage: full, subtle,
    }).load(context, { force: true });
    assert.deepEqual(answer.data.own, []);
    assert.equal(full.items.has(pageKey), false, 'an answer older than the forced read survived');
    assert.equal(await probe(), 1);
  });

  it('previews on the backend of a cached answer', async () => {
    const { client, calls } = fixture({ backend: 'hlx6', ping: 'legacy' });
    client.useBackend(context, 'hlx6');
    await client.submit(context, 'A note');
    assert.deepEqual(calls.filter((call) => call.path === 'preview').map((call) => call.backend), ['hlx6']);
  });
});
