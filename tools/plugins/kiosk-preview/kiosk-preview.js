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
 * Entry point. Reading order for a new app:
 *
 *   1. extension/handshake.js   registration: who may connect, and the document context
 *   2. extension/host-sdk.js    the DA SDK's actions on the handshake port
 *   3. extension/live-data.js   live data: subscribe to the edited draft
 *   4. sources.js               picks editor or standalone, behind one interface
 *   5. content/                 pure data mapping and delivery URLs
 *   6. ui/                      rendering only
 */
import { waitForEditor } from './extension/handshake.js';
import { loadHostActions } from './extension/host-sdk.js';
import { contextFromSearch } from './content/delivery.js';
import { createEditorSource, createStandaloneSource, createMissingSource } from './sources.js';

const appUrl = new URL(window.location.pathname, window.location.origin).toString();

// Listen before loading the UI: the editor sends its handshake once, shortly after framing us.
const editorReady = waitForEditor();

async function chooseSource() {
  const editor = await editorReady;
  if (editor) {
    return createEditorSource({ ...editor, actions: await loadHostActions(editor) }, appUrl);
  }
  const context = contextFromSearch(window.location.search);
  return context ? createStandaloneSource(context) : createMissingSource();
}

await import('./ui/kiosk-app.js');
const app = document.createElement('kiosk-preview-app');
app.appUrl = appUrl;
document.body.append(app);
app.source = await chooseSource();
