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
import { createConfigReader } from './config.js';

/**
 * The editor: how DA Live registers this extension, and the modules it loads from da-nx.
 *
 * DA Live loads the extension in an iframe and posts it one `ready` message with a MessagePort.
 * This module is the only one that listens to `window` messages and decides whom to trust. The
 * message also carries the user's IMS token, which goes straight into the config reader.
 */

/** Origins allowed to register this extension. */
export const EDITOR_ORIGINS = Object.freeze(['https://da.live']);

/** DA Live branch previews (`https://<branch>--da-live--adobe.aem.live`), for testing changes. */
const EDITOR_BRANCH_ORIGIN = /^https:\/\/[a-z0-9]+--da-live--adobe\.aem\.(live|page)$/;

export const isEditorOrigin = (origin) => EDITOR_ORIGINS.includes(origin)
  || EDITOR_BRANCH_ORIGIN.test(origin);

/** How long to wait for the editor before showing how to open the extension. */
export const HANDSHAKE_TIMEOUT = 5000;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A record's site path: leading slash, no extension, no trailing slash. */
export function sitePath(path) {
  const clean = String(path ?? '').split(/[?#]/)[0].replace(/\.(json|html|md)$/i, '')
    .replace(/\/+$/, '');
  return `/${clean.replace(/^\/+/, '')}`;
}

/** The document from the handshake, or null when it lacks what the extension needs. */
export function toContext(message) {
  const raw = message.context;
  if (!isObject(raw)) return null;
  const { org, site, path } = raw;
  if (![org, site, path].every((v) => typeof v === 'string' && v)) return null;
  return { org, site, path: sitePath(path) };
}

/**
 * Validates one `message` event as the editor's handshake.
 * @returns {{ origin: string, port: MessagePort, context: object, capabilities: object,
 *   readConfig: () => Promise<object[]> } | null}
 */
export function parseHandshake(event, { parent }) {
  if (event.source !== parent || !isEditorOrigin(event.origin)) return null;
  const message = event.data;
  const [port] = event.ports ?? [];
  if (!isObject(message) || message.ready !== true || !port) return null;
  const context = toContext(message);
  if (!context) {
    port.close();
    return null;
  }
  const token = typeof message.token === 'string' ? message.token : undefined;
  return {
    origin: event.origin,
    port,
    context,
    capabilities: isObject(message.capabilities) ? { ...message.capabilities } : {},
    readConfig: createConfigReader(context, token),
  };
}

/**
 * Waits for a trusted editor to register this extension; null when not framed or on timeout.
 */
export function waitForEditor({ win = window, timeout = HANDSHAKE_TIMEOUT } = {}) {
  if (win.parent === win) return Promise.resolve(null);
  return new Promise((resolve) => {
    let timer;
    const receive = (event) => {
      const editor = parseHandshake(event, { parent: win.parent });
      if (!editor) return;
      clearTimeout(timer);
      win.removeEventListener('message', receive);
      resolve(editor);
    };
    timer = setTimeout(() => {
      win.removeEventListener('message', receive);
      resolve(null);
    }, timeout);
    win.addEventListener('message', receive);
  });
}

const NX_BRANCH = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Where da-nx modules come from: da.live, or `?nx=<branch>` / `?nx=local` on this extension's
 * URL to try a da-nx branch or a local da-nx (port 6456).
 */
export function nxOrigin(search) {
  const nx = new URLSearchParams(search).get('nx');
  if (nx === 'local') return 'http://localhost:6456';
  if (nx && NX_BRANCH.test(nx)) return `https://${nx}--da-nx--adobe.aem.live`;
  return 'https://da.live';
}

/** The DA SDK (the editor's actions over the handshake port). */
export const daSdkUrl = (search) => `${nxOrigin(search)}/nx/utils/sdk.js`;

/** The preview SDK, host side (talks to the framed website). */
export const previewHostUrl = (search) => `${nxOrigin(search)}/nx/public/sc-preview/v1/host.js`;
