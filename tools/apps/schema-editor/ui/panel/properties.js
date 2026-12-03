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
import { html, nothing } from 'da-lit';
import { updateNode } from '../../core/model/commands.js';
import { UPDATE_DEFS_ACTION } from '../../core/model/sdk.js';
import { updateComponentsKeyword } from '../shared/actions.js';
import { documentRole } from '../../core/model/document.js';
import {
  findNode, labelOf, breadcrumb, refUsages,
} from '../../core/model/query.js';
import { icon, iconHref, severityIcon } from '../shared/icons.js';
import { usesPhrase } from '../shared/format.js';
import { kindLabel, nodeIcon } from '../author/card-info.js';
import { loadStyle } from '../shared/styles.js';
import { fieldStyles } from '../fields/field.js';
import { sectionsFor } from './inspector.js';
import { SECTIONS } from './sections/index.js';
import { PanelView } from './panel-view.js';
import { renderNodeJson } from './node-json.js';
import { highlightStyles } from '../shared/json-highlight.js';
import { getNx2 } from '../shared/nx.js';

await import(`${getNx2()}/blocks/shared/segmented-btn/segmented.js`);

const style = await loadStyle(import.meta.url);

// A view switch, so it sits icon-only in the header corner, not among the element's settings.
const VIEWS = [
  {
    value: 'settings', label: 'Show settings', icon: iconHref('properties'), iconOnly: true,
  },
  {
    value: 'json', label: 'Show preview', icon: iconHref('code'), iconOnly: true,
  },
];

/** Drops the keyword `keyword`, kept as-is on save, from the node. */
function removeExtra(ctx, keyword) {
  const rest = { ...ctx.node.extras };
  delete rest[keyword];
  ctx.update({ extras: Object.keys(rest).length ? rest : undefined });
}

/**
 * The inspector: the selected node as Settings (laid out by `sectionsFor`) or Preview. Owns the
 * sections' context, per-node UI state and the issue callout.
 */
class SeProperties extends PanelView {
  static properties = {
    _tab: { state: true },
  };

  static sheets = [fieldStyles, highlightStyles, style];

  constructor() {
    super();
    this._tab = 'settings';
    // Per-node UI state that isn't part of the model (pattern sample, drafts…).
    this._viewState = new Map();
  }

  applyRequest({ tab, focus }) {
    if (VIEWS.some((item) => item.value === tab)) this._tab = tab;
    if (focus && this.selection) {
      this._tab = 'settings';
      this._viewFor(this.selection).set('focusField', focus);
    }
  }

  _viewFor(nodeId) {
    if (!this._viewState.has(nodeId)) this._viewState.set(nodeId, {});
    const state = this._viewState.get(nodeId);
    return {
      get: (key) => state[key],
      set: (key, value, { silent = false } = {}) => {
        state[key] = value;
        if (!silent) this.requestUpdate();
      },
    };
  }

  _context(entry) {
    const { node } = entry;
    const issues = this.issues.filter((issue) => issue.nodeId === node.id);
    const consumed = new Set();
    const { store } = this;
    return {
      store,
      model: this.model,
      entry,
      node,
      role: documentRole(this.model, node.id),
      issues,
      consumed,
      view: this._viewFor(node.id),
      error(field) {
        const issue = issues.find((i) => i.field === field && i.severity === 'error');
        if (!issue) return '';
        consumed.add(issue);
        return issue.message;
      },
      // A field shows its error in place of its warning; the warning waits for the fix.
      warning(field) {
        if (issues.some((i) => i.field === field && i.severity === 'error')) return '';
        const issue = issues.find((i) => i.field === field && i.severity === 'warning');
        if (!issue) return '';
        consumed.add(issue);
        return issue.message;
      },
      update: (patch) => store.dispatch(updateNode, { nodeId: node.id, patch }),
      dispatch: (command, args) => store.dispatch(command, args),
    };
  }

  updated() {
    this._applyPendingFocus();
  }

  _applyPendingFocus() {
    if (!this.selection) return;
    const view = this._viewFor(this.selection);
    const index = view.get('focusChoice');
    if (index !== undefined) {
      view.set('focusChoice', undefined, { silent: true });
      this.shadowRoot.querySelector(`[data-choice-index="${index}"]`)?.focus();
    }
    const field = view.get('focusField');
    const control = field && this.shadowRoot.querySelector(`[data-field="${field}"]`);
    if (!control) return;
    view.set('focusField', undefined, { silent: true });
    control.focusAndSelect();
  }

  _renderHeader(entry) {
    const { node } = entry;
    const trail = breadcrumb(this.model, node.id).slice(0, -1);
    return html`
      <header class="panel-header inspector-head">
        <span class="node-icon ${node.kind === 'ref' ? 'is-ref' : ''}">${icon(nodeIcon(node))}</span>
        <div class="inspector-title">
          <h2>${labelOf(this.model, node) || 'Untitled'}</h2>
          <p class="hint">${kindLabel(this.model, node)}</p>
          ${trail.length ? html`<p class="hint trail" title=${trail.join(' › ')}>In ${trail.join(' › ')}</p>` : nothing}
        </div>
        <nx-segmented-btn class="view-switch" label="View as" .items=${VIEWS} .value=${this._tab}
          @change=${(e) => { this._tab = e.detail.value; }}></nx-segmented-btn>
      </header>
    `;
  }

  _renderComponentNote({ def, parent }) {
    if (!def || !parent) return nothing;
    const used = refUsages(this.model, def.id).length;
    return html`
      <p class="notice is-info component-note">${icon('component')}
        <span>Part of the <strong>${def.name}</strong> component.
          Changes apply to ${usesPhrase(used)}.</span>
      </p>
    `;
  }

  _renderCallout(ctx) {
    const rest = ctx.issues.filter((issue) => !ctx.consumed.has(issue));
    if (!rest.length) return nothing;
    // An unsupported keyword has no input of its own: its notice removes it.
    const extras = ctx.node.extras ?? {};
    const removable = (issue) => issue.keyword && Object.hasOwn(extras, issue.keyword);
    return html`
      <ul class="list callout" aria-label="Issues">
        ${rest.map((issue) => html`
          <li class="notice is-${issue.severity}">
            ${severityIcon(issue.severity)}
            <span class="notice-text">${issue.message}</span>
            ${removable(issue) ? html`
              <button type="button" class="nx-action-btn-quiet notice-action"
                aria-label="Remove ${issue.keyword}"
                @click=${() => removeExtra(ctx, issue.keyword)}>Remove</button>` : nothing}
            ${issue.action === UPDATE_DEFS_ACTION ? html`
              <button type="button" class="nx-action-btn-quiet notice-action"
                @click=${() => updateComponentsKeyword(ctx.store)}>Update</button>` : nothing}
          </li>
        `)}
      </ul>
    `;
  }

  _renderSettings(entry) {
    const ctx = this._context(entry);
    // Sections first: they mark the issues they show inline as consumed.
    const sections = sectionsFor(entry, ctx.role).map((id) => SECTIONS[id]?.(ctx) ?? nothing);
    return html`
      <div class="settings">
        ${this._renderComponentNote(entry)}
        ${this._renderCallout(ctx)}
        ${sections}
      </div>
    `;
  }

  render() {
    if (!this.ready) return this.renderNotReady();
    const entry = findNode(this.model, this.selection);
    if (!entry) {
      return html`<div class="empty"><p>Select an element to edit its properties.</p></div>`;
    }
    return html`
      <div class="panel">
        ${this._renderHeader(entry)}
        ${this._tab === 'json'
    ? renderNodeJson({ store: this.store, model: this.model, node: entry.node })
    : this._renderSettings(entry)}
      </div>
    `;
  }
}

if (!customElements.get('se-properties')) customElements.define('se-properties', SeProperties);
