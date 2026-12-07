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
// SchemaStore: the single source of truth of one authoring session. Views never mutate the
// model or touch storage; they call `dispatch` / `save` and listen to `bus`. Injected:
// `repository` (only `read` / `save`, see catalog.js). Issues come from `lint` (the SC SDK's
// checks and the editor's own) and are kept current on every edit.

import { createSchemaBus } from './bus.js';
import { parseSchema } from '../model/parse.js';
import { serializeSchema, stringifySchema } from '../model/serialize.js';
import { lint, countIssues, sortIssues } from '../model/lint.js';
import { breakingChanges, isBreaking } from '../model/compat.js';
import { createHistory } from '../model/history.js';
import { CommandError, lockKeys } from '../model/commands.js';
import { findNode, getDef } from '../model/query.js';
import { repairDocument, schemaKind, toDocument } from '../model/document.js';
import {
  MODES, pageFor, componentFor, selectionAfter,
} from './modes.js';

const REPAIRED = 'This schema file was updated to match the specification. '
  + 'Save to keep the change.';

// eslint-disable-next-line import/prefer-default-export
export class SchemaStore {
  #history = createHistory();

  #lastSavedJson = null;

  /** The last saved model, which saved content fits; null until the schema is saved. */
  #savedModel = null;

  #savePromise = null;

  #saveQueued = false;

  /** Whether `sc-schema-save` was sent: once per opened schema. */
  #saveSent = false;

  /** `rum` is `send(checkpoint, target, options)` (adapters/rum.js); tests omit it. */
  constructor({
    org, site, name, repository, bus = createSchemaBus(), rum = () => {},
  } = {}) {
    this.org = org;
    this.site = site;
    this.name = name;
    this.repository = repository;
    this.bus = bus;
    this.rum = rum;
    this.status = 'idle';
    this.error = null;
    this.missing = false;
    this.raw = undefined;
    this.model = null;
    /**
     * Whether the schema is a document schema (core/model/document.js): on a Helix 6 site,
     * or on a legacy one that stores upgrades.
     */
    this.document = false;
    /**
     * What the loaded schema was when it opened upgraded to a document schema, `false` if it
     * wasn't: `'data'` for an older data schema, `'broken'` for one with other metadata
     * (`schemaKind`). The next save stores the upgrade.
     */
    this.upgraded = false;
    this.issues = [];
    this.selection = null;
    this.editingDefId = null;
    this.mode = 'build';
    /** The component the Components page shows; kept while in Build. */
    this.componentId = null;
    this.saveState = { state: 'idle' };
  }

  get dirty() {
    return !!this.model && stringifySchema(this.model) !== this.#lastSavedJson;
  }

  /** Changes that content saved with the last saved schema may not survive. */
  get breaking() {
    return this.issues.filter(isBreaking);
  }

  /** Issues by severity, plus how many of the warnings are `breaking`. */
  get counts() {
    return { ...countIssues(this.issues), breaking: this.breaking.length };
  }

  get page() {
    return { mode: this.mode, componentId: this.componentId };
  }

  async load() {
    this.status = 'loading';
    this.#emitModel();
    const result = await this.repository.read({ org: this.org, site: this.site, name: this.name });
    // The site stores document schemas (core/model/document.js): the model is the whole file.
    this.document = Boolean(result.document);
    if (result.error || !result.json) {
      this.status = 'error';
      this.missing = Boolean(result.missing);
      this.error = this.missing
        ? `Schema "${this.name}" was not found.`
        : result.error || 'The schema is not valid JSON.';
      this.raw = result.raw;
      this.#emitModel();
      return false;
    }
    this.upgraded = false;
    if (this.document && schemaKind(result.json) !== 'document') return this.#openUpgraded(result.json);
    const options = { name: this.name, document: this.document };
    // A file copied or renamed outside the app, or made by other tools, can have other fixed
    // parts than the editor gives it: it opens repaired and unsaved, so a save keeps the fix.
    const json = this.document ? repairDocument(result.json) : result.json;
    if (json === result.json) {
      this.open(parseSchema(json, options));
      return true;
    }
    this.open(parseSchema(json, options), {
      savedJson: stringifySchema(parseSchema(result.json, options)),
    });
    this.bus.toastRequest.emit({ message: REPAIRED });
    return true;
  }

  /**
   * Opens older schema `json` of a document site (a Helix 5 data schema, or one with other
   * metadata) as a document schema, unsaved, so the next save stores the upgrade. One whose root
   * isn't an object or an array can't be one: it opens as is, with the SDK's warning.
   */
  #openUpgraded(json) {
    const stored = parseSchema(json, { name: this.name });
    const upgraded = toDocument(json);
    if (!upgraded) {
      this.document = false;
      this.open(stored);
      return true;
    }
    this.upgraded = schemaKind(json);
    this.open(parseSchema(upgraded, { name: this.name, document: true }), {
      savedJson: stringifySchema(stored),
    });
    return true;
  }

  /**
   * Starts editing a model (loaded or new) as the saved baseline; `savedJson` is the stored
   * schema when it differs from the model.
   */
  open(model, { saved = true, savedJson } = {}) {
    this.model = model;
    this.#lastSavedJson = saved ? (savedJson ?? stringifySchema(model)) : null;
    this.#savedModel = saved ? model : null;
    this.status = 'ready';
    this.error = null;
    this.missing = false;
    this.raw = undefined;
    this.#history.clear();
    this.#relint();
    this.editingDefId = null;
    this.componentId = null;
    this.#emitModel();
    this.select(null);
    this.setMode(this.mode);
    this.#setSaveState({ state: 'idle' });
  }

  /**
   * Applies a command from commands.js; returns `{ ok: false, error? }`, or `{ ok: true }` with
   * the command's result (`model`, `label`, `nodeId?`, `defId?`).
   */
  dispatch(command, args) {
    if (this.status !== 'ready') return { ok: false, error: 'Not ready' };
    let result;
    try {
      result = command(this.model, args);
    } catch (e) {
      if (e instanceof CommandError) {
        this.bus.toastRequest.emit({ message: e.message, variant: 'negative' });
        return { ok: false, error: e.message };
      }
      throw e;
    }
    if (result.model === this.model) return { ok: true, ...result };
    this.#history.push(this.model, result.model, result);
    this.#setModel(result.model);
    return { ok: true, ...result };
  }

  undo() {
    const step = this.#history.undo();
    if (step) this.#setModel(this.#withSavedKeys(step.model));
    return step;
  }

  redo() {
    const step = this.#history.redo();
    if (step) this.#setModel(this.#withSavedKeys(step.model));
    return step;
  }

  /** History snapshots predate later saves; the keys saved documents use stay locked. */
  #withSavedKeys(model) {
    return this.#savedModel ? lockKeys(model, this.#savedModel) : model;
  }

  #setModel(model) {
    this.model = model;
    this.#relint();
    if (this.selection && !findNode(model, this.selection)) this.selection = null;
    if (this.editingDefId && !getDef(model, this.editingDefId)) this.editingDefId = null;
    this.#emitModel();
    this.#emitSelection();
    this.#keepComponent();
    // A failed save's message (and Retry) goes stale once the schema changes.
    const { state } = this.saveState;
    const stale = state === 'error' || state === 'blocked' || (state === 'saved' && this.dirty);
    if (stale) this.#setSaveState({ state: 'idle' });
  }

  #relint() {
    this.issues = sortIssues([
      ...lint(this.model), ...breakingChanges(this.#savedModel, this.model),
    ]);
  }

  /**
   * Selects a node; `reveal` scrolls to its card, switching to a page that shows it. The card
   * takes focus unless `focus` is false.
   */
  select(nodeId, { reveal = false, focus = true } = {}) {
    const entry = nodeId ? findNode(this.model, nodeId) : null;
    this.selection = entry ? nodeId : null;
    this.editingDefId = entry?.def?.id ?? null;
    this.#emitSelection();
    if (!entry || !reveal) return;
    this.#setPage(pageFor(this.model, nodeId, this.page));
    this.bus.revealRequest.emit({ nodeId, focus });
  }

  revealDef(defId) {
    const def = getDef(this.model, defId);
    if (def) this.select(def.node.id, { reveal: true });
  }

  /** Components opens on the component the user works in (see `componentFor`). */
  setMode(mode) {
    if (!MODES.includes(mode)) return;
    const componentId = mode === 'components'
      ? componentFor(this.model, this.selection, this.componentId)
      : this.componentId;
    this.#setPage({ mode, componentId });
  }

  /** Shows `page`, keeping the selection only where the page shows it. */
  #setPage({ mode, componentId }) {
    this.mode = mode;
    this.componentId = componentId;
    const selection = selectionAfter(this.model, this.selection, this.page);
    if (selection !== this.selection) this.select(selection);
    this.bus.pageState.emit(this.page);
  }

  /** After an edit, Components keeps its component while it exists, else shows another. */
  #keepComponent() {
    const { componentId, mode } = this;
    if (componentId && getDef(this.model, componentId)) return;
    const next = mode === 'components' ? componentFor(this.model, this.selection, null) : null;
    if (next !== componentId) this.#setPage({ mode, componentId: next });
  }

  async save() {
    if (this.#savePromise) {
      this.#saveQueued = true;
      return this.#savePromise;
    }
    if (this.status !== 'ready') return { ok: false };
    const errors = countIssues(this.issues).error;
    if (errors) {
      // Blocked, not failed: a retry can't help until the errors are fixed.
      const error = `Fix ${errors} ${errors === 1 ? 'issue' : 'issues'} to save.`;
      this.#setSaveState({ state: 'blocked', error });
      return { ok: false, error };
    }

    let result;
    try {
      this.#savePromise = this.#persist();
      result = await this.#savePromise;
    } finally {
      this.#savePromise = null;
    }
    if (this.#saveQueued) {
      this.#saveQueued = false;
      if (this.dirty) return this.save();
    }
    return result;
  }

  async #persist() {
    const saved = this.model;
    const json = serializeSchema(saved);
    const { org, site, name } = this;
    this.#setSaveState({ state: 'saving' });
    const result = await this.repository.save({
      org, site, name, json,
    });
    if (!result?.ok) return this.#saveFailed(result?.error || 'The schema could not be saved.');
    if (!this.#saveSent) {
      this.#saveSent = true;
      this.rum('sc-schema-save', `/${org}/${site}`, { once: false });
    }
    this.#lastSavedJson = stringifySchema(saved);
    this.#savedModel = saved;
    this.model = lockKeys(this.model, saved);
    this.#history.seal();
    this.#relint();
    this.#emitModel();
    this.#setSaveState({ state: this.dirty ? 'idle' : 'saved', savedAt: Date.now() });
    return { ok: true };
  }

  #saveFailed(error) {
    this.#setSaveState({ state: 'error', error });
    return { ok: false, error };
  }

  #setSaveState(saveState) {
    this.saveState = saveState;
    this.bus.saveState.emit(saveState);
  }

  #emitModel() {
    this.bus.modelState.emit({
      status: this.status,
      error: this.error,
      missing: this.missing,
      raw: this.raw,
      model: this.model,
      issues: this.issues,
      counts: this.counts,
      dirty: this.dirty,
      canUndo: this.#history.canUndo,
      canRedo: this.#history.canRedo,
      undoLabel: this.#history.undoLabel,
      redoLabel: this.#history.redoLabel,
    });
  }

  #emitSelection() {
    this.bus.selectionState.emit({ nodeId: this.selection, editingDefId: this.editingDefId });
  }
}
