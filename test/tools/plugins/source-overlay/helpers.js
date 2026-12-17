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
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../../../tools/plugins/source-overlay/', import.meta.url);

// Runs a classic page script with the given globals (window, document, ...) in place of
// the real ones, and returns `window`. Anything not passed in falls back to Node's globals.
export function loadClassic(file, globals = {}) {
  const scope = { window: {}, ...globals };
  const source = readFileSync(new URL(file, ROOT), 'utf8');
  // eslint-disable-next-line no-new-func
  new Function(...Object.keys(scope), source)(...Object.values(scope));
  return scope.window;
}

export function loadLib() {
  return loadClassic('page/lib.js').aemSourceOverlayLib;
}
