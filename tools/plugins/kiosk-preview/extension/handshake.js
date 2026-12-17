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
 * Extension registration: the `ready` handshake.
 *
 * DA Live loads each configured extension in an iframe and posts it one `ready` message with a
 * MessagePort as its transfer. Everything after that travels over the port. This module is the
 * only place that listens to `window` messages, and the only place that decides who to trust.
 *
 * The handshake also carries the user's IMS token. The app needs it for one thing: reading its
 * own sheet from the site config. The token goes straight into that reader (`readConfig`) and
 * never reaches the rest of the app. Content itself is read without it.
 */
import { createConfigReader } from './da-config.js';

/** Origins allowed to register this extension. Add your own preview hosts if you embed it. */
export const EDITOR_ORIGINS = Object.freeze(['https://da.live']);

/** DA Live branch previews (`https://<branch>--da-live--adobe.aem.live`), for testing changes. */
const EDITOR_BRANCH_ORIGIN = /^https:\/\/[a-z0-9]+--da-live--adobe\.aem\.(live|page)$/;

/** Whether `origin` is an editor this extension trusts. */
export function isEditorOrigin(origin, origins = EDITOR_ORIGINS) {
  return origins.includes(origin) || EDITOR_BRANCH_ORIGIN.test(origin);
}

/** How long to wait for an editor before running standalone. */
export const HANDSHAKE_TIMEOUT = 5000;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * The document context from the handshake, or null when it lacks what the app needs.
 * DA Live sends both `context` and `project` (the older name); `site` was `repo`.
 * @returns {{ org: string, site: string, path: string } | null}
 */
export function toContext(message) {
  const raw = message.context ?? message.project;
  if (!isObject(raw)) return null;
  const { org, path } = raw;
  const site = raw.site ?? raw.repo;
  if (![org, site, path].every((v) => typeof v === 'string' && v)) return null;
  return { org, site, path: `/${path.replace(/^\/+/, '')}` };
}

/**
 * Validates one `message` event as an editor handshake.
 * @param {MessageEvent} event
 * @param {{ parent: Window, origins?: readonly string[] }} opts
 * @returns {{ origin: string, port: MessagePort, context: object, capabilities: object,
 *   readConfig: () => Promise<object[]> } | null}
 */
export function parseHandshake(event, { parent, origins = EDITOR_ORIGINS }) {
  if (event.source !== parent || !isEditorOrigin(event.origin, origins)) return null;
  const message = event.data;
  const [port] = event.ports ?? [];
  if (!isObject(message) || message.ready !== true || !port) return null;
  const context = toContext(message);
  if (!context) {
    port.close();
    return null;
  }
  const capabilities = isObject(message.capabilities) ? { ...message.capabilities } : {};
  const token = typeof message.token === 'string' ? message.token : undefined;
  return {
    origin: event.origin,
    port,
    context,
    capabilities,
    readConfig: createConfigReader(context, token),
  };
}

/**
 * Waits for a trusted editor to register this extension.
 * Resolves null when the app is not framed, or no editor connects in time: it then runs
 * standalone.
 * @param {{ win?: Window, timeout?: number, origins?: readonly string[] }} [opts]
 * @returns {Promise<ReturnType<typeof parseHandshake>>}
 */
export function waitForEditor({
  win = window,
  timeout = HANDSHAKE_TIMEOUT,
  origins = EDITOR_ORIGINS,
} = {}) {
  if (win.parent === win) return Promise.resolve(null);
  return new Promise((resolve) => {
    let timer;
    const receive = (event) => {
      const editor = parseHandshake(event, { parent: win.parent, origins });
      if (editor) done(editor); // eslint-disable-line no-use-before-define
    };
    const done = (editor) => {
      clearTimeout(timer);
      win.removeEventListener('message', receive);
      resolve(editor);
    };
    timer = setTimeout(() => done(null), timeout);
    win.addEventListener('message', receive);
  });
}
