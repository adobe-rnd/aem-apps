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
// Asset section: which properties of an image (a shared schema) authors must fill in. The
// SDK fixes the rest of its shape.

import { html, nothing } from 'da-lit';
import { optionalProperties, sharedSchemaOf } from '../../../core/model/shared.js';
import { section } from './controls.js';

function toggle(ctx, key, on) {
  const rest = (ctx.node.requiredProperties ?? []).filter((k) => k !== key);
  const next = on ? [...rest, key] : rest;
  ctx.update({ requiredProperties: next.length ? next : undefined });
}

export function asset(ctx) {
  const { node } = ctx;
  const properties = optionalProperties(node);
  if (!properties.length) return nothing;
  const { title } = sharedSchemaOf(node);
  const required = node.requiredProperties ?? [];
  return section('asset', title, html`
    ${properties.map((p) => html`
      <se-checkbox .checked=${required.includes(p.key)}
        description=${`Authors must fill in the ${p.title.toLowerCase()} of the ${title.toLowerCase()}.`}
        @change=${(e) => toggle(ctx, p.key, e.target.checked)}>Require ${p.title.toLowerCase()}</se-checkbox>
    `)}
  `);
}
