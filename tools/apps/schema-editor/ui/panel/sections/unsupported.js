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
// Unsupported section: a part of the schema the editor can't edit, kept unchanged on save.

import { html, nothing } from 'da-lit';
import { icon } from '../../shared/icons.js';
import { remove } from '../../shared/actions.js';
import { unsupportedReason } from '../../author/card-info.js';
import { section } from './controls.js';

export function unsupported(ctx) {
  const { entry } = ctx;
  return section('unsupported', 'Unsupported', html`
    <p class="hint">
      ${unsupportedReason(ctx.node)} It can't be edited here and is kept unchanged when you save.
    </p>
    ${entry.parent ? html`
      <div class="row-actions">
        <button type="button" class="nx-form-btn-secondary"
          @click=${() => remove(ctx.store, ctx.node.id)}>${icon('delete')} Delete</button>
      </div>` : nothing}
  `);
}
