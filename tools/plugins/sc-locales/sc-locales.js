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
 * Entry point of the Locales panel extension. Reading order:
 *
 *   1. extension/handshake.js   registration: who may connect, the record, the token
 *   2. site/api.js              the site's storage, signed in as the author (holds the token)
 *   3. site/locales.js          the record's copies, and translating one
 *   4. core/                    pure rules: locations, translation, storage URLs
 *   5. ui/                      rendering only
 */
import { waitForEditor } from './extension/handshake.js';
import { createLocalesController } from './ui/controller.js';

// Listen before loading the UI: the editor sends its handshake once, shortly after framing us.
const editorReady = waitForEditor();

await import('./ui/sc-locales-panel.js');
const panel = document.createElement('sc-locales-panel');
document.body.append(panel);

const editor = await editorReady;
if (editor) createLocalesController(panel, editor);
else panel.unavailable = 'Open this panel from a record in the structured content editor.';
