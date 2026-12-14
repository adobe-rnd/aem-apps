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
import { DOMParser } from 'linkedom';
import { addDnt, removeDnt } from '../../../tools/translation-core/dnt/dnt.js';
import { html2json } from '../../../tools/translation-core/dnt/json2html.js';

const roundTrip = async (json) => {
  const html = await addDnt(JSON.stringify(json), {}, { fileType: 'json', DOMParser });
  return JSON.parse(await removeDnt({ html, ext: 'json', DOMParser }));
};

describe('json round trip', () => {
  it('keeps a single sheet', async () => {
    const json = { ':type': 'sheet', data: [{ title: 'Hello' }] };
    assert.deepEqual(await roundTrip(json), json);
  });

  it('keeps a multi-sheet with one tab', async () => {
    const json = {
      ':type': 'multi-sheet',
      ':names': ['products'],
      products: { data: [{ title: 'Hello' }] },
    };
    assert.deepEqual(await roundTrip(json), json);
  });

  it('keeps a multi-sheet with two tabs', async () => {
    const json = {
      ':type': 'multi-sheet',
      ':names': ['a', 'b'],
      a: { data: [{ title: 'Hello' }] },
      b: { data: [{ title: 'World' }] },
    };
    assert.deepEqual(await roundTrip(json), json);
  });

  it('infers the type from the tab count when the attribute is absent', () => {
    const html = '<html><body top-attrs="{}"><div data-type="sheet" name="default" sheet-attrs="{}"></div></body></html>';
    assert.equal(JSON.parse(html2json(html, DOMParser))[':type'], 'sheet');
  });
});
