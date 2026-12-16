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
// The panel's loads, without Lit: its class runs with a stub LitElement (as in
// comparison.test.js), so refresh, act and the tab-return handler run as written.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as workflow from '../../../../tools/plugins/request-for-publish-v2/workflow.js';

const source = await readFile(new URL('../../../../tools/plugins/request-for-publish-v2/panel.js', import.meta.url), 'utf8');
const context = { org: 'example', site: 'website', path: '/drafts/page' };
const pending = {
  path: context.path,
  status: 'pending',
  requester: 'author@example.com',
  created: '2026-01-01T10:00:00Z',
  comment: 'Updated introduction',
  step: '',
  isFinal: true,
  canApproveNow: true,
  stepInfo: { current: 1, lastStaffed: 1 },
};
const loaded = (overrides = {}) => ({
  own: [],
  approvable: [],
  page: [],
  approvers: ['reviewer@example.com'],
  cc: [],
  steps: [{
    index: 1, title: '', description: '', approvers: ['reviewer@example.com'], cc: [],
  }],
  settings: { commentsRequired: false, commentsMinLength: 1 },
  backend: 'legacy',
  ...overrides,
});
const flush = () => new Promise((resolve) => { setImmediate(resolve); });

function panelWith(client) {
  const document = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
  };
  const App = vm.runInNewContext(`${source.slice(source.indexOf('class RequestForPublish'), source.indexOf("customElements.define('request-for-publish'"))}; RequestForPublish`, {
    ...workflow,
    document,
    URLSearchParams,
    window: { location: { search: '' } },
    LitElement: class {},
    html: () => '',
    nothing: '',
  });
  const panel = new App();
  Object.assign(panel, {
    context,
    client,
    updateComplete: Promise.resolve(),
    shadowRoot: { querySelector: () => null },
    style: { setProperty() {} },
    toggleAttribute() {},
  });
  panel._expanded = new Set();
  return { panel, document };
}

// A client whose loads are counted; `answers` are returned in order (the last repeats).
function countingClient(answers, actions = {}) {
  const calls = [];
  let index = 0;
  return {
    calls,
    async load() {
      calls.push('load');
      const answer = answers[Math.min(index, answers.length - 1)];
      index += 1;
      const value = typeof answer === 'function' ? await answer() : answer;
      if (value instanceof Error) throw value;
      return structuredClone(value);
    },
    async withdraw() { calls.push('withdraw'); return actions.withdraw?.() ?? { success: true }; },
    async resend() { calls.push('resend'); return actions.resend?.() ?? { success: true }; },
    async reject() { calls.push('reject'); return actions.reject?.() ?? { success: true }; },
    async approve(page, expected, options) { calls.push(['approve', options]); return { success: true, approved: [page.path] }; },
    async submit() { calls.push('submit'); return { success: true }; },
  };
}
const loads = (c) => c.calls.filter((call) => call === 'load').length;

describe('tab return', () => {
  it('re-reads only when the last load is a minute old', async () => {
    const c = countingClient([loaded()]);
    const { panel } = panelWith(c);
    await panel.refresh();
    assert.equal(loads(c), 1);
    panel._return();
    await flush();
    assert.equal(loads(c), 1, 'a tab return within a minute re-read the page');
    panel._loadedAt = Date.now() - workflow.PANEL_FRESH_MS;
    panel._return();
    await flush();
    assert.equal(loads(c), 2, 'a tab return after a minute did not re-read the page');
  });

  it('keeps skipping while busy or confirming, and re-reads after a failed load', async () => {
    const c = countingClient([new Error('down'), loaded()]);
    const { panel } = panelWith(c);
    await panel.refresh();
    assert.ok(panel._error);
    panel._return();
    await flush();
    assert.equal(loads(c), 2, 'a failed load is not fresh');
    panel._loadedAt = 0;
    panel._busy = 'Working…';
    panel._return();
    panel._busy = undefined;
    panel._confirmation = 'withdraw';
    panel._return();
    await flush();
    assert.equal(loads(c), 2);
  });
});

describe('background re-read', () => {
  it('keeps the loaded view usable, but not the first load', async () => {
    let release;
    const later = () => new Promise((resolve) => { release = () => resolve(loaded()); });
    const c = countingClient([loaded(), later]);
    const { panel } = panelWith(c);
    const first = panel.refresh();
    assert.equal(panel.disabled, true, 'the first load must disable actions');
    await first;
    const again = panel.refresh({ force: true });
    assert.equal(panel.disabled, false, 'a background re-read disabled actions');
    await flush();
    release();
    await again;
    assert.equal(panel.disabled, false);
  });

  it('forces the Refresh button past the cache', () => {
    assert.match(source, /class="quiet refresh"[^>]*@click=\$\{\(\) => this\.refresh\(\{ force: true \}\)\}/);
  });
});

describe('settled actions', () => {
  const requester = () => loaded({ own: [pending], page: [pending] });
  // Flush until the client has seen `count` calls (the re-read after an action starts late).
  const until = async (c, count) => {
    // eslint-disable-next-line no-await-in-loop
    for (let i = 0; i < 20 && c.calls.length < count; i += 1) await flush();
  };

  it('shows a withdraw at once, then re-reads the page once in the background', async () => {
    let release;
    const c = countingClient([requester(), () => new Promise((resolve) => { release = resolve; })]);
    const { panel } = panelWith(c);
    await panel.refresh();
    const acting = panel.act('withdraw');
    await until(c, 3);
    assert.deepEqual(c.calls, ['load', 'withdraw', 'load']);
    assert.equal(panel.state.view, 'request', 'the withdraw waited for the re-read');
    assert.equal(panel.disabled, false, 'the re-read disabled the actions');
    assert.equal(panel._revalidating, true);
    release(loaded());
    await acting;
    assert.equal(panel.state.view, 'request');
    assert.equal(panel._notice.type, 'success');
    assert.equal(panel._busy, undefined);
    assert.equal(panel._revalidating, false);
  });

  it('shows a reject at once and keeps a resend, each with one re-read', async () => {
    const approvable = loaded({ approvable: [pending], page: [pending] });
    const rejecting = countingClient([approvable, loaded()]);
    const { panel: approver } = panelWith(rejecting);
    await approver.refresh();
    approver._reason = 'Not ready';
    await approver.act('reject');
    assert.deepEqual(rejecting.calls, ['load', 'reject', 'load']);
    assert.equal(approver.state.view, 'request');

    const resending = countingClient([requester()]);
    const { panel: author } = panelWith(resending);
    await author.refresh();
    await author.act('resend');
    assert.deepEqual(resending.calls, ['load', 'resend', 'load']);
    assert.equal(author.state.view, 'requester');
  });

  it('applies the re-read after an action, even when it still shows the request', async () => {
    const c = countingClient([requester()]);
    const { panel } = panelWith(c);
    await panel.refresh();
    await panel.act('withdraw');
    assert.deepEqual(c.calls, ['load', 'withdraw', 'load']);
    assert.equal(panel.state.view, 'requester', 'the answer read after the withdraw was not applied');
  });

  it('re-reads after an email failure or an error, without the instant update', async () => {
    const emailed = countingClient([requester(), loaded()], { withdraw: () => ({ success: true, emailErrors: ['bounce'] }) });
    const { panel: one } = panelWith(emailed);
    await one.refresh();
    await one.act('withdraw');
    assert.deepEqual(emailed.calls, ['load', 'withdraw', 'load']);
    assert.equal(one._notice.type, 'info');

    const failing = countingClient([requester()], { resend: () => { throw new Error('changed'); } });
    const { panel: two } = panelWith(failing);
    await two.refresh();
    await two.act('resend');
    assert.deepEqual(failing.calls, ['load', 'resend', 'load']);
    assert.equal(two._notice.type, 'error');
  });

  it('still re-reads after an approval, which the client revalidated first', async () => {
    const c = countingClient([loaded({ approvable: [pending], page: [pending] }), loaded()]);
    const { panel } = panelWith(c);
    await panel.refresh();
    await panel.act('approve');
    // The options object comes from the panel's realm: compare its JSON.
    assert.equal(JSON.stringify(c.calls), JSON.stringify(['load', ['approve', { step: 1, final: true }], 'load']));
  });

  it('never applies a read that started before the action', async () => {
    let release;
    const c = countingClient([
      requester(),
      () => new Promise((resolve) => { release = () => resolve(requester()); }),
      loaded(),
    ]);
    const { panel } = panelWith(c);
    await panel.refresh();
    const before = panel.refresh({ force: true });
    await until(c, 2);
    await panel.act('withdraw');
    assert.deepEqual(c.calls, ['load', 'load', 'withdraw', 'load']);
    release();
    await before;
    assert.equal(panel.state.view, 'request', 'a read from before the withdraw brought the request back');
    assert.equal(panel.disabled, false);
  });
});

describe('loader', () => {
  it('uses the loader made for its client, else one without a cache', async () => {
    const c = countingClient([loaded()]);
    const { panel } = panelWith(c);
    const used = [];
    panel.loader = {
      client: c,
      load: async (page, options) => {
        used.push(options);
        return { data: loaded(), at: Date.now() };
      },
      invalidate: async () => {},
    };
    await panel.refresh({ force: true });
    // The options object comes from the panel's realm: compare its JSON.
    assert.equal(JSON.stringify(used), JSON.stringify([{ force: true }]));
    assert.equal(loads(c), 0);
    const other = countingClient([loaded()]);
    panel.client = other;
    await panel.refresh();
    assert.equal(loads(other), 1);
    assert.equal(used.length, 1);
  });
});
