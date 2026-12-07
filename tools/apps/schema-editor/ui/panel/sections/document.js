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
// Sections of the fixed parts of a Helix 6 document schema (core/model/document.js).

import { html, nothing } from 'da-lit';
import { changeDataKind } from '../../../core/model/commands.js';
import { icon } from '../../shared/icons.js';
import { section, picker } from './controls.js';

const DATA_KINDS = [
  { value: 'object', label: 'One entry (Group)' },
  { value: 'array', label: 'Entries (List)' },
];

/** `data`: what each document holds. The author designs the fields inside it. */
export function data(ctx) {
  const { node } = ctx;
  if (!DATA_KINDS.some(({ value }) => value === node.kind)) return nothing;
  return section('data', 'Document content', html`
    ${picker({
    label: 'Each document holds',
    options: DATA_KINDS,
    value: node.kind,
    description: 'Documents store their content under "data".',
    onChange: (kind) => kind !== node.kind && ctx.dispatch(changeDataKind, { kind }),
  })}
  `);
}

/** `metadata`, the SDK's metadata schema: read-only. */
export function metadata() {
  return section('metadata', 'Metadata', html`
    <p class="notice is-info">${icon('lock')}
      <span>Every document stores the name of its schema and its title here. The metadata
        is defined by the specification, so it can't be changed.</span></p>
  `);
}
