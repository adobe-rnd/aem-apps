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
 * Record mode's channel preview: the app or page the record is shown in, in a device frame; the
 * record's unsaved draft sent to it as it is typed; and a watch that refreshes it when a
 * Preview or Publish lands.
 *
 * Live draft messages exchanged with the framed channel:
 *   app -> Studio  { type: 'structured-content-ready' }
 *   Studio -> app  { type: 'structured-content', org, site, path, data }
 * Sent only with the live form and on the Preview tier, and only to the channel's own origin. An
 * app that doesn't listen still updates after Preview.
 */
import { studioPageUrl } from '../../adapters/shell.js';
import { readServed, reindexPath } from '../../adapters/channel-feed.js';
import { DEVICES, fillChannel } from '../../core/model/channels.js';

const $ = (id) => document.getElementById(id);
const WATCH_MS = 4000;
const DRAFT_MS = 250;

const channelOnScreen = (v) => v.channels[$('header').channel];

function setStatus(text, kind = '') {
  Object.assign($('header'), { status: text, statusKind: kind });
}

function fitDevice(v) {
  const ch = channelOnScreen(v);
  if (!ch) return;
  const { device } = ch; // each channel row names its device
  const wrap = $('device-wrap').getBoundingClientRect();
  const el = $('device');
  const { w, h } = DEVICES[device];
  const scale = Math.min((wrap.width - 32) / w, (wrap.height - 32) / h, 1);
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  el.style.transform = `scale(${scale})`;
  el.dataset.device = device;
}

/** Open in visual editor: the app page the record was opened from, else the channel on screen. */
function pageLink(v) {
  if (!v.switcher) return;
  const from = new URLSearchParams(window.location.search).get('from') ?? '';
  const ch = channelOnScreen(v);
  let app = '';
  if (/^https?:\/\//.test(from)) app = from;
  else if (ch) app = fillChannel(ch.url, v.doc, 'preview');
  v.switcher.setPageLink(app ? studioPageUrl(app, v.doc.path) : '');
}

function render(v) {
  const ch = channelOnScreen(v);
  if (!ch) return;
  const src = fillChannel(ch.url, v.doc, v.tier);
  $('header').openHref = src;
  // Cache-bust so a refresh after Send never shows a stale page.
  const url = new URL(src);
  url.searchParams.set('studio', Date.now().toString(36));
  $('preview-frame').src = url.href;
  fitDevice(v);
  pageLink(v);
}

/** A draft message to the channel's frame, only on the Preview tier and to its own origin. */
function postDraft(v, path, data) {
  const frame = $('preview-frame');
  if (v.tier !== 'preview' || !frame.src) return;
  frame.contentWindow?.postMessage({
    type: 'structured-content', org: v.doc.org, site: v.doc.site, path, data,
  }, new URL(frame.src).origin);
}

function sendDraft(v) {
  if (v.draft) postDraft(v, v.doc.path, v.draft());
}

/**
 * Watch the record: when a preview or publish lands, refresh the channel. Reads the record from
 * the delivery for the tier on screen. On a change it reindexes that path (so brand-new records
 * also appear in channel queries) and reloads the preview.
 */
async function watch(v) {
  const t = v.tier;
  try {
    const body = await readServed(v.doc, t, fetch, v.token);
    const before = v.seen[t];
    v.seen[t] = body;
    if (before === undefined || before === body) return;
    setStatus(`${t === 'live' ? 'Live' : 'Draft'} change detected, updating channel…`);
    await reindexPath(v.doc, v.token, t, v.doc.path).catch((error) => {
      // eslint-disable-next-line no-console
      console.warn('channel preview: reindex failed, channel may lag', error);
    });
    render(v);
    setStatus(`Updated ${new Date().toLocaleTimeString()} · watching for changes`, 'ok');
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('channel preview: watch failed', error);
  }
}

/** The header's channel and tier, the app saying it is ready for drafts, and the frame's size. */
function wire(v) {
  const header = $('header');
  header.addEventListener('channel', () => render(v));
  header.addEventListener('reload', () => render(v));
  header.addEventListener('tier', (e) => {
    v.tier = e.detail.tier;
    render(v);
  });
  window.addEventListener('message', (e) => {
    if (e.source !== $('preview-frame').contentWindow) return;
    if (e.data?.type === 'structured-content-ready') {
      sendDraft(v);
      v.shared.forEach((data, path) => postDraft(v, path, data));
    }
  });
  new ResizeObserver(() => fitDevice(v)).observe($('device-wrap'));
}

/**
 * @param {{ doc: { org: string, site: string, path: string }, token: string }} ctx the record
 */
export default function createChannelPreview({ doc, token }) {
  const v = {
    doc,
    token,
    channels: [],
    tier: 'preview',
    draft: null, // () => the live form's current data, once it has started
    switcher: null, // record mode's header (ui/switcher/switcher.js), with the live form
    shared: new Map(), // referenced records edited in the rail: path -> data
    seen: { preview: undefined, live: undefined },
  };
  let draftTimer;
  return {
    wire: () => wire(v),
    setStatus,
    watch: () => watch(v),
    pageLink: () => pageLink(v),
    reindex: (t, path = doc.path) => reindexPath(doc, token, t, path),
    setDraft: (read) => { v.draft = read; },
    setSwitcher: (header) => { v.switcher = header; },
    queueDraft() {
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => sendDraft(v), DRAFT_MS);
    },
    /** A referenced record edited in the rail: the channel shows it as it is typed. */
    sharedDraft(path, data) {
      v.shared.set(path, data);
      postDraft(v, path, data);
    },
    /** The channels the sheet gives this record, shown in the header, the first on screen. */
    setChannels(list) {
      v.channels = list;
      Object.assign($('header'), { channels: list.map((c) => c.label), channel: 0 });
    },
    /** Shows the channel and keeps watching the record for a Preview or Publish. */
    start() {
      render(v);
      watch(v);
      setInterval(() => watch(v), WATCH_MS);
    },
  };
}
