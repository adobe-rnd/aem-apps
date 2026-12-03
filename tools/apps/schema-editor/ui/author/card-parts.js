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

// Stateless templates for the parts of a canvas card; `<se-canvas>` composes them into rows.

import { html, nothing } from 'da-lit';
import { worstSeverity } from '../../core/model/lint.js';
import { elementFor } from '../../core/model/elements.js';
import { icon } from '../shared/icons.js';
import { SEVERITY_NAME, usageLabel, usedIn } from '../shared/format.js';
import { compactChips, blockedReason } from './card-info.js';

/** What the read-only metadata rows of a document schema are part of (core/model/document.js). */
export const METADATA_LOCK = Object.freeze({ kind: 'metadata' });

/**
 * What a locked row is part of, `partOf` being a component or an asset node, or
 * `METADATA_LOCK`: "the Contact component", "every Image",
 * "the metadata the specification defines".
 */
export function partOfText(partOf) {
  if (partOf.kind === 'metadata') return 'the metadata the specification defines';
  return partOf.kind === 'shared'
    ? `every ${elementFor(partOf)?.label ?? 'asset'}` : `the ${partOf.name} component`;
}

/** The card's `title` (its label), then the component name, field key or "(item)" it goes by. */
export function renderTitle(title, node, parent, def) {
  const keyed = parent?.kind === 'object' || parent?.kind === 'shared';
  return html`
    <span class="card-title">${title}</span>
    ${def && def.name !== title ? html`<span class="card-key muted">${def.name}</span>` : nothing}
    ${keyed ? html`<span class="card-key muted">${node.key}</span>` : nothing}
    ${parent?.kind === 'array' ? html`<span class="card-key muted">(item)</span>` : nothing}
  `;
}

/**
 * The kind column, `kind` being the node's `kindLabel`. A component use adds its usage count (a
 * narrow canvas hides it, `.card-kind-more`); a component's top counts its uses. `uses` maps a
 * component id to its use count (see `useCounts`).
 */
export function renderKind(kind, { parent, def, use }, uses) {
  if (use) {
    return html`<span class="card-kind is-use-kind muted">${kind}<span class="card-kind-more"> · used ${usedIn(uses.get(use.id) ?? 0)}</span></span>`;
  }
  const usage = !parent && def ? ` · ${usageLabel(uses.get(def.id) ?? 0)}` : '';
  return html`<span class="card-kind muted">${kind}${usage}</span>`;
}

/** All the facts, and the compact set a narrow canvas shows instead, as "·"-separated text. */
export function renderChips(node, chips) {
  const fact = (text) => html`<span class="card-fact">${text}</span>`;
  return html`
    <span class="card-chips muted">${chips.map(fact)}</span>
    <span class="card-chips is-compact muted" title=${chips.join(' · ')}>
      ${compactChips(node, chips).map(fact)}</span>
  `;
}

/** The worst of a node's issues and their messages, or null if only info issues (or none). */
export function issueSummary(issues) {
  const severity = worstSeverity(issues);
  if (!severity || severity === 'info') return null;
  const text = issues.filter((i) => i.severity === severity).map((i) => i.message).join('\n');
  return { severity, text };
}

/** An `issueSummary` as an icon; its text, `id`, describes the card to assistive tech. */
export function renderIssue({ severity, text }, id) {
  return html`<span class="card-issue is-${severity}" title=${text}>
    ${icon('alert')}<span class="sr-only" id=${id}>${SEVERITY_NAME[severity]}: ${text}</span></span>`;
}

export function renderToggle(expanded, onToggle) {
  const label = expanded ? 'Collapse' : 'Expand';
  return html`
    <button type="button" class=${`tree-toggle${expanded ? ' is-expanded' : ''}`} tabindex="-1"
      aria-label=${label} title=${label}
      @click=${(e) => { e.stopPropagation(); onToggle(); }}>
      ${icon('chevronRight')}</button>
  `;
}

/** In place of a locked row's actions, so it reads as locked, not just grey. */
export function renderLock(partOf) {
  const text = partOfText(partOf);
  return html`<span class="card-lock" aria-hidden="true"
    title=${`Part of ${text}`}>${icon('lock')}</span>`;
}

/**
 * Why a component use refuses a drop. The title repeats the text, as the pill truncates it; the
 * canvas announces it (see canvas-drop.js), so the pill is hidden from assistive tech.
 */
export function renderBlockedNote(def) {
  const text = blockedReason(def);
  return html`<span class="drop-reason" aria-hidden="true" title=${text}>${text}</span>`;
}

/** The head's tooltip on a component use or locked row: where to edit it, if anywhere. */
export function headTitle(open, partOf) {
  if (partOf?.kind === 'metadata') return 'Every document stores its schema name and title here. The specification defines it, so it can\'t be changed.';
  if (partOf?.kind === 'shared') return `Part of ${partOfText(partOf)}, so it can't be changed here.`;
  if (partOf) return `Part of ${partOfText(partOf)}. Double-click to edit it on the Components page.`;
  if (open?.def) return `Uses the ${open.def.name} component. Double-click to edit it on the Components page.`;
  return nothing;
}
