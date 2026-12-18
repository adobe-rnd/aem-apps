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
// RecordStore: the single source of truth of one open record, as schema-editor's SchemaStore
// is of one schema. Views never save or publish; they call the store and listen to `bus`.
// Injected: `repository` (adapters/record-repository.js, the only I/O) and `createEngine` (the
// SC SDK's: it owns the record's state, validation and storage format).
//
// - Changes autosave, one request at a time, so a slow save never overwrites newer typing.
// - Preview and Publish go through AEM's admin API, after a successful save, and only for a
//   valid record.

import { createRecordBus } from './bus.js';
import {
  CHECK_FAILED, SAVED, SAVE_FAILED, SOURCE_ONLY, blockedStatus, errorStatus, publishStatus,
} from './record-status.js';

const SCHEMA_NAME = /^[a-z0-9][a-z0-9-]*$/;
const METADATA_KEY = /^[A-Za-z][A-Za-z0-9-]*$/;

// eslint-disable-next-line import/prefer-default-export
export class RecordStore {
  #engine = null;

  #last = null;

  /** When Experience Workspace last saved the record, as far as Studio knows. */
  #known = 0;

  #saving = null;

  #saveAgain = false;

  #lastSaveOk = true;

  /** Undo and redo: snapshots of the record's data. A burst of typing is one step. */
  #history = {
    past: [], future: [], at: 0, restoring: false,
  };

  /**
   * `sourceOnly`: a governance record, saved to source only, never previewed or published.
   * `now` and `undoGapMs` are for tests.
   */
  constructor({
    repository, createEngine, bus = createRecordBus(), sourceOnly = false,
    now = () => Date.now(), undoGapMs = 800,
  }) {
    this.repository = repository;
    this.createEngine = createEngine;
    this.bus = bus;
    this.sourceOnly = sourceOnly;
    this.now = now;
    this.undoGapMs = undoGapMs;
    this.busy = false;
    this.schema = null;
    this.schemaName = '';
    this.title = '';
  }

  /** The SDK engine, for the form that draws it (form.js); views edit through the store. */
  get engine() { return this.#engine; }

  get document() { return this.#engine.getState().document; }

  get draft() { return this.document.data; }

  /** The record's metadata ({ schemaName, title, … the model's delivered metadata fields }). */
  get metadata() { return this.document.metadata ?? {}; }

  /** The fields with a validation error, as pointers (/data/sections/2/heading). */
  get errorPointers() { return Object.keys(this.#engine.getState().validation.errors); }

  /** Validation errors; a schema warning (not a document schema yet) doesn't count. */
  get errors() {
    const { schemaIssues = [] } = this.#engine.getState();
    return this.errorPointers.length + Number(schemaIssues.some((i) => i.severity !== 'warning'));
  }

  get canUndo() { return this.#history.past.length > 0; }

  get canRedo() { return this.#history.future.length > 0; }

  /**
   * Loads the record and its model; throws, with a message for the author, if it can't. A record
   * that doesn't exist yet (the repository's null) starts as `start`, the new record its author
   * picked a model for; it is saved on its first edit, as Experience Workspace's form does.
   * Without `start` it throws with `newRecord` set, for the view to ask for the model.
   * @param {{ start?: { metadata: object, data: object } }} [options]
   */
  async load({ start } = {}) {
    this.bus.recordState.emit({ status: 'loading' });
    try {
      const [known, loaded] = await Promise.all([
        this.repository.lastEdited(), this.repository.loadRecord(),
      ]);
      if (!loaded && !start) {
        throw Object.assign(new Error('This record doesn\'t exist yet. Choose its model to create it.'), { newRecord: true });
      }
      const json = loaded ?? start;
      const { schemaName } = json.metadata ?? {};
      if (!SCHEMA_NAME.test(schemaName ?? '')) throw new Error('This record names no schema. Open it in the form editor and pick one.');
      this.#known = known ?? 0;
      this.schemaName = schemaName;
      this.schema = await this.repository.loadSchema(schemaName);
      this.title = json.metadata?.title ?? '';
      this.#engine = this.createEngine({
        schema: this.schema,
        document: json,
        onChange: () => this.#changed(),
      });
      this.#last = this.document;
    } catch (error) {
      this.bus.recordState.emit({ status: 'error', error: error.message });
      throw error;
    }
    this.#emitRecord();
    this.#checkErrors();
    return this;
  }

  /** Shows the record's publish state, unless errors are what the author must see. */
  async showPublishState() {
    if (this.#checkErrors()) return;
    if (this.sourceOnly) {
      this.#setStatus(SOURCE_ONLY);
      return;
    }
    const [status, edited] = await Promise.all([
      this.repository.status(), this.repository.lastEdited(),
    ]);
    if (!status.ok) {
      this.#setStatus(`Couldn't check the publish status (${status.status}).`);
      return;
    }
    const { preview, live } = status;
    this.#setStatus(publishStatus({ preview, live, edited: edited ?? 0 }));
  }

  /** A value set outside the form (page mode's inline editing); the SDK validates it. */
  setField(pointer, value) {
    this.#engine.setField(pointer, value);
  }

  /**
   * Sets one of the model's delivered metadata fields in the record's own metadata, saved with
   * the record like any edit. schemaName stays as it is. False if the SDK didn't keep it.
   */
  setMetadata(key, value) {
    if (key === 'schemaName' || !METADATA_KEY.test(key)) return false;
    this.#engine.setField(`/metadata/${key}`, value);
    return JSON.stringify(this.metadata[key]) === JSON.stringify(value);
  }

  undo() { return this.#step(this.#history.past, this.#history.future); }

  redo() { return this.#step(this.#history.future, this.#history.past); }

  /** Resolves with whether the last save succeeded, once it's done. */
  saved() {
    return this.#saving ?? Promise.resolve(this.#lastSaveOk);
  }

  /**
   * Saves a version (best effort), once the last save is done, then takes the record's new
   * last-saved time as Studio's own, so the change check doesn't reload the record for it.
   */
  async createVersion(label) {
    if (!await this.saved()) return false;
    return this.#createVersion(label);
  }

  /** After page mode's Publish, which saved a version: take its saved time, redraw the state. */
  async refresh() {
    this.#known = await this.#stamp();
    await this.showPublishState().catch(() => {});
  }

  /**
   * Whether someone changed the record in Experience Workspace since Studio last saved it,
   * checked once Studio's own last save is done. The form is inert meanwhile.
   */
  async changedElsewhere() {
    if (this.busy) return false;
    this.#setBusy(true);
    try {
      if (!await this.saved()) return false;
      const edited = await this.repository.lastEdited();
      if (edited === null) {
        this.#setStatus(CHECK_FAILED); // not "nobody changed it": say it couldn't be checked
        return false;
      }
      return edited > this.#known;
    } catch {
      this.#setStatus(CHECK_FAILED);
      return false;
    } finally {
      this.#setBusy(false);
    }
  }

  /**
   * Runs `steps` ([route, label]: ['preview', 'Previewing'], ['live', 'Publishing']) after the
   * last save; publishing keeps a version first. Resolves `{ ok, error? }`; nothing runs while
   * another step is busy.
   */
  async publish(steps) {
    if (this.busy) return { ok: false, skipped: true };
    this.#setBusy(true);
    const live = steps.some(([route]) => route === 'live');
    let error = '';
    try {
      error = await this.#publish(steps, live);
    } catch {
      error = `${steps.at(-1)[1]} failed (network error).`;
      this.#setStatus(error);
    } finally {
      this.#setBusy(false);
    }
    return error ? { ok: false, error } : { ok: true };
  }

  async #publish(steps, live) {
    if (!await this.saved()) {
      this.#setStatus(SAVE_FAILED);
      return SAVE_FAILED;
    }
    if (this.#checkErrors()) return blockedStatus(this.errors, live);
    // as in the Content Fragment editor, publishing keeps a version to compare and restore.
    // First: a version moves the record's last-saved time, which must stay before the preview
    // and live times, or the record would read as changed since it was published.
    if (live) {
      this.#setStatus('Saving a version…');
      await this.#createVersion('Published');
    }
    // eslint-disable-next-line no-restricted-syntax
    for (const [route, label] of steps) {
      this.#setStatus(`${label}…`);
      // eslint-disable-next-line no-await-in-loop
      const result = await this.repository.run(route);
      if (!result.ok) {
        const error = `${label} failed (${result.status}).`;
        this.#setStatus(error);
        return error;
      }
    }
    this.bus.publishedEvent.emit(steps.map(([route]) => route));
    await this.showPublishState();
    return '';
  }

  /** Stops saving more, then waits for the last save, before another record opens. */
  close() {
    return this.saved();
  }

  async #createVersion(label) {
    const ok = await this.repository.createVersion(label);
    this.#known = await this.#stamp();
    return ok;
  }

  /** When EW last saved the record now; what Studio knew before, if that can't be read. */
  async #stamp() {
    return (await this.repository.lastEdited().catch(() => null)) ?? this.#known;
  }

  #changed() {
    const next = this.document;
    if (next === this.#last) return;
    this.#remember(this.#last);
    this.#last = next;
    this.#emitRecord();
    this.#checkErrors();
    this.#queueSave();
    this.bus.draftEvent.emit(next.data);
  }

  #remember(before) {
    const history = this.#history;
    if (history.restoring) return;
    const now = this.now();
    if (now - history.at > this.undoGapMs) history.past.push(before.data);
    history.at = now;
    history.future = [];
    this.#emitHistory();
  }

  /** Puts the record back to the last snapshot of `from`, field by field. */
  #step(from, to) {
    if (!from.length) return false;
    to.push(this.draft);
    const data = from.pop();
    const now = this.draft;
    const history = this.#history;
    history.restoring = true;
    try {
      new Set([...Object.keys(now), ...Object.keys(data)]).forEach((key) => {
        if (JSON.stringify(now[key]) !== JSON.stringify(data[key])) this.#engine.setField(`/data/${key}`, data[key] ?? '');
      });
    } finally {
      history.restoring = false;
      history.at = 0;
    }
    this.#emitHistory();
    return true;
  }

  #queueSave() {
    if (this.#saving) this.#saveAgain = true;
    else this.#saving = this.#runSave();
  }

  async #runSave() {
    this.#setStatus('Saving…');
    this.bus.saveState.emit({ state: 'saving' });
    let ok = false;
    try {
      do {
        this.#saveAgain = false;
        const { document, model } = this.#engine.getState();
        // eslint-disable-next-line no-await-in-loop
        ok = (await this.repository.saveRecord(document, model)).ok;
        if (ok && !this.#saveAgain) {
          // eslint-disable-next-line no-await-in-loop
          this.#known = await this.#stamp();
        }
      } while (this.#saveAgain && ok);
    } catch {
      ok = false; // offline or blocked: the next change tries again
    } finally {
      this.#saving = null;
    }
    this.#lastSaveOk = ok;
    this.bus.saveState.emit({ state: ok ? 'saved' : 'error' });
    if (!ok) this.#setStatus(SAVE_FAILED);
    else if (!this.#checkErrors()) this.#setStatus(this.sourceOnly ? SOURCE_ONLY : SAVED);
    return ok;
  }

  /** Shows the errors, if there are any, and returns how many. */
  #checkErrors() {
    const { errors } = this;
    if (errors) this.#setStatus(errorStatus(errors, this.sourceOnly));
    return errors;
  }

  #setBusy(busy) {
    this.busy = busy;
    this.bus.busyState.emit({ busy });
  }

  #setStatus(text) {
    this.bus.statusState.emit({ text });
  }

  #emitRecord() {
    this.bus.recordState.emit({
      status: 'ready',
      error: null,
      schemaName: this.schemaName,
      schema: this.schema,
      title: this.title,
      document: this.document,
      errors: this.errors,
      errorPointers: this.errorPointers,
    });
  }

  #emitHistory() {
    this.bus.historyState.emit({ canUndo: this.canUndo, canRedo: this.canRedo });
  }
}
