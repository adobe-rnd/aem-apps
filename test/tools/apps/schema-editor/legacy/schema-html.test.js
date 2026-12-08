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
// LEGACY(step 1): tests of the legacy backend; retirement step 1 deletes them.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '../expect.js';
import {
  htmlFormat, wrapSchemaHtml, unwrapSchemaHtml,
} from '../../../../../tools/apps/schema-editor/adapters/legacy/schema-html.js';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createDaSource } from '../../../../../tools/apps/schema-editor/adapters/da-source.js';
import { createSchemaRepository } from '../../../../../tools/apps/schema-editor/adapters/schemas.js';
import { createDaAdmin } from '../../../../../tools/apps/schema-editor/adapters/legacy/da-admin.js';
import { createFakeSdk, json, status } from '../adapters/helpers/fake-sdk.js';

describe('.html schema documents', () => {
  it('round-trips JSON with markup characters', () => {
    const value = { title: 'A <b> & "c"', pattern: '^<a>$' };
    const html = wrapSchemaHtml(value);
    expect(html).to.contain('<pre><code>');
    expect(html).to.not.contain('<b>');
    const raw = JSON.stringify(value, null, 2);
    expect(unwrapSchemaHtml(html)).to.deep.equal({ json: value, raw });
  });

  it('reads the code block of documents saved by DA', () => {
    const html = '<body><main><div><pre><code class="language-json">{&#x22;a&#x22;: &#34;&lt;1&gt;&#34;}</code></pre></div></main></body>';
    expect(unwrapSchemaHtml(html).json).to.deep.equal({ a: '<1>' });
  });

  it('keeps a character reference beyond Unicode as written', () => {
    const html = '<code>{"a": "&#x110000;&#65;"}</code>';
    expect(unwrapSchemaHtml(html).json).to.deep.equal({ a: '&#x110000;A' });
  });

  it('reports missing, invalid and non-object JSON', () => {
    expect(unwrapSchemaHtml('<body></body>').error).to.contain('no JSON');
    expect(unwrapSchemaHtml(undefined).error).to.contain('no JSON');
    const invalid = unwrapSchemaHtml('<code>{ nope</code>');
    expect(invalid).to.include({ raw: '{ nope' });
    expect(invalid.error).to.contain('not valid JSON');
    expect(unwrapSchemaHtml('<code>[1]</code>').error).to.contain('not a JSON object');
  });
});

describe('the schema repository of a DA site', () => {
  const DA = 'https://admin.da.live';
  const SCHEMAS = '/acme/web/.da/forms/schemas';
  const SITE = { org: 'acme', site: 'web' };
  const ARTICLE = { type: 'object', title: 'Article', properties: {} };

  function setup(options) {
    const fake = createFakeSdk(options);
    const source = createDaSource(createDaApi(fake.sdk).request, createDaAdmin(fake.sdk));
    return { ...fake, repository: createSchemaRepository(source, htmlFormat) };
  }

  it('lists the .html schema documents', async () => {
    const { repository } = setup({
      routes: {
        [`GET ${DA}/list${SCHEMAS}`]: json([
          {
            name: 'article', ext: 'html', path: `${SCHEMAS}/article.html`, lastModified: 5,
          },
          { name: 'notes', ext: 'json', path: `${SCHEMAS}/notes.json` },
          { name: 'drafts', path: `${SCHEMAS}/drafts` },
        ]),
      },
    });
    assert.deepEqual(await repository.list(SITE), { items: [{ name: 'article', lastModified: 5 }] });
  });

  it('flags a site that DA lists as missing or empty', async () => {
    assert.deepEqual(await setup().repository.list(SITE), { items: [], siteMissing: true });
    const emptyFolder = setup({ routes: { [`GET ${DA}/list${SCHEMAS}`]: json([]) } });
    assert.deepEqual(await emptyFolder.repository.list(SITE), { items: [], siteMissing: true });
  });

  it('reads, saves and removes a schema document', async () => {
    const { repository, requests } = setup({
      routes: {
        [`GET ${DA}/source${SCHEMAS}/article.html`]: () => new Response(wrapSchemaHtml(ARTICLE)),
        [`POST ${DA}/source${SCHEMAS}/article.html`]: status(201),
        [`DELETE ${DA}/source${SCHEMAS}/article.html`]: status(204),
      },
    });
    assert.deepEqual((await repository.read({ ...SITE, name: 'article' })).json, ARTICLE);
    assert.deepEqual(await repository.save({ ...SITE, name: 'article', json: ARTICLE }), { ok: true });
    assert.equal(await requests()[1].opts.body.get('data').text(), wrapSchemaHtml(ARTICLE));
    assert.deepEqual(await repository.remove({ ...SITE, name: 'article' }), { ok: true });
  });
});
