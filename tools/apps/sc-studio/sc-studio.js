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
 * SC Studio — an Experience Workspace app that puts the structured content
 * form next to a live preview of every channel that consumes it (kiosk,
 * website, phone). Same idea as AEM Content Fragment preview URLs, driven by
 * each site's own config, so one copy serves every site:
 *
 *   DA site config, sheet "channels" (or "previews"), one row per channel:
 *     schema  | label            | url                                          | device
 *     roast   | Kiosk · roast    | https://my-app.example/?tier={tier}&p={path} | kiosk
 *
 *   A site with neither sheet gets the form only.
 *
 *   URL tokens: {tier} preview|live · {tld} page|live · {path} /folder/x
 *               {slug} x · {org} · {site}
 *   Devices: phone · tablet · desktop · kiosk · car (empty = phone)
 *
 * The form (SC Editor) is drawn here on the structured content SDK: it autosaves, has
 * Preview and Publish, and sends the draft to the channel as you type. Studio watches the record
 * and refreshes the channel (and reindexes the path) when a preview or publish lands
 * (ui/channel/preview.js).
 */
// eslint-disable-next-line import/no-unresolved
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { startLiveForm } from './ui/form/live.js';
import { schemaEditorUrl } from './adapters/shell.js';
import { repositoryConfig } from './adapters/assets.js';
import { loadSiteConfig } from './adapters/site-config.js';
import startPageMode from './ui/page/page.js';
import { channelsFor, resolveDoc } from './core/model/channels.js';
import createChannelPreview from './ui/channel/preview.js';
import startNested from './ui/form/nested.js';
import startSwitcher, { recordTitle } from './ui/switcher/switcher.js';
import startOutline from './ui/outline/controller.js';
import { recordNames } from './adapters/site-data.js';
import startInfo from './ui/info/controller.js';
import metadataTab from './ui/info/metadata-tab.js';
import startTools from './ui/tool-panel/controller.js';
import startVersions from './ui/versions/controller.js';
import imsEmail from './adapters/ims.js';
import startReferences from './ui/references/references.js';
import startLocales from './ui/locales/controller.js';
import { createRecordRepository } from './adapters/record-repository.js';
import './ui/canvas-header/canvas-header.js';
import './ui/new-record/new-record.js';

// Studio served by `aem up` (?ref=local): http://localhost channels are allowed too.
const LOCAL = window.location.hostname === 'localhost';

const $ = (id) => document.getElementById(id);

let preview = null; // the channel preview (ui/channel/preview.js), once the record is known
let outline = null; // record mode's Outline (ui/outline/controller.js)
// record mode's tool panel (ui/tool-panel/controller.js): Info, Versions, References
let tools = null;
// its Versions view (ui/versions/controller.js): Preview & Publish saves a version
let versions = null;

const daFetchFor = (sdk) => sdk.actions?.daFetch
  ?? ((url, opts = {}) => fetch(url, { ...opts, headers: { Authorization: `Bearer ${sdk.token}`, ...opts.headers } }));

/* ---- Undo and redo in record mode: page mode's header buttons and keys, on the live form ---- */
let showHistory = () => {};
function undoRedo(active) {
  const header = $('header');
  showHistory = () => {
    header.canUndo = Boolean(active()?.canUndo());
    header.canRedo = Boolean(active()?.canRedo());
  };
  ['undo', 'redo'].forEach((type) => header.addEventListener(type, () => active()?.[type]()));
  // Ctrl/⌘+Z outside text fields (inside one, the browser's own undo applies)
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) active()?.undo();
    else if ((key === 'z' && e.shiftKey) || key === 'y') active()?.redo();
    else return;
    e.preventDefault();
  });
  showHistory();
}

/** The site's AEM Assets repository, for image fields (off if the org config can't be read). */
async function assetsRepository(token, doc, config) {
  const orgConfig = await loadSiteConfig({ org: doc.org, site: '' }, token).catch((error) => {
    // eslint-disable-next-line no-console
    console.warn('AEM Assets for image fields is off:', error.message);
    return {};
  });
  return repositoryConfig(config, orgConfig);
}

/** Reindexes the path (the record's, if none) on each tier just published, so queries have it. */
function reindexTiers(tiers, path) {
  tiers.forEach((t) => preview.reindex(t, path).catch((error) => {
    // eslint-disable-next-line no-console
    console.warn(`channel preview: ${t} reindex of ${path ?? 'the record'} failed, queries may lag`, error);
  }));
}

/** A reference's Open: the referenced record in this rail, over the page's form. */
function startRail({
  doc, daFetch, token, repoConfig,
}) {
  return startNested({
    els: {
      pane: $('nested'),
      form: $('nested-form'),
      status: $('nested-status'),
      send: $('nested-send'),
      newTab: $('nested-newtab'),
    },
    doc,
    daFetch,
    token,
    repoConfig,
    onDraft: (path, data) => {
      preview.sharedDraft(path, data);
    },
    onPublished: (path, tiers) => reindexTiers(tiers, path),
    onToggle: (open) => $('live').classList.toggle('nested-open', open),
    onHistory: () => showHistory(),
  });
}

/**
 * A record that doesn't exist yet (Helix 6): its model, chosen in the form's place, and the record
 * it starts as, `{ metadata: { title, schemaName }, data: {} }`, as Experience Workspace's form
 * starts one (da-live blocks/form/editor.js `_applySelectedSchema`).
 */
async function chooseModel(doc, daFetch, token) {
  const name = doc.path.slice(doc.path.lastIndexOf('/') + 1);
  const picker = Object.assign(document.createElement('sc-new-record'), {
    name, editHref: schemaEditorUrl(doc.org, doc.site, ''),
  });
  $('live-status').textContent = 'New record';
  $('live-form').replaceChildren(picker);
  createRecordRepository({ ...doc, daFetch, token }).listModels()
    .then((models) => { picker.models = models; })
    .catch((error) => { picker.error = error.message; });
  const schemaName = await new Promise((resolve) => {
    picker.addEventListener('create', (e) => resolve(e.detail), { once: true });
  });
  picker.remove();
  return { metadata: { title: name, schemaName }, data: {} };
}

/** The record's live form, drafts going to the channel and every published tier reindexed. */
function startForm({
  doc, daFetch, token, repoConfig, nested, start,
}) {
  return startLiveForm({
    doc,
    daFetch,
    openRecord: (path) => nested.open(path),
    repoConfig,
    start,
    token,
    els: {
      form: $('live-form'), status: $('live-status'), send: $('live-send'), json: $('live-json'), jsonToggle: $('live-json-toggle'),
    },
    onDraft: () => {
      preview.queueDraft();
      outline?.refresh();
    },
    // every tier just published is reindexed, not only the one on screen: published on Draft,
    // the Live view and live queries must have it too
    onPublished: (tiers) => {
      reindexTiers(tiers);
      preview.watch(); // picks up the new version now, not on the next tick
      tools?.refresh(); // the live form saved a version first, for Live
    },
    onHistory: () => showHistory(),
  });
}

const nameOf = (live, doc) => recordTitle(
  { metadata: { title: live.title }, data: live.draft() },
  doc.path.split('/').pop(),
);

/** The tool panel on the right: Info, with the record's Versions, Locales and References. */
function startToolPanel(sdk, daFetch, doc, live) {
  versions = startVersions({
    doc,
    daFetch,
    draft: () => live.draft(),
    saved: () => live.saved(),
    labelFor: (key) => live.schema.properties?.[key]?.title || key,
    createVersion: (label) => live.createVersion(label),
  });
  // who is signed in, for Versions' "Only me"
  let email = '';
  imsEmail(sdk.token).then((e) => { email = e; });
  const references = startReferences({ doc, draft: () => live.draft() });
  const locales = startLocales({
    doc, daFetch, token: sdk.token, onState: (state) => tools?.update('locales', state),
  });
  const info = startInfo({
    doc,
    daFetch,
    token: sdk.token,
    model: {
      name: live.schemaName,
      title: live.schema.title || live.schemaName,
      url: schemaEditorUrl(doc.org, doc.site, live.schemaName),
    },
    title: () => nameOf(live, doc),
    metadata: () => {
      const { schemaName = live.schemaName, title = '' } = live.metadata();
      return { schemaName, title };
    },
    governance: metadataTab({ daFetch, token: sdk.token }, doc, live),
    views: {
      versions: { title: 'Versions', render: (el) => versions.render(el, { email }) },
      locales: { title: 'Locales', render: (el) => locales.render(el) },
      references: { title: 'References', render: (el) => references.render(el) },
    },
  });
  tools = startTools({
    panel: $('tools'),
    header: $('header'),
    views: info,
  });
  // Locales has a tab only once the record is known to be in one of the site's locations
  tools.update('locales', { off: true });
  locales.check();
}

async function liveForm(sdk, doc, config) {
  $('live').hidden = false;
  const daFetch = daFetchFor(sdk);
  const repoConfig = await assetsRepository(sdk.token, doc, config);
  const nested = startRail({
    doc, daFetch, token: sdk.token, repoConfig,
  });
  try {
    const options = {
      doc, daFetch, token: sdk.token, repoConfig, nested,
    };
    const live = await startForm(options).catch(async (error) => {
      if (!error.newRecord) throw error;
      return startForm({ ...options, start: await chooseModel(doc, daFetch, sdk.token) });
    });
    preview.setDraft(live.draft);
    // back to the folder, the record's title and the folder's other records
    const switcher = startSwitcher({ el: $('record-switch'), doc, daFetch });
    switcher.setTitle(nameOf(live, doc));
    preview.setSwitcher(switcher);
    preview.pageLink();
    undoRedo(() => nested.current() ?? live);
    $('live-toolbar').editHref = schemaEditorUrl(doc.org, doc.site, live.schemaName);
    // the Outline beside the form, the channel in the middle, the tool panel on the right
    document.querySelector('.studio').classList.add('record-view');
    outline = startOutline({
      el: $('fields-outline'),
      form: $('live-form'),
      engine: live.store.engine,
      errors: () => live.errorPointers?.() ?? [],
      names: recordNames(doc),
    });
    startToolPanel(sdk, daFetch, doc, live);
    return live.schemaName;
  } catch (error) {
    $('live-status').textContent = error.message;
    return '';
  }
}

/** Page mode from Studio's own address (?app=, or no record in the hash), before DA's context. */
const addressIsPageMode = () => new URLSearchParams(window.location.search).has('app')
  || window.location.hash.replace(/^#/, '').split('/').filter(Boolean).length < 3;

(async function init() {
  const connected = DA_SDK.then((sdk) => ({ sdk, daFetch: daFetchFor(sdk) }));
  const early = addressIsPageMode();
  if (early) {
    startPageMode({ connected, loadSiteConfig });
    document.body.classList.remove('loading');
  }
  const sdk = await DA_SDK;
  const { token } = sdk;
  const doc = resolveDoc(sdk.context, window.location.hash);
  preview = createChannelPreview({ doc, token });
  preview.wire();
  // Page mode: an app URL (?app=, or typed into Studio), not one record
  const pageMode = new URLSearchParams(window.location.search).has('app') || !doc.org || !doc.site || doc.path === '/';
  if (pageMode && !early) startPageMode({ connected, loadSiteConfig });
  // the mode is set: show Studio (hidden until now, so the other mode's controls never flash)
  document.body.classList.remove('loading');
  if (pageMode || early) return;
  let configError = '';
  const config = await loadSiteConfig(doc, token).catch((error) => {
    configError = error.message;
    return {};
  });
  const schema = await liveForm(sdk, doc, config);
  const channels = channelsFor(config, schema, LOCAL);
  preview.setChannels(channels);
  if (!channels.length) {
    preview.setStatus(configError || 'No channels configured: add a "channels" sheet to this site\'s Experience Workspace config (see the sc-studio README).', 'err');
    return;
  }
  preview.setStatus(schema ? `Schema: ${schema} · watching for changes` : 'Schema not detected: showing all channels');
  preview.start();
}());
