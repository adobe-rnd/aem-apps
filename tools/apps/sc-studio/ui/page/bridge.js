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
 * Page mode's conversation with the app (bridge.js, in the app's page): the app says which
 * Experience Workspace site it reads and what is on the page, and which record or field the
 * author clicked; Studio answers with the mode and the records. Only apps listed in the site's
 * channels (or on localhost) may edit.
 */
import { ewOrigin } from '../../adapters/shell.js';
import { repositoryConfig } from '../../adapters/assets.js';
import {
  appIsAllowed, pageRecords, pageSummary, parseSite,
} from '../../core/model/page-session.js';

const V = 1;
const FIELD = /^[A-Za-z_][\w-]*$/;

/** The site's files in Experience Workspace, on the host that frames Studio. */
const siteFilesUrl = (org, site) => `${ewOrigin()}/#/${org}/${site}`;

/** One check per site: its config, the AEM Assets repository, and whether it lists the app. */
function checkSite({ state, connected }, loadSiteConfig, org, name) {
  return connected.then(({ sdk }) => Promise.all([
    loadSiteConfig({ org, site: name }, sdk.token),
    // the org config, where EW also looks for AEM Assets: DA answers 401 to an author who isn't
    // the org's admin, and without it only AEM Assets is off, so it never stops the check
    loadSiteConfig({ org, site: '' }, sdk.token).catch((error) => {
      // eslint-disable-next-line no-console
      console.warn('AEM Assets for image fields is off:', error.message);
      return {};
    }),
  ])).then(([config, orgConfig]) => {
    state.repo = repositoryConfig(config, orgConfig);
    state.config = config;
    return appIsAllowed(config, org, name, state.origin);
  });
}

/** The site the app reads, once it has passed the check: whether the app may be edited. */
async function allowApp(ctx, loadSiteConfig, { org, site: name }) {
  const { state, header, setStatus } = ctx;
  if (org !== state.org || name !== state.site || !state.check) {
    Object.assign(state, { org, site: name, allowed: false });
    Object.assign(header, { backHref: siteFilesUrl(org, name), backLabel: name });
    // one check per site, shared by the page reports that arrive while it runs
    state.check = checkSite(ctx, loadSiteConfig, org, name);
  }
  try {
    state.allowed = await state.check;
  } catch (error) {
    state.check = null; // asked again by the next page report
    throw error;
  }
  if (!state.allowed) {
    setStatus(`This app isn't listed in ${org}/${name}'s channels, so it can't be edited here. Add it to the site's "channels" sheet.`, 'err');
  }
  return state.allowed;
}

/** The app told us which DA site it reads: only listed apps (or localhost) may edit. */
async function onPage(ctx, deps, {
  site, records, labels, url, outline, head,
}) {
  const { state, header, setStatus } = ctx;
  deps.showLocation(url);
  state.records = pageRecords(records, labels); // for Publish
  const named = parseSite(site);
  if (!named) {
    setStatus('This app doesn\'t say which Experience Workspace site it reads. Add <meta name="sc:site" content="org/site"> (see the README).', 'err');
    return;
  }
  if (!await allowApp(ctx, deps.loadSiteConfig, named)) return;
  ctx.post('sc:mode', { edit: state.edit, accepts: true }); // the app may start inline edits on click
  ctx.panels?.page({ outline, head });
  // back from record mode (Open in visual editor): that record opens in the rail
  if (ctx.pendingRecord) {
    const path = ctx.pendingRecord;
    ctx.pendingRecord = '';
    deps.openRecord(path);
  }
  const summary = pageSummary(named.org, named.site, records?.length ?? 0, state.edit);
  header.addressTitle = summary.title;
  setStatus(summary.status, 'ok');
}

/** The rail's second line, as in Universal Editor: the selected field with its type. */
function showSelection(label, kind) {
  const icons = { text: 'T', richtext: '¶', media: '▣' };
  document.getElementById('record-head').field = {
    icon: icons[kind] ?? '▤',
    name: typeof label === 'string' && label ? label : 'Whole record',
  };
}

function onSelect(ctx, deps, {
  path, field, label, kind,
}) {
  const { state } = ctx;
  if (!state.allowed || typeof path !== 'string' || !path.startsWith('/')) return;
  const name = typeof field === 'string' && FIELD.test(field) ? field : null;
  showSelection(label, name ? kind : 'record');
  ctx.panels?.selected(path, name);
  // one record at a time: a second click waits for the first record to open
  state.opening = state.opening.then(async () => {
    await deps.openRecord(path);
    if (state.path !== path || !state.live) return;
    deps.showField(name);
    ctx.post('sc:record', { path, data: state.live.draft() });
  });
}

function onEdit({ state, els }, { path, field, value }) {
  if (!state.allowed || !state.live || path !== state.path) return;
  if (typeof field !== 'string' || !FIELD.test(field) || typeof value !== 'string') return;
  const pointer = `/data/${field}`;
  try {
    state.live.setField(pointer, value);
  } catch {
    els.status.textContent = `"${field}" isn't a field of this record's schema, so the change wasn't kept.`;
  }
}

/**
 * Listens to the app's messages (`v: 1`, from the frame, on the origin Studio opened).
 * @param {object} ctx page mode's context (page.js)
 * @param {object} deps
 * @param {(href: string) => void} deps.showLocation the address follows the app
 * @param {(path: string) => Promise<void>} deps.openRecord
 * @param {(field: string|null) => void} deps.showField
 * @param {Function} deps.loadSiteConfig
 */
export function listenToApp(ctx, deps) {
  const { state, frame, setStatus } = ctx;
  window.addEventListener('message', (e) => {
    if (e.source !== frame.contentWindow || e.origin !== state.origin || e.data?.v !== V) return;
    const { type, ...msg } = e.data;
    if (type === 'sc:ready') ctx.post('sc:connect', { edit: state.edit, accepts: state.allowed });
    else if (type === 'sc:page') onPage(ctx, deps, msg).catch((error) => setStatus(`Couldn't check the app: ${error.message}`, 'err'));
    else if (type === 'sc:select') onSelect(ctx, deps, msg);
    else if (type === 'sc:edit') onEdit(ctx, msg);
  });
}
