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
// Component sections: a component use (reference), the component head and the root head.

import { html, nothing } from 'da-lit';
import { detachRef, renameDef } from '../../../core/model/commands.js';
import {
  breadcrumb, defsKeywordOf, getDef, refUsages, wouldCreateCycle,
} from '../../../core/model/query.js';
import { icon } from '../../shared/icons.js';
import { usageLabel } from '../../shared/format.js';
import { copyText, deleteComponent, editComponent } from '../../shared/actions.js';
import { section, picker } from './controls.js';
import { defNameError } from '../def-name.js';

/** Components a reference may point at without making a component contain itself. */
function componentChoices(model, entry) {
  const parentId = entry.parent?.id;
  return model.defs
    .filter((def) => def.id === entry.node.refDefId || !parentId
      || !wouldCreateCycle(model, parentId, { kind: 'ref', refDefId: def.id }))
    .map((def) => ({ value: def.id, label: def.name }));
}

export function reference(ctx) {
  const { model, node, entry } = ctx;
  const def = getDef(model, node.refDefId);
  const used = def ? refUsages(model, def.id).length : 0;
  return section('reference', 'Component', html`
    ${def ? nothing : html`
      <p class="notice is-error">${icon('alert')}
        <span>This component no longer exists. Pick another one or delete the field.</span></p>`}
    ${picker({
    label: 'Component',
    value: def ? def.id : '',
    options: componentChoices(model, entry),
    description: def
      ? `${usageLabel(used)}. Its fields are edited in the component.`
      : undefined,
    onChange: (refDefId) => ctx.update({ refDefId }),
  })}
    ${def ? html`
      <div class="row-actions">
        <button type="button" class="nx-form-btn-secondary"
          @click=${() => editComponent(ctx.store, { nodeId: node.id })}>${icon('edit')} Edit component</button>
      </div>
      <div class="detach">
        <p class="hint">Detaching copies the component's fields here, to change them for this field
          only. Later changes to the component won't apply to it.</p>
        <div class="row-actions">
          <button type="button" class="nx-action-btn-quiet"
            @click=${() => ctx.dispatch(detachRef, { nodeId: node.id })}>${icon('unlink')} Detach from component</button>
        </div>
      </div>
    ` : nothing}
  `);
}

/** Links to each use of a component: in Build, or on the page of the component using it. */
function usages(ctx, uses) {
  const { model, store } = ctx;
  if (!uses.length) return html`<p class="hint">Not used yet.</p>`;
  const link = ({ node, def }) => {
    const trail = breadcrumb(model, node.id);
    const where = trail.slice(0, -1).map((label) => label || 'Schema');
    if (def) where[0] = `${def.name} component`;
    return html`<li>
      <button type="button" class="nx-action-btn-quiet usage"
        title=${trail.join(' › ')} @click=${() => store.select(node.id, { reveal: true })}>
        <span class="usage-name">${trail.at(-1) || 'Untitled'}</span>
        <span class="usage-where">in ${where.join(' › ')}</span>
      </button>
    </li>`;
  };
  return html`
    <div class="usages">
      <p class="eyebrow">${usageLabel(uses.length)}</p>
      <ul class="list">${uses.map(link)}</ul>
    </div>
  `;
}

function commitName(ctx, def, draft) {
  ctx.view.set('nameDraft', undefined);
  if (draft === def.name) return;
  ctx.dispatch(renameDef, { defId: def.id, name: draft });
}

export function component(ctx) {
  const { model, entry } = ctx;
  const { def } = entry;
  const draft = ctx.view.get('nameDraft') ?? def.name;
  const error = defNameError(model, def, draft);
  // Enter only blurs, so the input's change (fired once, on Enter or blur) commits.
  const onKey = (e) => {
    if (e.key === 'Enter') e.composedPath()[0].blur();
    if (e.key === 'Escape') ctx.view.set('nameDraft', undefined);
  };
  return section('component', 'Component', html`
    <se-input label="Component name" .value=${draft} required data-field="defName"
      description="Used in the schema file as ${defsKeywordOf(model)}/${def.name}."
      .error=${error ?? ''}
      @input=${(e) => ctx.view.set('nameDraft', e.target.value)}
      @keydown=${onKey}
      @change=${() => !error && commitName(ctx, def, draft)}></se-input>
    ${usages(ctx, refUsages(model, def.id))}
    <div class="row-actions">
      <button type="button" class="nx-action-btn-quiet"
        @click=${() => deleteComponent(ctx.store, def.id)}>${icon('delete')} Delete component</button>
    </div>
  `);
}

export function root(ctx) {
  const { model, store } = ctx;
  return section('root', 'Schema', html`
    <div class="name-row">
      <span class="eyebrow">Name</span>
      <span class="name-value">${model.name}</span>
      <button type="button" class="nx-action-btn-quiet nx-action-btn-icon" title="Copy name"
        aria-label="Copy schema name" @click=${() => copyText(store, model.name, 'Name')}>
        ${icon('copy')}</button>
    </div>
    <p class="hint">Documents refer to the schema by its name. It can't be changed here.</p>
  `);
}
