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
 * Where the records come from. Each source has the same shape, so the UI never knows whether
 * it runs in the editor or on its own:
 *
 *   { status, context, openUrl, readConfig, subscribe({ onRecord, onError }) → unsubscribe }
 *
 * `readConfig()` reads the app's `kiosk-preview` sheet; it needs the editor's token, so a
 * standalone source rejects with reason `no-token`.
 *
 * A record is the document as stored, `{ metadata, data }`, or null when the editor has none open.
 *
 * - editor + liveData:    the edited draft, on every change (status `live`)
 * - editor, no liveData:  the previewed record, once (status `fallback`), also when the DA SDK
 *                         didn't load or has no `subscribeLiveData` yet
 * - standalone:           the previewed record from the URL params, once (status `standalone`)
 */
import { subscribeLiveData, supportsLiveData } from './extension/live-data.js';
import { fetchRecord, standaloneUrl } from './content/delivery.js';
import { ConfigError } from './extension/da-config.js';

const noConfig = () => Promise.reject(new ConfigError('no-token'));

function fetchOnce(context) {
  return ({ onRecord, onError }) => {
    let active = true;
    fetchRecord(context)
      .then((record) => active && onRecord(record))
      .catch((error) => active && onError(error));
    return () => { active = false; };
  };
}

export function createEditorSource(editor, appUrl) {
  const { context } = editor;
  const live = supportsLiveData(editor);
  return {
    status: live ? 'live' : 'fallback',
    context,
    openUrl: standaloneUrl(context, appUrl),
    readConfig: editor.readConfig ?? noConfig,
    subscribe: live
      ? ({ onRecord }) => subscribeLiveData(editor, onRecord)
      : fetchOnce(context),
  };
}

export function createStandaloneSource(context) {
  return {
    status: 'standalone', context, readConfig: noConfig, subscribe: fetchOnce(context),
  };
}

/** No editor and no record in the URL: the UI explains how to connect. */
export function createMissingSource() {
  return { status: 'unconnected', readConfig: noConfig, subscribe: () => () => {} };
}
