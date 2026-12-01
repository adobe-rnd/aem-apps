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
 * Mirrors the app's route hash into the shell's URL (`da.live/app/{org}/{repo}/{path}`), so the
 * address bar shows the open endpoint and a reload or shared link keeps it. The shell ignores the
 * SDK's `setHash`, and the app is cross-origin to it, so it can only replace the whole URL;
 * browsers allow that only after a user interaction in the app, so a mirror without one is skipped.
 */
// eslint-disable-next-line import/prefer-default-export
export function createShellUrl(sdk, win = window) {
  let current;

  function shellOrigin() {
    const ancestor = win.location.ancestorOrigins?.[0];
    if (ancestor) return ancestor;
    try {
      return new URL(win.document.referrer).origin;
    } catch {
      return undefined;
    }
  }

  async function mirror(hash) {
    if (win.top === win) return;
    const { context } = await sdk;
    const origin = shellOrigin();
    const {
      org, repo, path, search = '',
    } = context ?? {};
    if (!origin || !org || !repo || !path) return;
    current ??= context.hash || '#';
    if (hash === current) return;
    try {
      win.top.location.replace(`${origin}/app/${org}/${repo}/${path}${search}${hash}`);
      current = hash;
    } catch {
      // Blocked without a user interaction; the next mirror tries again.
    }
  }

  return Object.freeze({ mirror });
}
