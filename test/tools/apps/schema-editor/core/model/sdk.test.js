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
import { expect } from '../../expect.js';
import {
  checkValue, schemaIssues, testPattern,
} from '../../../../../../tools/apps/schema-editor/core/model/sdk.js';
import { parseSchema } from '../../../../../../tools/apps/schema-editor/core/model/parse.js';
import { createNode } from '../../../../../../tools/apps/schema-editor/core/model/elements.js';

describe('schema model SDK bridge', () => {
  it('maps the SDK\'s schema issues to the nearest node of their schema path', () => {
    const model = parseSchema({
      type: 'object',
      title: 'R',
      properties: {
        group: {
          type: 'object',
          title: 'G',
          properties: { p: { type: 'string', title: 'P', pattern: '(' } },
        },
        ext: { $ref: 'https://example.com/x' },
      },
    }, { name: 't' });
    const [group, ext] = model.root.children;
    const issues = schemaIssues(model);
    expect(issues.map((i) => [i.code, i.nodeId])).to.deep.equal([
      ['sdk-invalid-pattern', group.children[0].id],
      ['sdk-external-ref', ext.id],
    ]);
    expect(issues[0]).to.include({ severity: 'error', field: 'pattern' });
    expect(issues.map((i) => i.message)).to.deep.equal([
      'The pattern is not a valid regular expression.',
      'It uses a definition from outside this schema, which is not supported.',
    ]);
    expect(schemaIssues(parseSchema({ type: 'object', properties: {} }))).to.deep.equal([]);
  });

  it('checks a value with the SDK, naming the property of a shared field', () => {
    expect(checkValue({ kind: 'string', variant: 'date' }, '2026-02-30')).to.be.a('string');
    expect(checkValue({ kind: 'string', variant: 'date' }, '2024-02-29')).to.equal(null);
    expect(checkValue({ kind: 'number', maximum: 3 }, 5)).to.be.a('string');
    const image = createNode('image');
    expect(checkValue(image, { src: './media_a.png' })).to.equal(null);
    expect(checkValue(image, { src: 5 })).to.match(/^Source: /);
    expect(checkValue({ ...image, requiredProperties: ['alt'] }, { src: './media_a.png' }))
      .to.match(/^Alt text: /);
  });

  it('tries a pattern with the SDK', () => {
    expect(testPattern('', 'x').state).to.equal('empty');
    expect(testPattern('(', 'x').state).to.equal('invalid');
    expect(testPattern('^a', '').state).to.equal('empty');
    expect(testPattern('^a', 'abc').state).to.equal('match');
    expect(testPattern('^a', 'b').state).to.equal('nomatch');
  });
});
