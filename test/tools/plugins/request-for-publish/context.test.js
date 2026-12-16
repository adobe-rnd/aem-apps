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
import * as daFolder from '../../../../tools/shared/da-folder.js';

const source = readFileSync(new URL('../../../../tools/plugins/request-for-publish/request-for-publish.js', import.meta.url), 'utf8');
const entrySource = source.slice(source.indexOf('function getContextOrgSite('))
  .replace('(async function initAsDialog()', 'const dialogReady = (async function initAsDialog()')
  .replace('export default async function init(', 'async function init(');

async function fixture(mode, context, {
  config, window = {}, preview = { success: true }, existing = async () => null,
} = {}) {
  const calls = [];
  const errors = [];
  const components = [];
  let Component;
  const body = { append: (cmp) => components.push(cmp), textContent: '' };
  const token = 'sdk-token';
  const entry = vm.runInNewContext(`${entrySource}; ({ init, dialogReady })`, {
    DA_SDK: Promise.resolve({ context, token }),
    LitElement: class {
      constructor() {
        this.shadowRoot = { querySelector: () => null };
      }
    },
    customElements: { define: (name, constructor) => { Component = constructor; } },
    document: {
      body: mode === 'dialog' ? body : null,
      createElement: () => new Component(),
    },
    window,
    html: (strings, ...values) => strings.reduce((text, part, index) => `${text}${part}${values[index] ?? ''}`, ''),
    nothing: '',
    console: { log: () => {}, error: (...args) => errors.push(args) },
    URLSearchParams,
    getUserEmail: async () => 'author@example.com',
    resolveWorkflowConfig: async (...args) => {
      calls.push({ action: 'config', args });
      return config || { approvers: ['approver@example.com'] };
    },
    checkExistingRequest: async (...args) => {
      calls.push({ action: 'existing', args });
      return existing(...args);
    },
    previewContent: async (...args) => {
      calls.push({ action: 'preview', args });
      return typeof preview === 'function' ? preview(...args) : preview;
    },
    submitPublishRequest: async (...args) => {
      calls.push({ action: 'submit', args });
      return { success: true };
    },
    sampleRUM: () => {},
    isDaFolderPath: daFolder.isDaFolderPath,
    DA_FOLDER_REFUSAL: daFolder.DA_FOLDER_REFUSAL,
  });
  await entry.dialogReady;
  if (mode === 'panel') {
    const plugin = await entry.init({ context, token });
    plugin.panel.render(body);
  }
  return {
    component: components[0], calls, errors, body,
  };
}

['dialog', 'panel'].forEach((mode) => {
  describe(`${mode} SDK context`, () => {
    it('normalizes .html before lookups, preview, diff and request submission', async () => {
      const context = {
        org: 'example', site: 'website', path: '/news/article.html', view: 'edit', ref: 'main',
      };
      const { component, calls, errors } = await fixture(mode, context);
      assert.equal(component.context.path, '/news/article');
      assert.equal(component.context.view, 'edit');
      assert.equal(component.context.ref, 'main');
      assert.equal(context.path, '/news/article.html');
      await component.init();
      await component.handleSubmit();
      assert.equal(calls.find((call) => call.action === 'config').args[0], '/news/article');
      assert.equal(calls.find((call) => call.action === 'existing').args[2], '/news/article');
      assert.equal(calls.find((call) => call.action === 'preview').args[2], '/news/article');
      assert.equal(new URL(component.diffUrl).searchParams.get('path'), '/news/article');
      const [request, token] = calls.find((call) => call.action === 'submit').args;
      assert.equal(request.path, '/news/article');
      assert.equal(request.previewUrl, 'https://main--website--example.aem.page/news/article');
      assert.equal(token, 'sdk-token');
      assert.equal(errors.length, 0);
    });

    it('preserves extensionless paths and supports both site and repo context', async () => {
      await Promise.all([{ repo: 'website' }, { site: 'website', repo: 'legacy' }].map(async (fields) => {
        const { component } = await fixture(mode, {
          org: 'example', ...fields, path: '/news/article',
        });
        assert.equal(component.context.site, 'website');
        assert.equal(component.contentPath, '/news/article');
        assert.equal(component.previewUrl, 'https://main--website--example.aem.page/news/article');
      }));
    });

    it('keeps normalized index paths for Admin and maps preview links as before', async () => {
      await Promise.all([
        ['/index.html', '/index', ''],
        ['/news/index.html', '/news/index', '/news'],
      ].map(async ([path, contentPath, previewPath]) => {
        const { component, calls } = await fixture(mode, {
          org: 'example', site: 'website', path,
        });
        await component.init();
        await component.handleSubmit();
        assert.equal(calls.find((call) => call.action === 'preview').args[2], contentPath);
        assert.equal(calls.find((call) => call.action === 'submit').args[0].path, contentPath);
        assert.equal(component.previewUrl, `https://main--website--example.aem.page${previewPath}`);
      }));
    });

    it('preserves non-HTML file extensions', async () => {
      const { component } = await fixture(mode, {
        org: 'example', site: 'website', path: '/docs/brochure.pdf',
      });
      assert.equal(component.contentPath, '/docs/brochure.pdf');
    });
  });
});

describe('setup link', () => {
  const SETUP = 'https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup';
  const page = { search: '?org=x&site=y&ref=local&env=ci' };

  it('is the plain setup app URL with only org and site, even when the page has ref and env', async () => {
    const { component } = await fixture('dialog', {
      org: 'example', site: 'website', path: '/news/article.html',
    }, { window: { location: page } });
    assert.equal(component.setupUrl, `${SETUP}?org=example&site=website`);
    const encoded = await fixture('dialog', { org: 'my org', repo: 'a&b', path: '/index' }, { window: { location: page } });
    assert.equal(encoded.component.setupUrl, `${SETUP}?org=my%20org&site=a%26b`);
  });

  [
    ['unregistered', 'Site Not Registered', /isn't registered for the publish workflow/],
    ['no-config', 'Setup Incomplete', /has no approver rules/],
  ].forEach(([gap, heading, reason]) => {
    it(`shows the setup link for ${gap} sites without loading requests`, async () => {
      const config = {
        approvers: [], cc: [], source: gap, error: 'Not set up',
      };
      const { component, calls } = await fixture('dialog', {
        org: 'example', site: 'website', path: '/index',
      }, { config, window: { location: page } });
      await component.init();
      assert.equal(calls.some((call) => call.action === 'existing'), false);
      const rendered = component.render();
      assert.ok(rendered.includes(`href=${SETUP}?org=example&site=website target="_blank" rel="noopener"`));
      assert.ok(rendered.includes(heading));
      assert.match(rendered, reason);
    });
  });

  it('shows an error without the setup link when the worker cannot say', async () => {
    const { component } = await fixture('dialog', {
      org: 'example', site: 'website', path: '/index',
    }, {
      config: {
        approvers: [], cc: [], source: 'error', error: 'Could not load (503).',
      },
    });
    await component.init();
    assert.match(component.render(), /Could not load \(503\)\./);
    assert.equal(component.render().includes('publish-requests-setup'), false);
  });
});

// On Helix 6 a failed preview stops the request: approvers would review a stale
// page. Legacy sites send it anyway, as before. The plugin passes the user's
// token so the preview can ask the worker where the site is.
describe('submitting', () => {
  const context = { org: 'example', site: 'website', path: '/news/article.html' };
  const message = (component) => [component._message?.type, component._message?.text];

  it('sends the user\'s token with the preview', async () => {
    const { component, calls } = await fixture('dialog', context);
    await component.init();
    await component.handleSubmit();
    assert.equal(calls.find((call) => call.action === 'preview').args[3], 'sdk-token');
  });

  it('stops on a failed Helix 6 preview: says why and sends no request', async () => {
    const { component, calls } = await fixture('dialog', context, {
      preview: { success: false, error: 'Preview failed (503)', backend: 'hlx6' },
    });
    await component.init();
    await component.handleSubmit();
    assert.equal(calls.some((call) => call.action === 'submit'), false);
    assert.deepEqual(message(component), ['error', 'Preview failed (503). The request was not sent.']);
    assert.equal(component._isSubmitting, false);
    assert.equal(component._submitPhase, '');
    assert.equal(component._submitted, false);
  });

  it('still sends the request after a failed legacy preview, as before', async () => {
    const { component, calls } = await fixture('dialog', context, {
      preview: { success: false, error: 'Preview failed (503)', backend: 'legacy' },
    });
    await component.init();
    await component.handleSubmit();
    assert.equal(calls.some((call) => call.action === 'submit'), true);
    assert.equal(component._submitted, true);
  });

  it('says plainly that a busy Helix 6 site stopped the request', async () => {
    const { component, calls } = await fixture('dialog', context, {
      preview: {
        success: false, busy: true, error: 'The site is busy right now. Try again in about a minute.', backend: 'hlx6',
      },
    });
    await component.init();
    await component.handleSubmit();
    assert.equal(calls.some((call) => call.action === 'submit'), false);
    assert.deepEqual(message(component), ['error', 'The request was not sent. The site is busy right now. Try again in about a minute.']);
  });

  it('shows that it waits while the site is busy', async () => {
    const labels = [];
    const seen = {};
    const { component } = await fixture('dialog', context, {
      preview: (org, site, path, token, { onWait }) => {
        onWait(60000);
        labels.push(seen.component._submitButtonLabel);
        onWait(0);
        labels.push(seen.component._submitButtonLabel);
        return { success: true, backend: 'hlx6' };
      },
    });
    seen.component = component;
    await component.init();
    await component.handleSubmit();
    assert.deepEqual(labels, ['Site is busy, waiting...', 'Previewing content...']);
    assert.equal(component._submitted, true);
  });

  it("shows the worker's busy message when it can't check for a pending request", async () => {
    const busy = 'The site is busy right now. Try again in about a minute.';
    const { component } = await fixture('dialog', context, {
      existing: async () => { throw new Error(busy); },
    });
    await component.init();
    assert.deepEqual(message(component), ['error', busy]);
    assert.equal(component._isLoading, false);
  });

  it('refuses a page in a .da folder before previewing or sending', async () => {
    const { component, calls } = await fixture('dialog', { ...context, path: '/.da/notes.html' });
    await component.init();
    await component.handleSubmit();
    assert.equal(calls.some((call) => ['preview', 'submit'].includes(call.action)), false);
    assert.deepEqual(message(component), ['error', daFolder.DA_FOLDER_REFUSAL]);
    assert.equal(component._isSubmitting, false);
  });
});
