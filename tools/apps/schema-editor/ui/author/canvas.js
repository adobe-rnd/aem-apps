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
import { LitElement, html, nothing } from 'da-lit';
import { icon, iconFile } from '../shared/icons.js';
import { issuesByNode } from '../../core/model/lint.js';
import { findNode, getDef, labelOf } from '../../core/model/query.js';
import { documentRoles, isReadOnlyRole } from '../../core/model/document.js';
import {
  moveBy, duplicate, remove, makeReusable, deleteComponent, newComponent, editComponent,
} from '../shared/actions.js';
import { insertPaletteItem } from '../shared/palette.js';
import {
  buttons, shared, form, loadStyle,
} from '../shared/styles.js';
import {
  kindLabel, constraintChips, cardIcon, useCounts, unsupportedReason,
} from './card-info.js';
import { cardMenuItems } from './card-menu.js';
import {
  renderTitle, renderKind, renderChips, issueSummary, renderIssue, renderToggle, renderLock,
  renderBlockedNote, headTitle, partOfText, METADATA_LOCK,
} from './card-parts.js';
import {
  visibleRows, treeKey, cardKeyCommand, opening, ancestorKeys, rowKey, lockedScope, outerOwner,
  innerOwner,
  NO_FOLDS, isFolded, withOpen, foldableKeys, allOpen,
} from './navigation.js';
import { targetKey } from '../../core/dnd/targets.js';
import { CanvasDropController } from './canvas-drop.js';
import { BusController } from '../shared/bus-controller.js';
import { getNx2 } from '../shared/nx.js';
import { fitMenuOnOpen } from '../shared/menu-fit.js';
import '../shared/add-picker.js';

const nx2 = getNx2();
await Promise.all([
  import(`${nx2}/blocks/shared/menu/menu.js`),
  import(`${nx2}/blocks/shared/switch/switch.js`),
]);

const style = await loadStyle(import.meta.url);

// Keeps a click in a card's or zone's menu from reaching the card head (which selects the card).
const stopClick = (e) => e.stopPropagation();

/**
 * `<se-canvas>`: the card tree of the schema (Build) or of the page's component (Components).
 * Uses preview their component read-only; editable rows are keyed by node id, so `selection` names
 * its row. Only view state lives here; edits go through `ui/shared/actions.js` or the store.
 */
class SeCanvas extends LitElement {
  static properties = {
    store: { attribute: false },
    model: { attribute: false },
    issues: { attribute: false },
    selection: { type: String },
    view: { type: String },
    _componentId: { state: true },
    _folds: { state: true },
    _adding: { state: true },
  };

  constructor() {
    super();
    this.view = 'schema';
    this._folds = NO_FOLDS;
    this._dnd = new CanvasDropController(this);
    // eslint-disable-next-line no-new -- the controller registers itself with the host.
    new BusController(this, (bus) => [
      // Before revealRequest: a reveal after a page change needs the new `_componentId`.
      bus.pageState.subscribe(({ componentId }) => { this._componentId = componentId; }),
      bus.revealRequest.subscribe(({ nodeId, focus }) => nodeId && this.reveal(nodeId, { focus })),
    ]);
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [buttons, form, shared, style];
  }

  willUpdate(changed) {
    if (changed.has('issues')) this._issues = issuesByNode(this.issues ?? []);
    const tree = ['model', 'view', '_componentId'].some((name) => changed.has(name));
    if (tree) {
      // The fixed parts of a Helix 6 document schema: the top, its read-only metadata and data.
      this._roles = documentRoles(this.model);
      this._uses = useCounts(this.model);
      this._foldable = foldableKeys(this._rows({ all: true }));
    }
    if (tree || changed.has('_folds')) this._visible = this._rows();
    const rows = this._visible;
    this._selKey = rows.some((row) => row.key === this.selection) ? this.selection : null;
    // A clicked locked row keeps the tab stop while its owner is selected.
    const focus = rows.find((row) => row.key === this._focusKey);
    const onLocked = focus && lockedScope(focus.scope) && outerOwner(focus.scope) === this._selKey;
    this._tabKey = onLocked ? focus.key : (this._selKey ?? rows[0]?.key);
  }

  firstUpdated() {
    // The selection survives a view switch: reveal it, but leave focus on the switch.
    if (this.store.selection) this.reveal(this.store.selection, { focus: false });
  }

  updated() {
    if (!this._pendingFocus) return;
    const { key, id, focus } = this._pendingFocus;
    const card = this._card(key);
    // A node revealed right after an edit renders once the new model arrives.
    if (!card && !findNode(this.model, id)) return;
    this._pendingFocus = null;
    if (!card) return;
    if (focus) card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'nearest' });
  }

  _def(model = this.model) {
    return this.view === 'components' && model ? getDef(model, this._componentId) : null;
  }

  _tops(model = this.model) {
    if (!model) return [];
    if (this.view !== 'components') return [{ node: model.root, def: null }];
    const def = this._def(model);
    return def ? [{ node: def.node, def }] : [];
  }

  _rows({ all = false, model = this.model } = {}) {
    const folded = all ? undefined : (key, open) => isFolded(this._folds, key, open);
    return this._tops(model).flatMap(({ node, def }) => visibleRows(model, node, folded, def));
  }

  _card(key) {
    return this.shadowRoot.querySelector(`[role="treeitem"][data-key="${CSS.escape(key)}"]`);
  }

  /**
   * Opens a node's ancestors, scrolls to its card and optionally focuses it. Only top-level rows
   * are revealed: the store shows a component's fields on its own page (see modes.js).
   */
  reveal(nodeId, { focus = true } = {}) {
    const rows = this._rows({ all: true, model: this.store.model });
    const row = rows.find((r) => r.key === nodeId);
    if (!row) return;
    this._setOpen(ancestorKeys(rows, row.key), true);
    this._focusRow(row.key, nodeId, { focus });
  }

  _setOpen(keys, open) {
    if (keys.length) this._folds = withOpen(this._folds, keys, open);
  }

  _focusRow(key, id, { focus = true } = {}) {
    this._focusKey = key;
    this._pendingFocus = { key, id, focus };
    this.requestUpdate();
  }

  announce(message) {
    const region = this.shadowRoot.querySelector('.live');
    if (region) region.textContent = message;
  }

  /**
   * Brings Properties to the front of the tool panel; `open` also reopens a closed panel. It is
   * left out otherwise: `open: false` would close the panel.
   */
  _showProperties({ tab, open } = {}) {
    this.store.bus.panelRequest.emit({ view: 'properties', tab, ...(open && { open }) });
  }

  _select(nodeId) {
    if (nodeId !== this.store.selection) this.store.select(nodeId);
    else this.requestUpdate();
  }

  /** Clicking or focusing a row selects it; a locked row selects its outermost use or asset. */
  _activate({ key, id, scope }) {
    this._focusKey = key;
    this._select(lockedScope(scope) ? outerOwner(scope) : id);
  }

  /**
   * Opens where a row is edited: a use, its component's page; a component's locked row, that
   * page with the field selected; an asset's field (not in the model), its asset.
   */
  _openComponent({ id, scope }) {
    if (!lockedScope(scope)) editComponent(this.store, { nodeId: id });
    else this.store.select(findNode(this.model, id) ? id : innerOwner(scope), { reveal: true });
    this._showProperties();
  }

  _onCardClick(row) {
    this._activate(row);
    this._showProperties();
  }

  _onDoubleClick(node, row) {
    if (lockedScope(row.scope) || node.kind === 'ref') this._openComponent(row);
  }

  /** Opens every row, component uses included, or folds all but the top. */
  _setAllOpen(open) {
    this._folds = withOpen(NO_FOLDS, this._foldable, open);
  }

  _openProperties(nodeId, tab) {
    this._select(nodeId);
    this._showProperties({ tab, open: true });
  }

  _onAdd(parentId, index, item) {
    return insertPaletteItem(this.store, item, { parentId, index });
  }

  /** Opens the add picker under a row, to add after it in its Group. */
  async _addBelow(node, row) {
    const { parent, index } = findNode(this.model, node.id);
    this._adding = { parentId: parent.id, index: index + 1 };
    await this.updateComplete;
    const card = this._card(row.key);
    this.shadowRoot.querySelector('.row-add').open(card.querySelector(':scope > .card-head'), card);
  }

  _remove(node) {
    const label = labelOf(this.model, node);
    if (remove(this.store, node.id).ok) this.announce(`Deleted ${label}.`);
  }

  /** Runs a card action, picked from its menu (see card-menu.js) or by a key. */
  _runAction(id, node, row) {
    const actions = {
      select: () => this._onCardClick(row),
      deselect: () => this.store.select(null),
      properties: () => this._openProperties(node.id, 'settings'),
      json: () => this._openProperties(node.id, 'json'),
      addBelow: () => this._addBelow(node, row),
      up: () => moveBy(this.store, node.id, -1),
      down: () => moveBy(this.store, node.id, 1),
      duplicate: () => duplicate(this.store, node.id),
      component: () => makeReusable(this.store, node.id),
      edit: () => this._openComponent(row),
      delete: () => this._remove(node),
      deleteDef: () => deleteComponent(this.store, findNode(this.model, node.id)?.def?.id),
    };
    actions[id]?.();
  }

  _onKeyDown(event) {
    if (event.target.closest?.('input, textarea, nx-menu, se-add-picker')) return;
    const card = event.target.closest?.('[role="treeitem"]');
    const { key, nodeId: id, scope = '' } = card?.dataset ?? {};
    // An asset's field has no node; being locked, it only takes the keys that need none.
    const entry = findNode(this.model, id);
    const locked = lockedScope(scope);
    if (!entry && !locked) return;
    const action = cardKeyCommand(event, {
      locked,
      top: !entry?.parent,
      selected: Boolean(this.selection),
      fixed: Boolean(entry && this._roles?.has(entry.node.id)),
    });
    if (action) {
      event.preventDefault();
      this._runAction(action, entry?.node, { key, id, scope });
      return;
    }
    const move = treeKey(this._visible, key, event.key, { skip: (row) => lockedScope(row.scope) });
    if (!move) return;
    event.preventDefault();
    this._navigate(this._visible, move);
  }

  _navigate(rows, move) {
    if (move.expand) this._setOpen([move.expand], true);
    if (move.collapse) this._setOpen([move.collapse], false);
    if (move.focus) {
      const target = rows.find((row) => row.key === move.focus);
      this._activate(target);
      this._focusRow(target.key, target.id);
    }
  }

  _menuItems(node, parent) {
    return cardMenuItems(node, parent, { fixed: Boolean(this._roles?.has(node.id)) })
      .map((item) => (item.icon ? { ...item, icon: iconFile(item.icon) } : item));
  }

  /** An empty zone's add menu, set off from its drop text by a divider. */
  _renderAdd(parentId, index, label) {
    return html`
      <span class="zone-divider" aria-hidden="true"></span>
      <se-add-picker placement="below-end" .model=${this.model} .parentId=${parentId}
        @pick=${(e) => this._onAdd(parentId, index, e.detail)} @click=${stopClick}>
        <button slot="trigger" type="button" class="nx-btn-accent zone-btn">${label}</button>
      </se-add-picker>
    `;
  }

  _renderActions(node, parent, row, def, partOf) {
    // The schema has no actions; keep their column so its kind lines up.
    if (!parent && !def) return html`<span class="card-actions-space" aria-hidden="true"></span>`;
    // In place of the actions, so locked rows read as locked, not just grey.
    if (partOf) {
      return renderLock(partOf);
    }
    return html`
      <span class="card-actions">
        <nx-menu size="m" placement="below-end" .items=${this._menuItems(node, parent)}
          @select=${(e) => this._runAction(e.detail.id, node, row)} @click=${stopClick}>
          <button slot="trigger" type="button" class="nx-action-btn-quiet nx-action-btn-icon"
            tabindex="-1" title="Item actions" aria-label="Item actions"
            @click=${fitMenuOnOpen}>${icon('more')}</button>
        </nx-menu>
      </span>
    `;
  }

  /**
   * Classes and note (hint or refusal reason) of a drop zone while a drag hovers it. Zones
   * match on `scope` too, as a component's zones repeat under each use. The note is visual: the
   * drop controller announces refusals.
   */
  _zone(target, scope, classes) {
    const mark = this._dnd.markFor(targetKey(target), scope);
    let note = nothing;
    if (mark?.reason) note = html`<span class="drop-reason" aria-hidden="true">${mark.reason}</span>`;
    else if (mark?.hint) note = html`<span class="drop-hint" aria-hidden="true">${mark.hint}</span>`;
    return { className: [classes, mark?.className].filter(Boolean).join(' '), note };
  }

  /** The drop line between two rows: visual only, so it stays out of the tree's semantics. */
  _renderGap(parentId, index, scope) {
    const zone = this._zone({ parentId, index }, scope, 'gap');
    return html`<div class=${zone.className} data-parent-id=${parentId}
      data-index=${index} data-scope=${scope}>${zone.note}</div>`;
  }

  /**
   * The rows under a card. `open` (see `opening`) owns them: the card's Group or List, a use's
   * component node, previewed here, or the card's asset. Locked rows take no drops, so spacers
   * replace their gaps. `partOf` is the component or asset a locked card is part of; `note` (a
   * drop refusal) shows over the rows. The rows are a `group` of treeitems; without any, an
   * empty zone (and its Add menu) is part of the card instead.
   */
  _renderBody(open, level, partOf, note = nothing) {
    const {
      owner, fields, scope, seen,
    } = open;
    const asset = owner.kind === 'shared' ? owner : null;
    const role = this._roles?.get(owner.id);
    const ctx = {
      scope,
      seen,
      locked: lockedScope(scope) || isReadOnlyRole(role),
      partOf: open.def ?? (isReadOnlyRole(role) ? METADATA_LOCK : asset) ?? partOf,
      note,
      // The top of a document schema has its metadata and data only: nothing goes between.
      fixed: role === 'document',
    };
    if (owner.kind === 'object' || asset) return this._renderGroupBody(owner, fields, level, ctx);
    if (owner.kind === 'array') return this._renderListBody(owner, level, ctx);
    if (open.def) return this._renderFieldBody(owner, level, ctx);
    return nothing;
  }

  /** A use of a component that is a single field, like a Choice: that field, locked. */
  _renderFieldBody(node, level, ctx) {
    return html`
      <div role="group" class="children" data-locked>
        ${ctx.note}
        <div class="slot" role="none">${this._renderCard(node, node, 0, level + 1, ctx)}</div>
      </div>
    `;
  }

  _renderGroupBody(node, children, level, ctx) {
    const gap = (index) => (ctx.locked || ctx.fixed
      ? html`<div class="spacer" aria-hidden="true"></div>`
      : this._renderGap(node.id, index, ctx.scope));
    return html`
      <div role=${children.length ? 'group' : nothing} class="children"
        data-locked=${ctx.locked ? '' : nothing}>
        ${ctx.note}
        ${children.map((child, index) => html`
          ${gap(index)}
          ${this._renderCard(child, node, index, level + 1, ctx)}
        `)}
        ${children.length ? gap(children.length) : this._renderEmptyZone(node, ctx)}
      </div>
    `;
  }

  /** An empty group's only drop target; filled groups take drops on gaps and heads. */
  _renderEmptyZone(node, { scope, locked }) {
    if (locked) return html`<div class="drop-zone is-static"><span class="muted">No fields yet</span></div>`;
    const zone = this._zone({ parentId: node.id, index: 0 }, scope, 'drop-zone');
    return html`
      <div class=${zone.className} data-parent-id=${node.id} data-index="0" data-scope=${scope}>
        <span class="muted">Drop elements here</span>
        ${this._renderAdd(node.id, 0, 'Add')}
        ${zone.note}
      </div>
    `;
  }

  _renderListBody(node, level, ctx) {
    const { item } = node;
    const card = item && this._renderCard(item, node, 0, level + 1, ctx);
    const role = item ? 'group' : nothing;
    if (ctx.locked) {
      return html`
        <div role=${role} class="children" data-locked>
          ${ctx.note}
          ${item ? html`<div class="slot" role="none">${card}</div>`
    : html`<div class="drop-zone is-static"><span class="muted">No item type yet</span></div>`}
        </div>
      `;
    }
    const slot = this._zone({ parentId: node.id, slot: true }, ctx.scope, item ? 'slot' : 'drop-zone');
    return html`
      <div role=${role} class="children">
        <div class=${slot.className} role=${item ? 'none' : nothing} data-parent-id=${node.id}
          data-slot data-scope=${ctx.scope}>
          ${card || html`
            <span class="muted">Drop one element to use for every entry</span>
            ${this._renderAdd(node.id, undefined, 'Choose')}
          `}
          ${slot.note}
        </div>
      </div>
    `;
  }

  /**
   * @param {object} ctx - `scope` (the uses the card shows under), `seen` (their components),
   *   `partOf` (the component a preview row is part of), `def` (when `node` is a component's top).
   */
  _renderCard(node, parent, index, level, ctx) {
    const { scope, seen, def } = ctx;
    const key = rowKey(scope, node.id);
    const open = opening(this.model, node, scope, seen);
    const expanded = Boolean(open) && !isFolded(this._folds, key, open);
    const selected = key === this._selKey;
    const title = labelOf(this.model, node) || 'Untitled';
    const kind = kindLabel(this.model, node);
    const chips = constraintChips(node);
    const issue = issueSummary(this._issues?.get(node.id));
    const issueId = `issue-${key}`;
    const role = this._roles?.get(node.id) ?? null;
    let partOf = lockedScope(scope) ? ctx.partOf : null;
    if (!partOf && isReadOnlyRole(role)) partOf = METADATA_LOCK;
    const movable = Boolean(parent) && !partOf && !role;
    const blocked = Boolean(open?.def) && this._dnd.blockedFor(key);
    const row = { key, id: node.id, scope };
    const classes = [
      'card',
      parent ? '' : 'is-top',
      selected ? 'is-selected' : '',
      node.kind === 'unsupported' ? 'is-unsupported' : '',
      partOf ? 'is-locked' : '',
      open?.def ? 'is-use' : '',
      blocked ? 'is-drop-blocked' : '',
    ].filter(Boolean).join(' ');
    const name = [title, kind, ...chips].join(', ');

    return html`
      <div class=${classes} role="treeitem" data-node-id=${node.id} data-key=${key}
        data-scope=${scope} data-index=${index} data-kind=${node.kind}
        data-locked=${partOf ? '' : nothing}
        aria-level=${level} aria-selected=${selected ? 'true' : 'false'}
        aria-expanded=${open ? String(expanded) : nothing}
        aria-label=${partOf ? `${name}, part of ${partOfText(partOf)}, read-only` : name}
        aria-describedby=${issue ? issueId : nothing}
        tabindex=${key === this._tabKey ? '0' : '-1'}
        @focus=${(e) => { if (e.target === e.currentTarget) this._activate(row); }}>
        <div class="card-head" @click=${() => this._onCardClick(row)}
          @dblclick=${() => this._onDoubleClick(node, row)}
          title=${headTitle(open, partOf)}
          draggable=${movable ? 'true' : 'false'}
          data-drag-node=${movable ? node.id : nothing}>
          <div class="card-row">
            <span class="card-icon">${icon(cardIcon(node, { def }))}</span>
            ${open ? renderToggle(expanded, () => this._setOpen([key], !expanded)) : nothing}
            <span class="card-names">${renderTitle(title, node, parent, def)}</span>
            ${renderKind(kind, { parent, def, use: open?.def }, this._uses)}
            ${chips.length ? renderChips(node, chips) : nothing}
            ${issue ? renderIssue(issue, issueId) : nothing}
            ${this._renderActions(node, parent, row, def, partOf)}
          </div>
        </div>
        ${expanded ? this._renderBody(open, level, partOf, blocked
    ? renderBlockedNote(open.def) : nothing) : nothing}
        ${node.kind === 'unsupported' ? html`<p class="unsupported-note muted">
          ${unsupportedReason(node)} It can't be edited here and is kept unchanged when you
          save.</p>` : nothing}
      </div>
    `;
  }

  _renderTrees() {
    return this._tops().map(({ node, def }) => this._renderCard(node, null, 0, 1, {
      scope: '', seen: new Set(def ? [def.id] : []), def,
    }));
  }

  /** Shown if anything below the top folds; on only while every row is open. */
  _renderFoldSwitch() {
    if (!this._foldable.length) return nothing;
    return html`
      <div class="tree-tools">
        <nx-switch label="Expand all" .checked=${allOpen(this._visible)}
          @change=${(e) => this._setAllOpen(e.detail.checked)}></nx-switch>
      </div>
    `;
  }

  _renderNoComponents() {
    return html`
      <div class="empty no-components">
        ${icon('component', 'empty-icon')}
        <h2>No components yet</h2>
        <p>Define a set of fields once, like an address, and reuse it across the schema.</p>
        <button type="button" class="nx-form-btn-primary" @click=${() => newComponent(this.store)}>
          New component</button>
      </div>
    `;
  }

  render() {
    if (!this.model) return nothing;
    const components = this.view === 'components';
    if (components && !this.model.defs.length) return this._renderNoComponents();
    const shown = this._def();
    return html`
      <div class="canvas">
        ${this._renderFoldSwitch()}
        <div role="tree"
          class="tree ${this._dnd.dragging ? 'is-dragging' : ''}"
          aria-label=${components ? `Component ${shown?.name ?? ''}`.trim() : 'Schema structure'}
          @keydown=${this._onKeyDown}
          @dragstart=${this._dnd.handlers.dragstart} @dragover=${this._dnd.handlers.dragover}
          @dragleave=${this._dnd.handlers.dragleave} @drop=${this._dnd.handlers.drop}
          @dragend=${this._dnd.handlers.dragend}>
          ${this._renderTrees()}
        </div>
        <se-add-picker class="row-add" placement="below-end" .model=${this.model}
          .parentId=${this._adding?.parentId}
          @pick=${(e) => this._onAdd(this._adding.parentId, this._adding.index, e.detail)}>
        </se-add-picker>
        <div class="live sr-only" aria-live="polite"></div>
      </div>
    `;
  }
}

if (!customElements.get('se-canvas')) customElements.define('se-canvas', SeCanvas);
