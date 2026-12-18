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
// Usage beacons of the palette. The palette page loads /tools/deps/rum.js at weight 1. Each
// event is a `click` with source `source-overlay` and a short fixed target, never page content.
//   /{owner}/{repo}  the palette opens on a site
//   entry            an entry is opened in the palette
//   label            a box label in the page is clicked
//   link             a link of an entry is clicked
//   record           Record and reload is clicked
// It sends with sendPing because rum.js only queues checkpoints for the enhancer. The palette
// doesn't load the enhancer: it would report every click with its link URL and the referrer.

export const RUM_SOURCE = 'source-overlay';

/**
 * Returns `send(target)`. Each target is sent one time per `createRum` (that is, per page
 * load). RUM never breaks the palette.
 */
export function createRum(source = RUM_SOURCE) {
  const sent = new Set();
  return (target) => {
    if (sent.has(target)) return;
    sent.add(target);
    if (typeof window === 'undefined') return;
    try {
      window.hlx?.rum?.sampleRUM?.sendPing?.('click', performance.now(), { source, target });
    } catch {
      // RUM is best effort.
    }
  };
}
