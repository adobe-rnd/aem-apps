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
/* global globalThis */
/**
 * Stubs /tools/deps/rum.js: `window.hlx.rum.sampleRUM` records the events it is sent. Delete
 * `globalThis.window` after the test.
 */
// eslint-disable-next-line import/prefer-default-export
export function stubSampleRum() {
  const sent = [];
  globalThis.window = { hlx: { rum: { sampleRUM: (...args) => sent.push(args) } } };
  return sent;
}
