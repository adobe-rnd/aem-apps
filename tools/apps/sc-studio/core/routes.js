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
 * The Structured Content API: a site's records and query index by tier
 * (`${SC_API}/<tier>/<org>/<site>/query.json`). Experimental, not a supported product API.
 */
export const SC_API = 'https://sc-api.adobeaem.workers.dev';

/** Experience Workspace's DA admin API: a site's source, listings, configs and versions. */
export const DA_ADMIN = 'https://admin.da.live';

/** AEM's admin API for Edge Delivery sites (status, preview, live), and its ping. */
export const AEM_ADMIN = 'https://admin.hlx.page';

/** AEM's API for Helix 6 (Source Bus) sites: their source, versions, media, preview and live. */
export const AEM_API = 'https://api.aem.live';

/** The record as the delivery serves it, by tier (`${DA_SC}/<tier>/<org>/<site>/<path>`). */
export const DA_SC = 'https://da-sc.adobeaem.workers.dev';

/** Experience Workspace's translation service (Google), as its translation app calls it. */
export const DA_TRANSLATE = 'https://translate.da.live';

/**
 * Multi-site Management (aem-apps): rollout and translation across a site's locations. Served
 * from aem-apps' `msm-next` branch, as its README gives the app; move to main when it ships there.
 */
export const msmAppUrl = (org, site) => `https://da.live/app/adobe-rnd/aem-apps/tools/apps/msm-next/msm-next?ref=msm-next#/${org}/${site}`;

/** Where a site page opens in the app: the same path, index as /. */
export function pageUrl(origin, path) {
  const clean = path.replace(/\/index$/, '/') || '/';
  return `${origin}${clean}`;
}

/**
 * A filled channel URL as the site serves it: an index document is its folder, so a path that ends
 * in /index ends in / instead (aem.page answers /index with 404). The query is kept as it is, so an
 * app that takes the record path there (?p={path}) still gets it whole.
 */
export function servedUrl(url) {
  const [base, ...rest] = String(url).split(/(?=[?#])/);
  return base.replace(/\/index$/, '/') + rest.join('');
}

/**
 * The URL of a record in the app, from the site's channels: the first row for its schema on
 * this app.
 */
export function channelUrl(rows, {
  schema, path, org, site,
}, origin, tier = 'preview') {
  const slug = path.split('/').pop();
  const fill = (row) => servedUrl(String(row?.url ?? '')
    .replaceAll('{tier}', tier).replaceAll('{tld}', 'page').replaceAll('{path}', path)
    .replaceAll('{slug}', slug)
    .replaceAll('{org}', org)
    .replaceAll('{site}', site));
  const onApp = (url) => {
    try {
      return new URL(url).origin === origin;
    } catch {
      return false; // not a URL
    }
  };
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => !row?.schema || row.schema === schema)
    .map(fill)
    .find(onApp) ?? '';
}

/** Studio's ref for the code it runs now: local from `aem up`, a branch from its host, or none. */
function studioRef(host) {
  const branch = /^([a-z0-9-]+)--aem-apps--adobe-rnd\./.exec(host)?.[1];
  if (host === 'localhost') return 'local';
  return branch && branch !== 'main' ? branch : '';
}

// Experience Workspace runs at author.aem.live and da.live. Links back into it (browse, Studio,
// Schema Editor) go to the one that frames Studio, so an author never changes host mid-task.
const EW_HOSTS = ['https://author.aem.live', 'https://da.live'];

/**
 * The Experience Workspace origin framing Studio: its frame ancestors, else the referrer;
 * author.aem.live if neither says. adapters/shell.js passes the browser's.
 */
export function ewOrigin(ancestors = [], referrer = '') {
  let from = '';
  try { from = referrer ? new URL(referrer).origin : ''; } catch { /* not a URL */ }
  return [...ancestors, from].find((o) => EW_HOSTS.includes(o)) || EW_HOSTS[0];
}

/**
 * A record in SC Studio, on the code Studio runs now: ?ref=local from `aem up`, the branch
 * from an aem.page/aem.live host, main otherwise. `from` is the app page it was opened from,
 * for record mode's Open in visual editor.
 */
export function studioRecordUrl(org, site, path, host, { from = '', ew = ewOrigin() } = {}) {
  const ref = studioRef(host);
  const query = [ref && `ref=${ref}`, from && `from=${encodeURIComponent(from)}`].filter(Boolean).join('&');
  return `${ew}/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio${query ? `?${query}` : ''}#/${org}/${site}${path}`;
}

/** An app page in Studio's page mode, with `record` open in the rail (Open in visual editor). */
export function studioPageUrl(app, record, host, ew = ewOrigin()) {
  const ref = studioRef(host);
  return `${ew}/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio?${ref ? `ref=${ref}&` : ''}app=${encodeURIComponent(app)}&record=${encodeURIComponent(record)}`;
}

/**
 * A record's model in Experience Workspace's own schema editor (adobe-rnd/aem-apps
 * schema-editor, GA): Studio edits records, the product edits their models. Without `name`, the
 * site's models.
 */
export function schemaEditorUrl(org, site, name, ew = ewOrigin()) {
  const model = name ? `/schemas/${encodeURIComponent(name)}` : '';
  return `${ew}/app/adobe-rnd/aem-apps/tools/apps/schema-editor/schema-editor#/${org}/${site}${model}`;
}
