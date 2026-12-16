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
 * Page mode's chrome: the tool panel's views (ui/page/panels.js), Send for every record on the
 * page (ui/page/publish.js), Undo and Redo, and the header's own actions (the app's address,
 * its device, Edit or Preview).
 */
import { convertHtmlToJson } from '../../../../deps/da-sc-sdk/dist/index.js';
import { ewOrigin } from '../../adapters/shell.js';
import { isSourceBus } from '../../adapters/version-api.js';
import { readSource } from '../../adapters/site-files.js';
import imsEmail from '../../adapters/ims.js';
import { appUrl } from '../../core/model/address.js';
import wirePublish from './publish.js';
import startPanels from './panels.js';
import '../canvas-header/canvas-header.js';
import './record-head.js';
import './empty-state.js';

const $ = (id) => document.getElementById(id);

/** A site file: a record (structured content, opens in Properties) or a page (in the app). */
async function inspectFile(ctx, path) {
  const { state, connected } = ctx;
  const { daFetch } = await connected;
  const bus = await isSourceBus(daFetch, state.org, state.site);
  const source = await readSource(daFetch, state, `${path}.html`, { sourceBus: bus });
  if (!source.ok) throw new Error(`Couldn't read ${path} (${source.status ?? 'network'}).`);
  const html = source.text;
  if (!/class="da-form"/.test(html)) return { record: false };
  const { json } = convertHtmlToJson({ html });
  return { record: true, schema: json?.metadata?.schemaName ?? '' };
}

/** The tool panel's views: Properties, Outline, Files, Page, Versions. */
function wirePanels(ctx, { openRecord }) {
  const {
    state, frame, post, connected,
  } = ctx;
  // who is signed in, for Versions' "Only me": the IMS profile, on the token Studio holds
  connected.then(({ sdk }) => imsEmail(sdk.token))
    .then((email) => {
      state.email = email;
      if (ctx.panels?.showing('versions')) ctx.panels.show('versions');
    })
    .catch(() => {});
  ctx.panels = startPanels({
    post,
    where: () => ({
      org: state.org, site: state.site, origin: state.origin, url: state.href,
    }),
    connected: connected.then(({ daFetch }) => ({
      daFetch,
      sourceBus: (org, site) => isSourceBus(daFetch, org, site),
    })),
    navigate: (href) => {
      const url = appUrl(href);
      if (url) frame.src = url.href;
    },
    inspect: (path) => inspectFile(ctx, path),
    channels: () => (state.config?.channels ?? state.config?.previews)?.data ?? [],
    openRecord: (path) => { state.opening = state.opening.then(() => openRecord(path)); },
    editPage: (org, site, path, bus) => `${ewOrigin()}/${bus ? 'canvas' : 'edit'}#/${org}/${site}${path}`,
    versions: () => (state.versions && state.live ? {
      label: $('record-head').label || state.path.split('/').pop(),
      render: (el) => state.versions.render(el, { email: state.email }),
    } : null),
  });
}

/** Send: every record on the page, as in Universal Editor (ui/page/publish.js). */
function wireSend({ state, connected }) {
  connected.then(({ sdk, daFetch }) => wirePublish({
    el: $('publish-btn'),
    page: () => ({
      org: state.org, site: state.site, records: state.allowed ? state.records : [],
    }),
    daFetch,
    token: sdk.token,
    beforePublish: async () => {
      if (!state.live) return [];
      await state.live.saved();
      return state.live.errors() ? [state.path] : [];
    },
    afterPublish: () => state.live?.refresh(),
  }));
}

function wireUndo({ state, header }) {
  header.addEventListener('undo', () => state.live?.undo());
  header.addEventListener('redo', () => state.live?.redo());
  // Ctrl/⌘+Z outside text fields (inside one, the browser's own undo applies)
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) state.live?.undo();
    else if ((key === 'z' && e.shiftKey) || key === 'y') state.live?.redo();
    else return;
    e.preventDefault();
  });
}

function wireHeader({
  state, header, frame, post, setStatus,
}, open) {
  header.addEventListener('reload-app', () => { if (state.origin) frame.src = header.openHref; });
  header.addEventListener('navigate', (e) => open(e.detail.input));
  header.addEventListener('device', (e) => { $('device').dataset.size = e.detail.size; });
  header.addEventListener('mode', (e) => {
    state.edit = e.detail.edit;
    document.body.classList.toggle('previewing', !state.edit); // like UE: the rail hides, the app fills
    post('sc:mode', { edit: state.edit, accepts: state.allowed });
    if (state.allowed) setStatus(state.edit ? 'Click anything in the app to edit it' : 'Previewing: links and buttons work', 'ok');
  });
}

/** The header and rail menus, laid out like Universal Editor's. */
export default function wireChrome(ctx, { open, openRecord }) {
  document.body.classList.add('page-mode');
  $('live-toolbar').compact = true; // page mode sends from its own toolbar
  wirePanels(ctx, { openRecord });
  ctx.header.mode = 'page';
  wireSend(ctx);
  wireUndo(ctx);
  wireHeader(ctx, open);
}
