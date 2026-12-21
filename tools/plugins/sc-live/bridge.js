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
/**
 * The bridge: the editor's live data in, the website's preview out.
 *
 *   editor (DA SDK `subscribeLiveData`)  →  bridge  →  website (preview SDK host `sendRecord`)
 *   editor (DA SDK `setSelection`)       ←  bridge  ←  website (a click on a field)
 *
 * The editor speaks in document pointers (`/data/name`); the preview SDK in record pointers
 * (`/name`), since the website only ever sees the record's `data`.
 */

/** The record pointer for an editor pointer, or null for one outside the record's data. */
export function toRecordPointer(pointer) {
  if (pointer === '/data') return '';
  return typeof pointer === 'string' && pointer.startsWith('/data/') ? pointer.slice(5) : null;
}

/** The editor pointer for a record pointer. */
export const toEditorPointer = (pointer) => `/data${pointer || ''}`;

/**
 * @param {object} opts
 * @param {object | null} opts.actions the DA SDK actions, null when they could not be loaded
 * @param {{ capabilities: object, context: { path: string } }} opts.editor
 * @param {(path: string) => string} opts.sitePath
 * @param {(record: { schema: string }) => void} [opts.onRecord] after each draft
 */
export function createBridge({
  actions, editor, sitePath, onRecord = () => {},
}) {
  const live = editor.capabilities.liveData === 1
    && typeof actions?.subscribeLiveData === 'function';
  const canSelect = editor.capabilities.setSelection === 1
    && typeof actions?.setSelection === 'function';
  const canEdit = editor.capabilities.setValue === 1
    && typeof actions?.setValue === 'function';
  let host = null;
  let record = null;
  let recordKey = '';
  let selection = null;
  let editorPath = editor.context.path;

  const unsubscribe = live ? actions.subscribeLiveData((update) => {
    if (!update?.json || sitePath(update.path) !== editor.context.path) return;
    editorPath = update.path;
    const { metadata, data } = update.json;
    const next = { path: editor.context.path, schema: metadata?.schemaName ?? '', data: data ?? null };
    // The editor also sends its live data when only the selection changed. Such an update is
    // not a new record: sending one would re-render the website, and the website holds records
    // while the author edits on the page, then renders them in the middle of their next click.
    const nextKey = JSON.stringify(next);
    const changed = nextKey !== recordKey;
    if (changed) {
      record = next;
      recordKey = nextKey;
      host?.sendRecord(record);
    }
    if ('selection' in update) {
      selection = {
        path: editor.context.path,
        pointer: toRecordPointer(update.selection?.pointer) ?? '',
      };
      host?.sendSelection(selection);
    }
    if (changed) onRecord(record);
  }) : () => {};

  return {
    /** Whether the website gets the author's unsaved edits. */
    live,
    /** Whether a click in the website can select a field in the form. */
    canSelect,
    /** Whether text edited on the website can be written to the form. */
    canEdit,
    /** Sends the latest draft and selection to a new preview host, then every update. */
    attach(next) {
      host = next;
      if (record) host.sendRecord(record);
      if (selection) host.sendSelection(selection);
    },
    /**
     * A click on a field in the website: select it in the form. `focus: false` (an edit on the
     * website started) shows the field in the form but keeps the focus on the website.
     */
    select({ path, pointer, focus }) {
      if (!canSelect || sitePath(path) !== editor.context.path) return;
      actions.setSelection(toEditorPointer(pointer), {
        path: editorPath,
        ...(focus === false && { focus: false }),
      }).catch(() => {});
    },
    /**
     * Text the author typed on the website: write it to the form as their own input. A refused
     * write needs no answer: the website goes back to what the form has.
     */
    edit({ path, pointer, value }) {
      if (!canEdit || sitePath(path) !== editor.context.path || typeof value !== 'string') return;
      actions.setValue(toEditorPointer(pointer), value, { path: editorPath }).catch(() => {});
    },
    destroy() {
      unsubscribe();
      host = null;
    },
  };
}
