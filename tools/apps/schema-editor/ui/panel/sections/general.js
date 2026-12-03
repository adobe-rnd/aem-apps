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
// General and Behavior sections: the settings every element shares.

import { html, nothing } from 'da-lit';
import { keyClash } from '../../../core/model/keys.js';
import { elementOf, switchableElements } from '../../../core/model/elements.js';
import { changeElement } from '../../../core/model/commands.js';
import { labelOf, siblingKeys } from '../../../core/model/query.js';
import { icon } from '../../shared/icons.js';
import { confirmDialog } from '../../shared/confirm.js';
import { isGroupField } from '../inspector.js';
import {
  section, textField, textareaField, switchField, picker,
} from './controls.js';

async function unlockKey(ctx) {
  const confirmed = await confirmDialog({
    title: 'Edit key?',
    message: `Documents store data under "${ctx.node.key}". `
      + 'Renaming the key orphans existing values.',
    confirmLabel: 'Edit key',
    destructive: true,
  });
  if (confirmed) ctx.view.set('keyUnlocked', true);
}

function keyHint(node) {
  if (node.keyLocked) return 'Saved documents use this key.';
  if (!node.keyManual) return 'Follows the label.';
  return 'Set manually.';
}

/**
 * A key another field uses stays a draft with an error, like a taken component name, so
 * siblings never share a key; Escape drops the draft.
 */
function keyField(ctx) {
  const { node, entry } = ctx;
  const clashOf = (key) => keyClash(key, siblingKeys(entry.parent, node.id));
  const draft = ctx.view.get('keyDraft');
  const clash = draft === undefined ? null : clashOf(draft);
  const locked = node.keyLocked && !ctx.view.get('keyUnlocked');
  const setKey = (key) => {
    if (clashOf(key)) {
      ctx.view.set('keyDraft', key);
      return;
    }
    ctx.view.set('keyDraft', undefined, { silent: true });
    ctx.update({ key });
  };
  const onKeydown = (e) => {
    if (e.key === 'Escape' && clash) ctx.view.set('keyDraft', undefined);
  };
  const followLabel = () => {
    ctx.view.set('keyDraft', undefined, { silent: true });
    ctx.update({ keyManual: undefined, title: node.title });
  };
  return html`
    <div class="key-field">
      <se-input label="Key" .value=${clash ? draft : node.key ?? ''} required
        ?disabled=${locked}
        description=${keyHint(node)}
        .error=${clash ?? ctx.error('key')}
        .warning=${ctx.warning('key')}
        @input=${(e) => setKey(e.target.value)}
        @keydown=${onKeydown}></se-input>
      ${locked ? html`
        <button type="button" class="nx-action-btn-quiet nx-action-btn-icon key-btn"
          title="Edit key" aria-label="Edit key"
          @click=${() => unlockKey(ctx)}>${icon('lock')}</button>` : nothing}
      ${node.keyManual && !node.keyLocked ? html`
        <button type="button" class="nx-action-btn-quiet key-btn"
          @click=${followLabel}>Follow label</button>` : nothing}
    </div>
  `;
}

/** Text, Long text and Rich text only: other changes would break existing content. */
function elementPicker(ctx) {
  const options = switchableElements(ctx.node);
  if (!options.length) return nothing;
  return picker({
    label: 'Element',
    options: options.map((el) => ({ value: el.id, label: el.label })),
    value: elementOf(ctx.node),
    onChange: (element) => {
      if (element === elementOf(ctx.node)) return;
      ctx.dispatch(changeElement, { nodeId: ctx.node.id, element });
    },
  });
}

export function general(ctx) {
  const { node, model, entry } = ctx;
  const isRef = node.kind === 'ref';
  const placeholder = isRef ? labelOf(model, { ...node, title: '' }) : undefined;
  return section('general', 'General', html`
    ${textField(ctx, 'title', 'Label', {
    placeholder,
    description: isRef ? 'Leave empty to use the component\'s label.' : undefined,
  })}
    ${isGroupField(entry) && !ctx.role ? keyField(ctx) : nothing}
    ${textareaField(ctx, 'description', 'Help text', { description: 'Shown below the field in the form.' })}
    ${elementPicker(ctx)}
  `);
}

export function behavior(ctx) {
  return section('behavior', 'Behavior', html`
    ${isGroupField(ctx.entry)
    ? switchField(ctx, 'required', 'Required', { description: 'Authors must fill it in.' })
    : nothing}
    ${switchField(ctx, 'readOnly', 'Read-only', { description: 'Shown, but authors can\'t change it.' })}
  `);
}
