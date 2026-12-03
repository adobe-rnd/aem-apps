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
// Group fields and List item sections. Rows select the child so the inspector drills down.

import { html, nothing } from 'da-lit';
import { labelOf } from '../../../core/model/query.js';
import { icon } from '../../shared/icons.js';
import { kindLabel, nodeIcon } from '../../author/card-info.js';
import { makeReusable } from '../../shared/actions.js';
import { insertPaletteItem } from '../../shared/palette.js';
import '../../shared/add-picker.js';
import { section, numberField } from './controls.js';

function nodeRow(ctx, child) {
  const label = labelOf(ctx.model, child) || 'Untitled';
  return html`
    <li class="node-row">
      <button type="button" class="row-btn node-row-main" @click=${() => ctx.store.select(child.id, { reveal: true })}
        aria-label="Edit ${label}">
        <span class="node-icon ${child.kind === 'ref' ? 'is-ref' : ''}">${icon(nodeIcon(child))}</span>
        <span class="node-row-text">
          <span class="node-row-label">${label}</span>
          <span class="node-row-meta">
            ${kindLabel(ctx.model, child)}${child.key ? ` · ${child.key}` : nothing}
          </span>
        </span>
        ${icon('chevronRight', 'icon chevron')}
      </button>
    </li>
  `;
}

export function fields(ctx) {
  const children = ctx.node.children ?? [];
  return section('fields', `Fields (${children.length})`, html`
    ${children.length ? html`
      <ul class="list">${children.map((child) => nodeRow(ctx, child))}</ul>
    ` : html`<p class="hint">No fields yet. Drag one in from Elements.</p>`}
  `);
}

export function reuse(ctx) {
  const what = ctx.node.kind === 'array' ? 'list' : 'group';
  return section('reuse', 'Reuse', html`
    <p class="hint">Turn this ${what} into a component to use it in other places and edit it once.</p>
    <div class="row-actions">
      <button type="button" class="nx-form-btn-secondary"
        @click=${() => makeReusable(ctx.store, ctx.node.id)}>
        ${icon('component')} Make reusable</button>
    </div>
  `);
}

export function items(ctx) {
  const { node } = ctx;
  return section('items', 'List item', html`
    ${node.item
    ? html`<ul class="list">${nodeRow(ctx, node.item)}</ul>`
    : html`
      <p class="hint">Choose what each entry of the list is.</p>
      <div class="row-actions">
        <se-add-picker .model=${ctx.model} .parentId=${node.id}
          @pick=${(e) => insertPaletteItem(ctx.store, e.detail, { parentId: node.id })}>
          <button slot="trigger" type="button" class="nx-form-btn-secondary">${icon('add')} Choose item</button>
        </se-add-picker>
      </div>
    `}
    <div class="pair">
      ${numberField(ctx, 'minItems', 'Min entries', { min: 0, step: 1 })}
      ${numberField(ctx, 'maxItems', 'Max entries', { min: 0, step: 1 })}
    </div>
  `);
}
