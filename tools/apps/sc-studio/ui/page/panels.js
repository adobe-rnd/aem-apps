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
 * Page mode's tool panel (ui/tool-panel/controller.js), as Experience Workspace's page editor has
 * it: Files (the site's files), Outline (what on this page can be edited) and Page (the page's
 * metadata), beside Properties (the selected record's form) and Versions (that record's history, as
 * record mode's Versions view: save, compare, restore). They read what the bridge reports (sc:page:
 * outline, head) and the site's file listing; nothing here writes content.
 *
 * - Files: a page opens in the app at the same path (index is /); a record opens in Properties,
 *   and on the page its channel names for this app, if there is one.
 * - Outline: the records on the page in document order, each with its fields. A click scrolls
 *   the app to it and selects it (sc:reveal), so it opens in Properties as a click in the app does.
 * - Page: the head the app rendered, and for each value the fields on the page that show it.
 *   Headless apps set these in code; when the site has a document at this path, a link opens it.
 */
import { listingItems } from '../../core/model/listing.js';
import { readListing, sourceExists } from '../../adapters/site-files.js';
import { pageUrl, channelUrl } from '../../core/routes.js';
import '../browse/browse.js'; // defined before its source is set
import '../page-outline/page-outline.js';
import '../page-metadata/page-metadata.js';
import './rail-panel.js';
import startTools from '../tool-panel/controller.js';

const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter((c) => c != null && c !== false));
  return el;
};

const $ = (id) => document.getElementById(id);

/** Versions: the open record's history (record mode's view), or a line saying to select one. */
function wireVersions(versions) {
  function render() {
    const open = versions();
    Object.assign($('panel-versions'), { label: open ? open.label : '', refreshable: !!open });
    if (!open) {
      $('versions-body').replaceChildren(make('p', { className: 'panel-placeholder', textContent: 'Select content in the app, or a record in Outline, to see its version history.' }));
      return;
    }
    open.render($('versions-body')); // the view reports its own errors
  }
  $('panel-versions').addEventListener('refresh', render);
  return render;
}

/**
 * Page: the head the app rendered; and a link to the page editor if the site has a document here.
 * @returns {(head: object|null, outline: object[]) => Promise<void>}
 */
function wirePage({
  post, where, connected, editPage,
}) {
  const pageMeta = $('page-meta');
  pageMeta.addEventListener('reveal', ({ detail }) => post('sc:reveal', detail));
  return async (head, outline) => {
    pageMeta.head = head;
    pageMeta.records = outline;
    pageMeta.editUrl = '';
    // a document at this path in the site (an Edge Delivery page, or one kept for this route)
    const { org, site, url } = where();
    if (!head || !org || !url) return;
    let path;
    try { path = new URL(url).pathname.replace(/\/$/, '/index') || '/index'; } catch { return; }
    const { daFetch, sourceBus } = await connected;
    const bus = await sourceBus(org, site);
    const found = await sourceExists(daFetch, { org, site }, `${path}.html`, { sourceBus: bus });
    if (where().url !== url) return; // the app moved on meanwhile
    if (found) Object.assign(pageMeta, { editUrl: editPage(org, site, path, bus), editPath: path });
  };
}

/** The site path of the app's page now (index for a folder's own page), marked in the tree. */
function currentPath(where) {
  try {
    const { pathname } = new URL(where().url);
    return pathname.endsWith('/') ? `${pathname}index` : pathname;
  } catch { return ''; }
}

/** Opens a file Browse listed: a record opens in Properties, on a channel that shows it. */
async function openFile(path, deps) {
  const {
    where, inspect, channels, navigate, openRecord, show, browse,
  } = deps;
  const { origin, org, site } = where();
  browse.status = 'Opening…';
  try {
    const kind = await inspect(path);
    if (kind.record) {
      const url = channelUrl(channels(), {
        schema: kind.schema, path, org, site,
      }, origin);
      if (url) navigate(url);
      openRecord(path);
      show('properties');
      browse.status = url ? '' : 'No channel shows this record in this app, so the page stays as it is.';
      return;
    }
    navigate(pageUrl(origin, path));
    browse.status = '';
  } catch (error) {
    browse.status = error.message;
  }
}

/**
 * Browse: the site's files (ui/browse, <sc-browse>).
 * @returns {() => void} points Browse at the app's site and the page in it; it loads only what
 *   it hasn't yet
 */
function wireBrowse(deps) {
  const { where, connected } = deps;
  const browse = $('browse');
  async function list(folder) {
    const { org, site } = where();
    const { daFetch, sourceBus } = await connected;
    const bus = await sourceBus(org, site);
    const listing = await readListing(daFetch, { org, site }, folder, { sourceBus: bus });
    if (!listing.ok) throw new Error(`Couldn't list ${folder || '/'} (${listing.status ?? 'network'}).`);
    return listingItems(listing.body, folder, bus);
  }
  browse.source = {
    list,
    open: (path) => openFile(path, { ...deps, browse }),
    /** A page's URL on aem.page, as EW's Copy URL (a folder's index is the folder). */
    url: (path) => {
      const { org, site } = where();
      return org ? `https://main--${site}--${org}.aem.page${path.replace(/\/index$/, '/')}` : undefined;
    },
  };
  $('panel-browse').addEventListener('refresh', () => browse.refresh());
  return function browseRoot() {
    const { org, site } = where();
    browse.root = org ? `${org}/${site}` : '';
    browse.current = currentPath(where);
  };
}

/**
 * @param {object} deps
 * @param {(type: string, payload?: object) => void} deps.post a message to the app (bridge)
 * @param {() => { org: string, site: string, origin: string, url: string }} deps.where
 * @param {Promise<{ daFetch: Function, sourceBus: Function }>} deps.connected the signed-in fetch,
 *   and `sourceBus(org, site)`: whether a site is on Helix 6
 * @param {(url: string) => void} deps.navigate load an address in the app's frame
 * @param {(path: string) => Promise<{ record: boolean, schema?: string }>} deps.inspect what a site
 *   file is
 * @param {() => object[]} deps.channels the site's channels rows
 * @param {(path: string) => void} deps.openRecord
 * @param {(org: string, site: string, path: string, sourceBus: boolean) => string} deps.editPage
 *   the page editor's URL
 * @param {() => ({ label: string, render: (el: HTMLElement) => void } | null)} deps.versions the
 *   open record's history (record mode's Versions view), or null when none is open
 */
export default function startPanels(deps) {
  const { post, versions } = deps;
  let outline = [];
  let head = null;
  // the tool panel (ui/tool-panel/controller.js): started below, once its views can draw
  let tools = null;
  const show = (name) => tools.show(name);
  const current = () => tools?.active();
  const renderVersions = wireVersions(versions);
  const renderPage = wirePage(deps);
  const browseRoot = wireBrowse({ ...deps, show });
  const pageOutline = $('page-outline');
  pageOutline.addEventListener('reveal', ({ detail }) => post('sc:reveal', detail));

  tools = startTools({
    panel: $('tools'),
    header: $('header'),
    views: [
      { id: 'properties', label: 'Properties', el: $('live') },
      { id: 'outline', label: 'Outline', el: $('panel-outline') },
      {
        id: 'browse', label: 'Files', el: $('panel-browse'), onShow: browseRoot,
      },
      { id: 'page', label: 'Page', el: $('panel-page') },
      {
        id: 'versions', label: 'Versions', el: $('panel-versions'), onShow: renderVersions,
      },
    ],
  });

  return {
    show,
    /** Whether a panel is the one on screen. */
    showing: (name) => current() === name,
    /** What the bridge reported about the page now in the app. */
    page(msg) {
      outline = Array.isArray(msg.outline) ? msg.outline : [];
      head = msg.head && typeof msg.head === 'object' ? msg.head : null;
      pageOutline.records = outline;
      renderPage(head, outline);
      if (current() === 'browse') browseRoot();
    },
    /**
     * Something was selected in the app (or in Outline), a record or one of its fields: show its
     * form, or its versions if they're open.
     */
    selected(path, field = '') {
      pageOutline.selectedPath = path;
      pageOutline.selectedField = field || '';
      show(current() === 'versions' ? 'versions' : 'properties');
    },
    /** The record in Properties changed (its form is ready): Versions follows it. */
    recordOpened() {
      if (current() === 'versions') renderVersions();
    },
  };
}
