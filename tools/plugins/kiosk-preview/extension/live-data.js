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
 * Messaging: the live data subscription over the editor's port.
 *
 *   extension → host   { action: 'subscribeLiveData' }
 *   host → extension   { action: 'liveData', path, json }   (now, then on each change)
 *   extension → host   { action: 'unsubscribeLiveData' }
 *   extension → host   { action: 'previewSupport', schemaName, supported }
 *
 * `json` is the edited document, `{ metadata, data }` with unsaved edits included: the same
 * shape as the published `.json`, so one mapping serves both. It is null while no document is
 * loaded.
 * The SDK's `actions.subscribeLiveData` (https://da.live/nx/utils/sdk.js) wraps these same
 * messages; this app speaks them directly so it can validate the sender itself.
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** True when the editor will answer `subscribeLiveData`. Older hosts never do. */
export const supportsLiveData = (editor) => editor?.capabilities?.liveData === 1;

/**
 * A `liveData` message for `path`, or null for anything else (other actions, other documents,
 * malformed payloads).
 * @returns {{ path: string, json: { metadata?: object, data: object } | null } | null}
 */
export function toLiveData(message, path) {
  if (!isObject(message) || message.action !== 'liveData' || message.path !== path) return null;
  const { json = null } = message;
  if (json !== null && !(isObject(json) && isObject(json.data))) return null;
  return { path, json };
}

/**
 * Subscribes to the live data of the editor's document.
 * @param {{ port: MessagePort, context: { path: string }, capabilities: object }} editor
 * @param {(json: { metadata?: object, data: object } | null) => void} onData the document
 * @returns {() => void} unsubscribe
 */
export function subscribeLiveData(editor, onData) {
  if (!supportsLiveData(editor)) return () => {};
  const { port, context } = editor;
  const receive = ({ data }) => {
    const live = toLiveData(data, context.path);
    if (live) onData(live.json);
  };
  port.addEventListener('message', receive);
  port.start();
  port.postMessage({ action: 'subscribeLiveData' });
  return () => {
    port.removeEventListener('message', receive);
    try {
      port.postMessage({ action: 'unsubscribeLiveData' });
    } catch {
      // The editor may already have closed the port.
    }
  };
}

/** True when the editor asks preview apps which schemas they show. */
export const supportsPreviewSupport = (editor) => editor?.capabilities?.previewSupport === 1;

/**
 * Tells the editor whether this app shows documents of `schemaName`, so it offers the app only
 * for those. Editors without `previewSupport` don't ask.
 * @param {{ port: MessagePort, capabilities: object }} editor
 * @param {{ schemaName: string, supported: boolean }} answer
 */
export function reportPreviewSupport(editor, { schemaName, supported }) {
  if (!supportsPreviewSupport(editor) || !schemaName) return;
  try {
    editor.port.postMessage({ action: 'previewSupport', schemaName, supported: !!supported });
  } catch {
    // The editor may already have closed the port.
  }
}
