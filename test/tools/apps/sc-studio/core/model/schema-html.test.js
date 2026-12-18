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
import test from 'node:test';
import assert from 'node:assert/strict';
import { codeBlockText } from '../../../../../../tools/apps/sc-studio/core/model/schema-html.js';

test('codeBlockText: the JSON in the document\'s code block, entities decoded', () => {
  const html = '<body><main><div><pre><code>{"title":"Q&amp;A &lt;b&gt; \\&quot;x\\&quot; &#39;y&#x27;"}</code></pre></div></main></body>';
  assert.deepEqual(JSON.parse(codeBlockText(html)), { title: 'Q&A <b> "x" \'y\'' });
});

test('codeBlockText: markup inside the block is dropped, as textContent drops it', () => {
  assert.equal(codeBlockText('<pre><code class="json">{"a":<span>1</span>}</code></pre>'), '{"a":1}');
});

test('codeBlockText: no block is an empty string; a code point out of range stays as written', () => {
  assert.equal(codeBlockText('<main><p>No schema</p></main>'), '');
  assert.equal(codeBlockText(undefined), '');
  assert.equal(codeBlockText('<code>&#x110000;</code>'), '&#x110000;');
});
