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

const previewOrigin = 'https://main--website--example.aem.page';
const liveHost = 'main--website--example.aem.live';
const request = { path: '/path/to/page/index', requester: 'author@example.com' };
const preview = `${previewOrigin}/path/to/page/`;

function inbox(version, overrides = {}) {
  const name = `publish-requests-inbox${version === 'v2' ? '-v2' : ''}`;
  const source = readFileSync(new URL(`../../../../tools/apps/${name}/${name}.js`, import.meta.url), 'utf8');
  const appSource = source.slice(source.indexOf('class PublishRequestsApp'), source.indexOf("customElements.define('publish-requests-app'"));
  // Run the actual inbox class without loading the external browser SDK or Lit.
  const App = vm.runInNewContext(`${appSource}; PublishRequestsApp`, {
    LitElement: class {},
    html: (strings, ...values) => strings.reduce((text, part, index) => `${text}${part}${values[index] ?? ''}`, ''),
    nothing: '',
    URL,
    URLSearchParams,
    window: { location: { search: '' } },
    checkPublishRequest: async (org, site, path) => ({ path }),
    ...overrides,
  });
  return Object.assign(new App(), { _org: 'example', _site: 'website', _liveHost: liveHost });
}

['v1', 'v2'].forEach((version) => {
  describe(`${version} inbox page links`, () => {
    it('links nested and root index requests to their directory URLs in My Requests', () => {
      const app = inbox(version);
      assert.ok(app.renderMyRequestItem(request).includes(`href="${preview}"`));
      assert.ok(app.renderMyRequestItem({ path: '/index' }).includes(`href="${previewOrigin}/"`));
    });

    it('leaves non-index paths unchanged', () => {
      const app = inbox(version);
      ['/path/to/page', '/path/to/my-index', '/index/archive'].forEach((path) => {
        assert.ok(app.renderMyRequestItem({ path }).includes(`href="${previewOrigin}${path}"`));
      });
    });

    it('renders the canonical preview after opening Review without changing the request path', async () => {
      const app = inbox(version, {
        checkPublishRequest: async (org, site, path) => {
          assert.equal(path, request.path);
          return request;
        },
      });
      let params;
      app.updateUrl = (value) => { params = value; };
      await app.handleInlineReview(request);
      assert.equal(params.path, request.path);
      assert.ok(app.renderReview().includes(`href="${preview}"`));
    });

    it('uses the directory URL for published index content too', () => {
      const app = inbox(version);
      app._path = request.path;
      assert.equal(app.liveUrl, `https://${liveHost}/path/to/page/`);
    });
  });
});

describe('v1 inbox preview parameters', () => {
  it('puts the canonical preview URL in the Review link and preserves the lookup path', () => {
    const params = new URL(inbox('v1').getReviewUrl(request)).searchParams;
    assert.equal(params.get('path'), request.path);
    assert.equal(params.get('preview'), preview);
  });

  it('corrects older Review links without replacing a custom preview URL', async () => {
    const customPreview = 'https://preview.example.com/path/to/page';
    const setup = async (url) => {
      const search = new URLSearchParams({
        org: 'example', site: 'website', path: request.path, preview: url,
      });
      const app = inbox('v1', {
        window: { location: { search } },
        getUserEmail: async () => 'reviewer@example.com',
        sampleRUM: () => {},
      });
      app.loadSite = async () => {};
      await app.init();
      return app._previewUrl;
    };
    assert.equal(await setup(preview.slice(0, -1)), preview);
    assert.equal(await setup(customPreview), customPreview);
  });
});
