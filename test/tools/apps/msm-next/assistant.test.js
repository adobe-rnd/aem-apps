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
import {
  assistantPrompt, sendToChat, structureJobOf,
} from '../../../../tools/apps/msm-next/data/assistant.js';

describe('assistant', () => {
  it('points the prompt at the job and the result file', () => {
    const text = assistantPrompt({
      org: 'o', site: 's', path: '/omnichannel/email/index.html', jobId: 'j1',
    });
    assert.match(text, /structure-content skill/);
    assert.match(text, / \/\.da\/loc\/jobs\/j1\.json/);
    assert.match(text, / \/\.da\/loc\/jobs\/j1-result\.json/);
  });

  it('only reads structure jobs', () => {
    const job = { kind: 'structure', jobId: 'j1' };
    assert.equal(structureJobOf({ chain: [{ info: { job } }] }), job);
    assert.equal(structureJobOf({ chain: [{ info: { job: { jobId: 'x' } } }] }), null);
  });

  it('sends through the host chat, else copies the prompt', async () => {
    const sent = [];
    assert.equal(await sendToChat({ setPrompt: (text) => sent.push(text) }, 'hi'), 'sent');
    assert.deepEqual(sent, ['hi']);
    const copied = [];
    const clipboard = { writeText: async (text) => copied.push(text) };
    assert.equal(await sendToChat({}, 'hi', { clipboard }), 'copied');
    assert.deepEqual(copied, ['hi']);
  });
});
