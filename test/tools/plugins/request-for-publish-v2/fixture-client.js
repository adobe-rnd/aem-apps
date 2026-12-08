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
import { createClient, buildStepModel } from '../../../../tools/plugins/request-for-publish-v2/workflow.js';

export const context = { org: 'example', site: 'website', path: '/drafts/page' };
export const pending = {
  path: context.path,
  status: 'pending',
  requester: 'author@example.com',
  comment: 'Updated the introduction.',
  created: '2026-01-01T10:00:00Z',
  step: '',
};
export const singleStep = [{
  index: 1,
  title: 'Review',
  description: 'Sign off before publishing.',
  approvers: ['reviewer@example.com'],
  cc: [],
}];
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });

// In-memory transport only: no workflow, preview, publish or email network calls.
export default function fixture(options = {}) {
  const page = options.context || context;
  const state = {
    role: 'requester', rows: [], steps: singleStep, ...options,
  };
  const calls = [];
  // Like worker#42, successful answers name the site's backend: `state.backend`,
  // 'legacy' by default; null leaves it out, like an older worker.
  const answer = (body, status = 200) => response(status < 400 && state.backend !== null
    ? { ...body, backend: state.backend ?? 'legacy' } : body, status);
  const wait = async (phase) => {
    if (state.hold === phase) await new Promise((resolve) => { state.release = resolve; });
  };
  // One of the separate v2 reads, as the worker answers it; null for another route.
  const read = (route, role) => {
    if (route === '/api/v2/config') {
      return answer({
        config: {
          'publish-workflow-settings': {
            data: [
              { key: 'request.comments.required', value: String(!!state.required) },
              { key: 'request.comments.length', value: '10' },
            ],
          },
        },
      });
    }
    if (route === '/api/v2/approvers') {
      return answer({
        approvers: state.noApprovers ? [] : ['reviewer@example.com'],
        cc: [],
        steps: state.noApprovers ? [] : state.steps,
      });
    }
    if (route === '/api/v2/requests') {
      if (role === 'page') return answer({ requests: structuredClone(state.rows) });
      const own = role === 'requester';
      const allowed = state.role === 'both' || state.role === (own ? 'requester' : 'approver');
      return answer({
        requests: allowed ? structuredClone(state.rows).map((row) => {
          const model = buildStepModel(state.steps, row.step);
          return {
            canApproveNow: true,
            stepInfo: model,
            isFinal: model.current === model.lastStaffed,
            ...row,
          };
        }) : [],
      });
    }
    return null;
  };
  // GET /api/v2/panel (worker#42): the separate reads in one answer. With
  // `state.panel` 'missing' it answers 404, like a worker without the route.
  const together = async () => {
    if (state.panel === 'missing') return response({ error: 'Not found' }, 404);
    const [config, people, requester, approver, pageList] = await Promise.all([
      read('/api/v2/config'),
      read('/api/v2/approvers'),
      read('/api/v2/requests', 'requester'),
      read('/api/v2/requests', 'approver'),
      read('/api/v2/requests', 'page'),
    ].map((resp) => resp.json()));
    return answer({
      config: config.config,
      approvers: people.approvers,
      cc: people.cc,
      steps: people.steps,
      requests: {
        requester: requester.requests, approver: approver.requests, page: pageList.requests,
      },
    });
  };
  const client = createClient({
    beforePreview: options.beforePreview || (async () => ({ ok: true })),
    base: 'https://workflow.example',
    request: async (href, opts = {}) => {
      const url = new URL(href);
      const route = url.pathname;
      const body = opts.body ? JSON.parse(opts.body) : null;
      calls.push({ route, body, role: url.searchParams.get('role') });
      if (!body) {
        await wait('load');
        if (state.loadError) return answer({ error: 'Request lookup failed.' }, state.loadError);
        if (route === '/api/v2/panel') return together();
        const separate = read(route, url.searchParams.get('role'));
        if (separate) return separate;
      }
      if (route === '/api/v2/requests') {
        await wait('request');
        if (state.failRequest) return answer({ error: 'Request notification failed.' }, 503);
        if (!body.resend) state.rows = [{ ...pending, path: page.path, comment: body.comment }];
        return answer({ success: true });
      }
      if (route === '/api/v2/requests/approve') {
        await wait('record');
        if (state.failRecord) {
          if (state.removeOnFailure) state.rows = [];
          if (state.breakLoadOnFailure) state.loadError = 503;
          return answer({ error: 'Approval notification could not be confirmed.' }, 503);
        }
        const row = state.rows[0];
        const model = buildStepModel(state.steps, row?.step);
        if (!row || (body.step !== undefined && body.step !== model.current)) {
          return answer({
            approved: [], notFound: [], unauthorized: [], stale: [page.path],
          });
        }
        const entry = `reviewer@example.com:${model.current}:2026-01-01T12:00:00Z`;
        // Replace rather than mutate: callers share the row objects across tests.
        const updated = { ...row, step: row.step ? `${row.step}, ${entry}` : entry };
        const completed = buildStepModel(state.steps, updated.step).complete;
        state.rows = completed ? [] : [updated];
        return answer({
          approved: [page.path],
          notFound: [],
          unauthorized: [],
          stale: [],
          completed: completed ? [page.path] : [],
          advanced: completed ? [] : [page.path],
        });
      }
      if (['/api/v2/requests/reject', '/api/v2/requests/withdraw'].includes(route)) {
        if (state.failDecision) return answer({ error: 'Request update failed.' }, 503);
        state.rows = [];
        return answer({ success: true });
      }
      throw new Error(`Unexpected fixture route: ${route}`);
    },
    preview: async () => {
      calls.push({ route: 'preview' });
      await wait('preview');
      return response({}, state.failPreview || 200);
    },
    publish: async () => {
      calls.push({ route: 'publish' });
      await wait('publish');
      if (state.unknownPublish) throw new Error('Response lost');
      return response({}, state.failPublish || 200);
    },
  });
  return { client, calls, state };
}
