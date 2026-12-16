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
/* global globalThis */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRum } from '../../../../../tools/apps/schema-editor/adapters/rum.js';
import { stubSampleRum } from './helpers/fake-rum.js';

describe('createRum', () => {
  afterEach(() => { delete globalThis.window; });

  it('sends each checkpoint and target one time, with its source', () => {
    const sent = stubSampleRum();
    const rum = createRum('schema-editor');
    rum('sc-legacy-backend', '/acme/web');
    rum('sc-legacy-backend', '/acme/web');
    rum('sc-legacy-backend', '/acme/blog');
    rum('sc-other', '/acme/web');
    assert.deepEqual(sent, [
      ['sc-legacy-backend', { source: 'schema-editor', target: '/acme/web' }],
      ['sc-legacy-backend', { source: 'schema-editor', target: '/acme/blog' }],
      ['sc-other', { source: 'schema-editor', target: '/acme/web' }],
    ]);
  });

  it('sends each time with once: false', () => {
    const sent = stubSampleRum();
    const rum = createRum('schema-editor');
    rum('sc-schema-save', '/acme/web', { once: false });
    rum('sc-schema-save', '/acme/web', { once: false });
    assert.equal(sent.length, 2);
  });

  it('sends nothing, and doesn\'t fail, without RUM or when RUM fails', () => {
    assert.doesNotThrow(() => createRum('schema-editor')('sc-legacy-backend', '/acme/web'));
    globalThis.window = { hlx: { rum: { sampleRUM: () => { throw new Error('rum'); } } } };
    assert.doesNotThrow(() => createRum('schema-editor')('sc-legacy-backend', '/acme/web'));
  });
});
