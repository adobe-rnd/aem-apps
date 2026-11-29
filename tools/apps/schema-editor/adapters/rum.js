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
// LEGACY(step 2): RUM of legacy use; retirement step 2 deletes this module and the
// `/tools/deps/rum.js` script of schema-editor.html — see compatibility-and-retirement.md
// RUM checkpoints that tell when the app still uses legacy code (L5 of the Helix 6 plan). The
// app page loads /tools/deps/rum.js, which defines `window.hlx.rum.sampleRUM`.

/**
 * Returns `send(checkpoint, target)`, which sends each checkpoint and target one time per
 * `createRum` (that is, per page load). RUM never breaks the app.
 */
// eslint-disable-next-line import/prefer-default-export
export function createRum(source) {
  const sent = new Set();
  return (checkpoint, target) => {
    const key = `${checkpoint} ${target}`;
    if (sent.has(key)) return;
    sent.add(key);
    if (typeof window === 'undefined') return;
    try {
      window.hlx?.rum?.sampleRUM?.(checkpoint, { source, target });
    } catch {
      // RUM is best effort.
    }
  };
}
