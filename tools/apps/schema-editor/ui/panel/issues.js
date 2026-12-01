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
import { countIssues, issuePointer } from '../../core/model/lint.js';
import { isBreaking } from '../../core/model/compat.js';
import { findNode, breadcrumb } from '../../core/model/query.js';
import { icon, severityIcon } from '../shared/icons.js';
import { nodeIcon } from '../author/card-info.js';
import { SEVERITY_NAME, plural, severityCount } from '../shared/format.js';
import { loadStyle } from '../shared/styles.js';
import { BusController } from '../shared/bus-controller.js';
import { PanelView } from './panel-view.js';

const style = await loadStyle(import.meta.url);

// The key of the group of the Code page's text; node ids are strings.
const TEXT = Symbol('text');

function newGroup(model, issue) {
  if (issue.text) {
    return {
      key: TEXT, nodeId: null, text: issue.text, label: 'Schema JSON', icon: 'code', node: null,
    };
  }
  const entry = issue.nodeId ? findNode(model, issue.nodeId) : null;
  if (!entry) {
    return {
      key: null, nodeId: null, label: 'Schema', node: null,
    };
  }
  return {
    key: issue.nodeId,
    nodeId: issue.nodeId,
    pointer: entry.pointer,
    trail: breadcrumb(model, issue.nodeId).map((label) => label || 'Untitled'),
    node: entry.node,
  };
}

/**
 * Groups issues by node, keeping the linter's order; unknown nodes form one "Schema" group, and
 * the Code page's text (issues with `text`) one "Schema JSON" group. A node's group has its
 * `pointer` in the schema and its `trail` of labels instead of a `label`.
 */
function groupIssues(model, issues) {
  const groups = new Map();
  issues.forEach((issue) => {
    const group = newGroup(model, issue);
    if (!groups.has(group.key)) groups.set(group.key, { ...group, issues: [] });
    groups.get(group.key).issues.push(issue);
  });
  return [...groups.values()];
}

/**
 * Problems found by the linter, the SDK and in the Code page's text, grouped by element. On
 * the Code page they point to their line in the text, and clicking one goes there. Breaking
 * changes come first, in their own section: they aren't faults to fix, but what saving risks.
 */
class SeIssues extends PanelView {
  static sheets = [style];

  static properties = {
    /**
     * The Code page's text, when it differs from the schema's. Only a re-render trigger: the
     * lines `textAt` finds move with the text while the model and issues stay the same.
     */
    jsonDraft: { state: true },
    /** The summary chip picked to show only its issues: 'breaking', a severity, or null. */
    _filter: { state: true },
    /** The filter tag that takes the tab stop. */
    _activeTag: { state: true },
  };

  constructor() {
    super();
    this.jsonDraft = null;
    this._filter = null;
    this._activeTag = null;
    this._draftSubscription = new BusController(this, (bus) => [
      bus.modelState.subscribe((state) => { this.jsonDraft = state.jsonDraft ?? null; }),
    ]);
  }

  get _onSchemaPage() {
    return this.page.mode === 'schema';
  }

  /** Where `target` (an issue, or a group's `pointer`) is in the Code page's text, or null. */
  _textAt({ text, pointer }) {
    if (text) return text;
    return this._onSchemaPage ? this.store.textAt(pointer) : null;
  }

  _reveal(group) {
    const at = this._textAt(group);
    if (!group.nodeId && !at) return;
    // On the Code page Issues is only the fallback view; pick it so the list stays in front.
    this.store.bus.panelRequest.emit({ view: 'issues' });
    if (at) this.store.revealText(at);
    // Revealing picks Build or Components, whichever shows the element.
    else this.store.select(group.nodeId, { reveal: true });
  }

  /** An element by its place in the JSON on the Code page, elsewhere by its labels. */
  _renderLabel(group) {
    if (!group.trail) return html`<span class="group-label">${group.label}</span>`;
    if (this._onSchemaPage) {
      if (!group.pointer) return html`<span class="group-label">/</span>`;
      // Long pointers wrap before a slash, between their tokens.
      const tokens = group.pointer.split('/').slice(1).map((token) => html`<wbr>/${token}`);
      return html`<span class="group-label">${tokens}</span>`;
    }
    const parents = group.trail.slice(0, -1).map((label) => `${label} › `).join('');
    return html`<span class="group-label"><span class="trail">${parents}</span>${group.trail.at(-1)}</span>`;
  }

  _renderLocation(issue, group) {
    const at = this._textAt({ text: issue.text, pointer: issuePointer(issue) });
    if (!at?.line) {
      // The group's label already locates its element; only a path past it adds anything.
      const path = issue.schemaPath !== group.pointer ? issue.schemaPath : '';
      return path ? html`<span class="path">${path}</span>` : nothing;
    }
    const label = `Line ${at.line}, column ${at.column}`;
    if (!this._onSchemaPage) return html`<span class="path">${label}</span>`;
    return html`
      <button type="button" class="path is-link" title="Go to this place in the JSON"
        @click=${() => this.store.revealText(at)}>${label}</button>
    `;
  }

  _renderIssue(issue, group) {
    return html`
      <li class="issue is-${issue.severity}">
        <span class="sev">${severityIcon(issue.severity)}
          <span class="sr-only">${SEVERITY_NAME[issue.severity] ?? issue.severity}</span></span>
        <span class="issue-text">
          <span>${issue.message}</span>
          ${this._renderLocation(issue, group)}
        </span>
      </li>
    `;
  }

  _renderGroups(issues) {
    return groupIssues(this.model, issues).map((group) => html`
      <section class="group">
        <button type="button" class="group-head" ?disabled=${!group.nodeId && !group.text}
          aria-current=${group.nodeId && group.nodeId === this.selection ? 'true' : nothing}
          @click=${() => this._reveal(group)}>
          <span class="node-icon ${group.node?.kind === 'ref' ? 'is-ref' : ''}">
            ${icon(group.icon ?? (group.node ? nodeIcon(group.node) : 'schema'))}</span>
          ${this._renderLabel(group)}
        </button>
        <ul class="list">${group.issues.map((issue) => this._renderIssue(issue, group))}</ul>
      </section>
    `);
  }

  _renderBreaking(breaking) {
    if (!breaking.length) return nothing;
    return html`
      <section class="part is-breaking" aria-labelledby="breaking-title">
        <header class="part-head">
          <h3 id="breaking-title" class="part-title">Breaking changes since last save</h3>
          <p class="part-note">These affect every document already saved with this schema.
            Saving asks you to confirm.</p>
        </header>
        ${this._renderGroups(breaking)}
      </section>
    `;
  }

  _toggleFilter(key) {
    this._filter = this._filter === key ? null : key;
    this._activeTag = key;
  }

  /**
   * Keyboard of the filter tags, as Spectrum's tag group: one tab stop, arrows (and Home/End)
   * move between the tags, Space/Enter pick one, Escape clears the pick.
   */
  async _onTagsKeydown(event, keys) {
    if (event.key === 'Escape') {
      if (!this._filter) return;
      event.stopPropagation();
      this._filter = null;
      return;
    }
    const at = keys.indexOf(event.target.dataset.key);
    const next = {
      ArrowRight: at + 1,
      ArrowDown: at + 1,
      ArrowLeft: at - 1,
      ArrowUp: at - 1,
      Home: 0,
      End: keys.length - 1,
    }[event.key];
    if (next === undefined || at < 0) return;
    event.preventDefault();
    this._activeTag = keys[Math.min(Math.max(next, 0), keys.length - 1)];
    await this.updateComplete;
    this.renderRoot.querySelector(`.tag[data-key="${this._activeTag}"]`)?.focus();
  }

  /** The summary: with more than one kind of issue, tags that each show only their issues. */
  _renderSummary(chips, filter) {
    if (chips.length < 2) {
      return html`<div class="summary" aria-live="polite">${chips.map(({ severity, label }) => html`
        <span class="chip is-${severity}">${label}</span>`)}</div>`;
    }
    const keys = chips.map(({ key }) => key);
    const active = keys.includes(this._activeTag) ? this._activeTag : filter ?? keys[0];
    return html`
      <div class="summary" role="listbox" aria-label="Show only" aria-orientation="horizontal"
        aria-live="polite" @keydown=${(event) => this._onTagsKeydown(event, keys)}>
        ${chips.map(({ key, severity, label }) => html`
          <button type="button" role="option" class="tag is-${severity}" data-key=${key}
            aria-selected=${filter === key} tabindex=${key === active ? 0 : -1}
            @click=${() => this._toggleFilter(key)}>
            ${severityIcon(severity)}<span>${label}</span>
          </button>`)}
      </div>
    `;
  }

  render() {
    if (!this.ready) return this.renderNotReady();
    if (!this.issues.length) {
      return html`
        <div class="panel">
          <div class="empty">
            <span class="ok">${icon('check')}</span>
            <p>No issues. The schema is ready to save.</p>
          </div>
        </div>
      `;
    }
    const breaking = this.issues.filter(isBreaking);
    const others = this.issues.filter((issue) => !isBreaking(issue));
    const counts = countIssues(others);
    const chips = [
      ...(breaking.length ? [{
        key: 'breaking', severity: 'warning', label: plural(breaking.length, 'breaking change'),
      }] : []),
      ...['error', 'warning', 'info'].filter((severity) => counts[severity]).map((severity) => ({
        key: severity, severity, label: severityCount(severity, counts[severity]),
      })),
    ];
    // A filter whose issues are all gone (fixed, or the only kind left) shows everything again.
    const filter = chips.length > 1 && chips.some(({ key }) => key === this._filter)
      ? this._filter : null;
    const shownBreaking = !filter || filter === 'breaking' ? breaking : [];
    const shownOthers = filter === 'breaking' ? []
      : others.filter((issue) => !filter || issue.severity === filter);
    return html`
      <div class="panel">
        ${this._renderSummary(chips, filter)}
        ${this._renderBreaking(shownBreaking)}
        ${shownOthers.length ? html`
          <section class="part" aria-labelledby=${shownBreaking.length ? 'other-title' : nothing}>
            ${shownBreaking.length ? html`
              <header class="part-head"><h3 id="other-title" class="part-title">Issues</h3></header>
            ` : nothing}
            ${this._renderGroups(shownOthers)}
          </section>
        ` : nothing}
      </div>
    `;
  }
}

if (!customElements.get('se-issues')) customElements.define('se-issues', SeIssues);
