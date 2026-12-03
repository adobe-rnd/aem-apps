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
  assetFields, cardIcon, compactChips, constraintChips, kindLabel, unsupportedReason,
} from '../../../../../../tools/apps/schema-editor/ui/author/card-info.js';

describe('unsupported parts', () => {
  it('explain why in plain words, never with a rule code', () => {
    const root = { kind: 'unsupported', reason: 'R11-root-type' };
    expect(kindLabel({}, root)).to.equal('Unsupported');
    expect(unsupportedReason(root)).to.equal('The top level of a schema must be a Group or a List.');
    expect(unsupportedReason({ kind: 'unsupported', reason: 'something-new' }))
      .to.equal('Its definition is not one the editor supports.');
  });
});

describe('card icon', () => {
  it('leads every card with its type icon', () => {
    expect(cardIcon({ kind: 'object' })).to.equal('group');
    expect(cardIcon({ kind: 'array' })).to.equal('list');
    expect(cardIcon({ kind: 'string', variant: 'date' })).to.equal('calendar');
    expect(cardIcon({ kind: 'boolean' })).to.equal('boolean');
    expect(cardIcon({ kind: 'ref' })).to.equal('component');
    expect(cardIcon({ kind: 'unsupported' })).to.equal('alert');
  });

  it('opens a component with the component icon', () => {
    expect(cardIcon({ kind: 'object' }, { def: { id: 'd' } })).to.equal('component');
    expect(cardIcon({ kind: 'string', variant: 'text' }, { def: { id: 'd' } })).to.equal('component');
  });
});

describe('constraint chips', () => {
  it('marks a default without previewing its value', () => {
    expect(constraintChips({ kind: 'string', default: 'Short' })).to.deep.equal(['Default']);
    expect(constraintChips({ kind: 'boolean', default: false })).to.deep.equal(['Default']);
  });

  it('uses the singular for one', () => {
    expect(constraintChips({ kind: 'array', minItems: 1 })).to.deep.equal(['≥ 1 item']);
    expect(constraintChips({ kind: 'array', minItems: 1, maxItems: 1 })).to.deep.equal(['1 item']);
    expect(constraintChips({ kind: 'array', minItems: 1, maxItems: 3 })).to.deep.equal(['1–3 items']);
    expect(constraintChips({ kind: 'string', maxLength: 1 })).to.deep.equal(['≤ 1 char']);
    expect(constraintChips({ kind: 'string', maxLength: 80 })).to.deep.equal(['≤ 80 chars']);
  });
});

describe('compact chips', () => {
  it('keeps Required and Read-only and counts the other rules', () => {
    const node = {
      kind: 'string', required: true, readOnly: true, maxLength: 80, pattern: '^a',
    };
    expect(compactChips(node)).to.deep.equal(['Required', 'Read-only', '+2']);
  });

  it('only counts when there is nothing to keep', () => {
    expect(compactChips({ kind: 'number', minimum: 0, default: 1 })).to.deep.equal(['+2']);
  });

  it('is empty without chips', () => {
    expect(compactChips({ kind: 'boolean' })).to.deep.equal([]);
    expect(compactChips({ kind: 'string', required: true })).to.deep.equal(['Required']);
  });
});

describe('asset fields', () => {
  it('lists the SDK fields, required by the SDK or by the schema', () => {
    const image = {
      id: 'h', kind: 'shared', variant: 'image', sharedVersion: '1.0.0', requiredProperties: ['alt'],
    };
    const summary = (node) => assetFields(node)
      .map(({ id, title, required }) => [id, title, required]);
    expect(summary(image)).to.deep.equal([['h:src', 'Source', true], ['h:alt', 'Alt text', true]]);
    expect(summary({ ...image, requiredProperties: [] })[1])
      .to.deep.equal(['h:alt', 'Alt text', false]);
  });
});
