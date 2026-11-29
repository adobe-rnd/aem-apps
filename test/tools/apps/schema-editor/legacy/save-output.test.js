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
// The output of a legacy (DA) site, recorded before the Helix 6 JSON work (C1, C7): a save
// must keep writing these bytes, to this path, with this Content-Type.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createDaApi } from '../../../../../tools/apps/schema-editor/adapters/da-api.js';
import { createDaSource } from '../../../../../tools/apps/schema-editor/adapters/da-source.js';
import { createSchemaRepository } from '../../../../../tools/apps/schema-editor/adapters/schemas.js';
import { createFakeSdk, status } from '../adapters/helpers/fake-sdk.js';

const fixture = (file) => readFile(new URL(`./fixtures/${file}`, import.meta.url), 'utf8');
const SITE = { org: 'acme', site: 'web' };

async function setup() {
  const recorded = JSON.parse(await fixture('product.save.json'));
  const fake = createFakeSdk({
    ping: status(404),
    routes: {
      [`${recorded.method} ${recorded.url}`]: status(201),
      [`GET ${recorded.url}`]: async () => new Response(await fixture('product.html')),
    },
  });
  const repository = createSchemaRepository(createDaSource(createDaApi(fake.sdk)));
  return { ...fake, recorded, repository };
}

describe('legacy schema output', () => {
  it('saves a schema as the recorded document, path and Content-Type', async () => {
    const { repository, requests, recorded } = await setup();
    const json = JSON.parse(await fixture('product.schema.json'));
    assert.deepEqual(await repository.save({ ...SITE, name: 'product', json }), { ok: true });
    const [request] = requests();
    assert.equal(`${request.method} ${request.url}`, `${recorded.method} ${recorded.url}`);
    assert.ok(request.url.endsWith(`/source${recorded.path}`));
    const data = request.opts.body.get('data');
    assert.equal(data.type, recorded.contentType);
    assert.equal(await data.text(), await fixture('product.html'));
  });

  it('reads the recorded document back as the schema', async () => {
    const { repository } = await setup();
    const { json } = await repository.read({ ...SITE, name: 'product' });
    assert.deepEqual(json, JSON.parse(await fixture('product.schema.json')));
  });
});
