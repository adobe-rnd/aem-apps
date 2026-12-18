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
/*
 * Page mode: open any app by its URL, click what you want to change, edit it in place
 * or in the form, and the app shows it as you type, like Universal Editor for
 * structured content. The app adds bridge.js (see its header for the markup); Studio
 * learns the app's DA site from the bridge and opens each clicked record in the live
 * form. Only apps listed in that site's "channels" sheet (or on localhost) can edit.
 *
 * This file only puts the parts together: the address (address.js), the open record
 * (records.js), the conversation with the app (bridge.js) and the chrome (chrome.js). They share
 * one context: the page's state, the header and frame, and `post` and `setStatus`.
 */
import { ewOrigin } from '../../adapters/shell.js';
import { createAddress, remember } from './address.js';
import { createRecords } from './records.js';
import { listenToApp } from './bridge.js';
import wireChrome from './chrome.js';

const $ = (id) => document.getElementById(id);
const V = 1;

/** What the parts share. `panels` is set once the chrome is wired; `pendingRecord` is used once. */
function createContext(connected) {
  const header = $('header');
  header.backHref = `${ewOrigin()}/`;
  const frame = $('preview-frame');
  const state = {
    origin: '', org: '', site: '', allowed: false, check: null, edit: true, live: null, path: '', opening: Promise.resolve(), records: [],
  };
  // ?record=: the record to open in the rail once the app passes the channels check
  const asked = new URLSearchParams(window.location.search).get('record') ?? '';
  return {
    connected,
    header,
    frame,
    state,
    panels: null,
    pendingRecord: asked.startsWith('/') ? asked : '',
    els: { form: $('live-form'), status: $('live-status'), send: $('live-send') },
    setStatus: (text, kind = '') => Object.assign(header, { status: text, statusKind: kind }),
    post: (type, payload = {}) => state.origin
      && frame.contentWindow?.postMessage({ ...payload, v: V, type }, state.origin),
  };
}

/**
 * @param {Promise<{ sdk: object, daFetch: Function }>} o.connected DA's sign-in. Page mode starts
 *   before it arrives (DA's shell hands it over a second or more after Studio loads), so the app
 *   loads meanwhile; only the channels check, records and Publish wait for it.
 * @param {Function} o.loadSiteConfig
 */
export default function startPageMode({ connected, loadSiteConfig }) {
  const ctx = createContext(connected);
  const { showLocation, open } = createAddress(ctx);
  const { openRecord, showField } = createRecords(ctx);
  listenToApp(ctx, {
    showLocation, openRecord, showField, loadSiteConfig,
  });
  wireChrome(ctx, { open, openRecord });
  $('live').hidden = false;
  $('live').classList.add('empty'); // until something in the app is selected

  const start = new URLSearchParams(window.location.search).get('app') || remember();
  // reopen the last app (or ?app=): an address on screen with an empty canvas reads as broken
  if (start) open(start);
  else ctx.header.focusAddress();
}
