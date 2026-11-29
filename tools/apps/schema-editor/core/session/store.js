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
import { pointerLocator, textIssue } from '../json-text.js';
import { findNode, getDef } from '../model/query.js';
import { repairDocument } from '../model/document.js';
import {
  MODES, pageFor, componentFor, selectionAfter,
} from './modes.js';

const REPAIRED = 'The metadata and title of this schema file were updated to match its name '
  + 'and data. Save to keep the change.';

const sameProblem = (a, b) => (a && b
  ? a.error === b.error && a.line === b.line && a.column === b.column
  : !a === !b);

// eslint-disable-next-line import/prefer-default-export
export class SchemaStore {
  /** `textAt`'s pointer locator, for the text it was made for. */
  #located = null;

  #history = createHistory();

  #lastSavedJson = null;

  /** The last saved model, which saved content fits; null until the schema is saved. */
  #savedModel = null;

  #savePromise = null;

  #saveQueued = false;

  constructor({
    org, site, name, repository, bus = createSchemaBus(),
  } = {}) {
    this.org = org;
    this.site = site;
    this.name = name;
    this.repository = repository;
    this.bus = bus;
    this.status = 'idle';
    this.error = null;
    this.missing = false;
    this.raw = undefined;
    this.model = null;
    /** Whether the site stores document schemas (Helix 6, core/model/document.js). */
    this.document = false;
    this.issues = [];
    /** The Code page's text (see `setJsonDraft`), or null. */
    this.jsonDraft = null;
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
      this.missing = result.status === 404;
      this.error = this.missing
        ? `Schema "${this.name}" was not found.`
        : result.error || 'The schema is not valid JSON.';
      this.raw = result.raw;
      this.#emitModel();
      return false;
    }
    const options = { name: this.name, document: this.document };
    // A file copied or renamed outside the app, or made by other tools, can have other fixed
    // parts than the editor gives it: it opens repaired and unsaved, so a save keeps the fix.
    const json = this.document ? repairDocument(result.json, this.name) : result.json;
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
    this.jsonDraft = null;
    this.#relint();
    this.editingDefId = null;
    this.componentId = null;
    this.#emitModel();
    this.select(null);
    this.setMode(this.mode);
    this.#setSaveState({ state: 'idle' });
  }

  /** Applies a command from commands.js; returns `{ ok, error?, result? }`. */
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
    if (result.model === this.model) return { ok: true, result };
    this.#history.push(this.model, result.model, result);
    this.#setModel(result.model);
    return { ok: true, result };
  }

  undo() {
    const step = this.#history.undo();
    if (step) this.#setModel(step.model);
    return step;
  }

  redo() {
    const step = this.#history.redo();
    if (step) this.#setModel(step.model);
    return step;
  }

  #setModel(model) {
    this.model = model;
    if (this.jsonDraft && this.jsonDraft.json !== stringifySchema(model)) this.jsonDraft = null;
    this.#relint();
    if (this.selection && !findNode(model, this.selection)) this.selection = null;
    if (this.editingDefId && !getDef(model, this.editingDefId)) this.editingDefId = null;
    this.#emitModel();
    this.#emitSelection();
    this.#keepComponent();
    // A failed save's message (and Retry) goes stale once the schema changes.
    const { state } = this.saveState;
    if (state === 'error' || (state === 'saved' && this.dirty)) this.#setSaveState({ state: 'idle' });
  }

  /**
   * Keeps the Code page's text while the schema is unchanged, so leaving the page loses
   * nothing. `problem` (`{ error, line?, column? }`, see json-text.js) is why the text is not a
   * valid schema, as the page reports it: an error issue until the text or the schema changes.
   */
  setJsonDraft({ text, problem = null }) {
    if (!this.model) return;
    const json = stringifySchema(this.model);
    const before = this.jsonDraft;
    this.jsonDraft = text === json && !problem ? null : { text, json, problem };
    const newProblem = !sameProblem(problem, before?.problem);
    // Issues are located in valid text (`textAt`), so they follow its lines as well.
    const moved = !problem && text !== (before?.text ?? json);
    if (newProblem) this.#relint();
    if (newProblem || moved) this.#emitModel();
  }

  /**
   * Where the Code page's text has `pointer` (or its nearest ancestor): `{ line, column }`, or
   * null while the text is not a valid schema, as it may not hold the model's pointers.
   */
  textAt(pointer) {
    if (!this.model || this.jsonDraft?.problem) return null;
    const draft = this.jsonDraft?.text;
    if (this.#located?.model !== this.model || this.#located.draft !== draft) {
      const at = pointerLocator(draft ?? stringifySchema(this.model));
      this.#located = { model: this.model, draft, at };
    }
    return this.#located.at(pointer);
  }

  #textIssues() {
    const problem = this.jsonDraft?.problem;
    return problem ? [textIssue(problem)] : [];
  }

  #relint() {
    this.issues = [
      ...this.#textIssues(),
      ...sortIssues([...lint(this.model), ...breakingChanges(this.#savedModel, this.model)]),
    ];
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

  /** Shows the Code page with `at` (`{ line?, column? }` in its text) in view. */
  revealText(at) {
    this.setMode('schema');
    this.bus.revealRequest.emit({ text: at });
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
      const error = `Fix ${errors} ${errors === 1 ? 'issue' : 'issues'} to save.`;
      this.#setSaveState({ state: 'error', error });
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
    if (!result?.ok) {
      const error = result?.error || 'The schema could not be saved.';
      this.#setSaveState({ state: 'error', error });
      return { ok: false, error };
    }
    this.#lastSavedJson = stringifySchema(saved);
    this.#savedModel = saved;
    this.model = lockKeys(this.model, saved);
    this.#relint();
    this.#emitModel();
    this.#setSaveState({ state: this.dirty ? 'idle' : 'saved', savedAt: Date.now() });
    return { ok: true };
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
      jsonDraft: this.jsonDraft,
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
