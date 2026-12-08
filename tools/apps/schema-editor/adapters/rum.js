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
// RUM checkpoints of the app. The app page loads /tools/deps/rum.js, which defines
// `window.hlx.rum.sampleRUM`. Each checkpoint has a short fixed target, never schema content.
//   sc-legacy-backend    `/org/site`: the site still uses the legacy backend
//   sc-upgrade-disabled  `/org/site`: a legacy site turns schema upgrades off
//   sc-schema-create     `blank`, `import`, `duplicate` or `ai`: how a schema is created
//   sc-schema-save       `/org/site`: an opened schema is saved (once per opened schema)

export const RUM_SOURCE = 'schema-editor';

/**
 * Returns `send(checkpoint, target, { once })`. With `once` (the default), each checkpoint and
 * target is sent one time per `createRum` (that is, per page load). RUM never breaks the app.
 */
export function createRum(source = RUM_SOURCE) {
  const sent = new Set();
  return (checkpoint, target, { once = true } = {}) => {
    const key = `${checkpoint} ${target}`;
    if (once && sent.has(key)) return;
    sent.add(key);
    if (typeof window === 'undefined') return;
    try {
      window.hlx?.rum?.sampleRUM?.(checkpoint, { source, target });
    } catch {
      // RUM is best effort.
    }
  };
}
