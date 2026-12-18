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
 * Live data: the edited draft of the editor's document, through the DA SDK.
 *
 * `actions.subscribeLiveData` calls back with `{ path, json }` now and after every change.
 * `json` is the edited document, `{ metadata, data }` with unsaved edits included: the same
 * shape as the published `.json`, so one mapping serves both. It is null while no document is
 * loaded.
 */

/** True when the editor sends live data and the loaded SDK can receive it. */
export const supportsLiveData = (editor) => editor?.capabilities?.liveData === 1
  && typeof editor?.actions?.subscribeLiveData === 'function';

/**
 * Subscribes to the live data of the editor's document; data of other documents is ignored.
 * @param {{ actions: object, context: { path: string }, capabilities: object }} editor
 * @param {(json: { metadata?: object, data: object } | null) => void} onData the document
 * @returns {() => void} unsubscribe
 */
export function subscribeLiveData(editor, onData) {
  if (!supportsLiveData(editor)) return () => {};
  const { actions, context } = editor;
  return actions.subscribeLiveData((live) => {
    if (live?.path === context.path) onData(live.json ?? null);
  });
}
