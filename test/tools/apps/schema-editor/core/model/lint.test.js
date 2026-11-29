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
import { parseSchema } from '../../../../../../tools/apps/schema-editor/core/model/parse.js';
import {
  lint, countIssues, worstSeverity, issuePointer,
} from '../../../../../../tools/apps/schema-editor/core/model/lint.js';
import { createNode } from '../../../../../../tools/apps/schema-editor/core/model/elements.js';
import { insertNode } from '../../../../../../tools/apps/schema-editor/core/model/commands.js';
import { COMPLETE_EXAMPLE } from './fixtures.js';
import { toDocumentSchema } from '../../../../../../tools/deps/da-sc-sdk/dist/index.js';

const load = (json) => parseSchema(json, { name: 't' });
const wrap = (props, extra = {}) => ({
  type: 'object', title: 'R', properties: props, ...extra,
});
const codes = (issues) => issues.map((i) => i.code);

describe('schema model lint', () => {
  it('R-2: the complete example has no errors or warnings', () => {
    const { error, warning } = countIssues(lint(load(COMPLETE_EXAMPLE)));
    expect({ error, warning }).to.deep.equal({ error: 0, warning: 0 });
  });

  it('includes the SDK\'s issues', () => {
    const issues = lint(load(wrap({ p: { type: 'string', title: 'P', pattern: '(' } })));
    expect(codes(issues)).to.deep.equal(['sdk-invalid-pattern']);
  });

  it('reports empty and duplicate keys on the key field', () => {
    let model = load(wrap({ a: { type: 'string', title: 'A' } }, { required: ['a', 'ghost'] }));
    const node = { ...createNode('text', { title: 'B' }), key: 'a', keyManual: true };
    model = insertNode(model, { parentId: model.root.id, node }).model;
    model.root.children[1].key = 'a';
    let issues = lint(model);
    expect(issues.find((i) => i.code === 'dup-key')).to.include({ field: 'key', severity: 'error' });
    expect(issues.find((i) => i.code === 'required-unknown').severity).to.equal('warning');
    model.root.children[1].key = '';
    issues = lint(model);
    expect(issues.find((i) => i.code === 'empty-key')).to.include({ field: 'key' });
  });

  it('checks defaults with the SDK', () => {
    const issues = lint(load(wrap({
      a: {
        type: 'string', title: 'A', maxLength: 2, default: 'abc',
      },
      b: {
        type: 'string', title: 'B', format: 'date', default: '2024-02-29',
      },
    })));
    expect(issues.map((i) => [i.code, i.schemaPath, i.field])).to.deep.equal([
      ['default-invalid', '/properties/a', 'default'],
    ]);
  });

  it('checks key format and reserved keys', () => {
    const model = load(wrap({ a: { type: 'string', title: 'A' }, b: { type: 'string', title: 'B' } }));
    const [a, b] = model.root.children;
    a.key = 'metadata';
    b.key = '1st';
    expect(lint(model).map((i) => [i.code, i.field])).to.deep.equal([
      ['R10-reserved-key', 'key'], ['R9-invalid-key', 'key'],
    ]);
  });

  it('reports what makes a schema unusable, which the SDK accepts', () => {
    const issues = lint(load(wrap({
      untitled: { type: 'string' },
      empty: { type: 'object', title: 'E', properties: {} },
      choice: { type: 'string', title: 'C', enum: ['x', 'x', ''] },
      none: { type: 'string', title: 'N', enum: [] },
      length: {
        type: 'string', title: 'L', minLength: 5, maxLength: 2,
      },
      count: { type: 'integer', title: 'I', minimum: -1.5 },
      list: {
        type: 'array', title: 'L', minItems: -1, items: { type: 'string', title: 'S' },
      },
    })));
    expect(issues.filter((i) => i.severity === 'error').map((i) => [i.code, i.field]))
      .to.deep.equal([
        ['R4-missing-title', 'title'],
        ['empty-group', undefined],
        ['enum-blank', 'enum'],
        ['enum-duplicate', 'enum'],
        ['enum-empty', 'enum'],
        ['range-length', 'minLength'],
        ['negative-length', 'minItems'],
      ]);
    expect(issues.find((i) => i.code === 'integer-bounds')).to.include({ severity: 'warning', field: 'minimum' });
  });

  it('reports a top level that is not a Group or List, and references outside $defs', () => {
    expect(codes(lint(load({ type: 'string', title: 'R' })))).to.deep.equal(['R11-root-type']);
    const issues = lint(load(wrap({ a: { $ref: '#/properties/b' }, b: { type: 'string', title: 'B' } })));
    expect(issues.map((i) => [i.code, i.severity])).to.deep.equal([['R8-non-defs-ref', 'warning']]);
  });

  it('checks component names, cycles and unused components', () => {
    const card = { type: 'object', title: 'Card', properties: { x: { type: 'string', title: 'X' } } };
    const model = load({
      type: 'object',
      title: 'R',
      properties: { c: { $ref: '#/$defs/Card' } },
      $defs: {
        Card: card,
        Spare: card,
        Loop: { type: 'object', title: 'Loop', properties: { self: { $ref: '#/$defs/Loop' } } },
      },
    });
    expect(lint(model).map((i) => [i.code, i.severity])).to.deep.equal([
      ['ref-cycle', 'error'], ['unused-component', 'info'],
    ]);
    model.defs[0].name = 'a/b';
    expect(lint(model).find((i) => i.defId === model.defs[0].id))
      .to.include({ code: 'invalid-def-name', field: 'name' });
    model.defs[0].name = '';
    expect(lint(model).find((i) => i.defId === model.defs[0].id))
      .to.include({ code: 'empty-def-name', field: 'name' });
    model.defs[0].name = 'Spare';
    expect(lint(model).find((i) => i.defId === model.defs[0].id))
      .to.include({ code: 'dup-def-name', field: 'name' });
  });

  it('hints at keywords with no effect and fields authors cannot fill', () => {
    const issues = lint(load(wrap({
      a: {
        type: 'string', title: 'A', format: 'email', examples: ['x'],
      },
      b: {
        type: 'string', title: 'B', readOnly: true,
      },
      c: { type: 'string', title: 'C', default: 'x' },
      d: { type: 'string', title: 'D', pattern: '^(red|green)$' },
      e: {
        type: 'string', title: 'E', enum: ['ab', 'abcd'], maxLength: 3,
      },
    }, { required: ['b', 'c'] })));
    expect(issues.map((i) => [i.code, i.severity])).to.deep.equal([
      ['unsupported-format', 'warning'],
      ['readonly-required-nodefault', 'warning'],
      ['choice-unusable', 'warning'],
      ['ignored-keyword', 'info'],
      ['required-with-default', 'info'],
      ['pattern-for-closed-set', 'info'],
      ['choice-constraint', 'info'],
    ]);
  });

  it('returns errors first', () => {
    const issues = lint(load(wrap(
      { a: { type: 'string', title: 'A' }, b: { type: 'string', title: 'B', pattern: '(' } },
      { required: ['ghost'] },
    )));
    expect(issues.map((i) => i.severity)).to.deep.equal(['error', 'warning']);
  });
});

describe('issue helpers', () => {
  it('picks the most severe level', () => {
    const of = (...levels) => levels.map((severity) => ({ severity }));
    expect(worstSeverity(of('info', 'warning'))).to.equal('warning');
    expect(worstSeverity(of('warning', 'error', 'info'))).to.equal('error');
    expect(worstSeverity(of('info'))).to.equal('info');
    expect(worstSeverity([])).to.equal(null);
    expect(worstSeverity(undefined)).to.equal(null);
  });

  it('points at the keyword an issue is about, else at its element', () => {
    expect(issuePointer({ schemaPath: '/properties/a', field: 'pattern' })).to.equal('/properties/a/pattern');
    expect(issuePointer({ schemaPath: '/properties/a', field: 'key' })).to.equal('/properties/a');
    expect(issuePointer({ schemaPath: '/properties/a/items' })).to.equal('/properties/a/items');
  });
});

describe('document schema lint (Helix 6)', () => {
  const doc = (mutate = () => {}) => {
    const json = toDocumentSchema({
      name: 'article',
      schema: {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        title: 'Article',
        properties: { headline: { type: 'string', title: 'Headline' } },
      },
    });
    mutate(json);
    return parseSchema(json, { name: 'article', document: true });
  };

  it('accepts the SDK\'s document schema as is', () => {
    expect(lint(doc())).to.deep.equal([]);
  });

  it('asks for a field in an empty data', () => {
    const issues = lint(doc((json) => { json.properties.data.properties = {}; }));
    expect(issues.map((i) => i.message)).to.deep.equal(['Add at least one field to the schema.']);
  });

  it('flags metadata that is not Adobe\'s, or a schema without metadata and data', () => {
    const renamed = doc((json) => { json.properties.metadata.properties.schemaName.enum = ['news']; });
    expect(codes(lint(renamed))).to.include('document-metadata');
    const extra = doc((json) => { json.properties.metadata.properties.author = { type: 'string' }; });
    expect(codes(lint(extra))).to.include('document-metadata');
    const shape = doc((json) => { delete json.properties.metadata; json.required = ['data']; });
    expect(codes(lint(shape))).to.include('document-shape');
  });

  it('flags a schema title that is not the data title', () => {
    const renamed = lint(doc((json) => { json.title = 'Renamed'; }));
    expect(renamed.map(({ code, severity, schemaPath }) => ({ code, severity, schemaPath })))
      .to.deep.equal([{ code: 'document-title', severity: 'error', schemaPath: '' }]);
    expect(renamed[0].message).to.match(/must be the same as the title of "data"/);
    expect(codes(lint(doc((json) => { delete json.title; })))).to.include('document-title');
  });
});
