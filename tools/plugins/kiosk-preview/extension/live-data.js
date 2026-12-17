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
 *   host → extension   { action: 'liveData', path, schemaName, data }   (now, then on each change)
 *   extension → host   { action: 'unsubscribeLiveData' }
 *
 * `data` is the edited draft, unsaved edits included, or null while no document is loaded.
 * The SDK's `actions.subscribeLiveData` (https://da.live/nx/utils/sdk.js) wraps these same
 * messages; this app speaks them directly so it can validate the sender itself.
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** True when the editor will answer `subscribeLiveData`. Older hosts never do. */
export const supportsLiveData = (editor) => editor?.capabilities?.liveData === 1;

/**
 * A `liveData` message for `path`, or null for anything else (other actions, other documents,
 * malformed payloads).
 * @returns {{ path: string, schemaName: string | null, data: object | null } | null}
 */
export function toLiveData(message, path) {
  if (!isObject(message) || message.action !== 'liveData' || message.path !== path) return null;
  const { schemaName = null, data = null } = message;
  if (schemaName !== null && typeof schemaName !== 'string') return null;
  if (data !== null && !isObject(data)) return null;
  return { path, schemaName, data };
}

/**
 * Subscribes to the live data of the editor's document.
 * @param {{ port: MessagePort, context: { path: string }, capabilities: object }} editor
 * @param {(live: ReturnType<typeof toLiveData>) => void} onData
 * @returns {() => void} unsubscribe
 */
export function subscribeLiveData(editor, onData) {
  if (!supportsLiveData(editor)) return () => {};
  const { port, context } = editor;
  const receive = ({ data }) => {
    const live = toLiveData(data, context.path);
    if (live) onData(live);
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
