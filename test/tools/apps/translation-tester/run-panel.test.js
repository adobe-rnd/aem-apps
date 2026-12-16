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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { document } = parseHTML('<html><body></body></html>');
global.document = document;
const { default: createRunPanel } = await import('../../../../tools/apps/translation-tester/run-panel.js');

const noop = () => {};
const idle = { phase: 'idle', stages: [] };

test('a pending credential change blocks Run and Continue', () => {
  const panel = createRunPanel({
    onFolder: noop,
    onGateway: noop,
    onGatewayConnector: noop,
    onRun: noop,
    onContinue: noop,
    onStop: noop,
    onDiscard: noop,
  });
  const find = (root, id) => root.querySelector(`#${id}`);
  const job = { id: 'x', text: 'saved' };
  panel.render(idle, { jobSaved: job, blocked: true });
  assert.equal(find(panel.controls, 'run').disabled, true);
  assert.equal(find(panel.jobNote, 'continue').disabled, true);
  panel.render(idle, { jobSaved: job });
  assert.equal(find(panel.controls, 'run').disabled, false);
  assert.equal(find(panel.jobNote, 'continue').disabled, false);
});
