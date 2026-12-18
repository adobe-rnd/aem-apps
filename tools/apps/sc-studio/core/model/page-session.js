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
 * What page mode decides from what the app tells it (bridge.js's `sc:page`): which Experience
 * Workspace site it reads, whether that site lists the app, the records on the page, and the
 * line that says so. Pure, so it is tested without a browser.
 */
import { LOCAL_HOST } from './address.js';

const SITE = /^([a-z0-9-]+)\/([a-z0-9-]+)$/i;

/** The org and site an app names (`<meta name="sc:site" content="org/site">`), or null. */
export function parseSite(text) {
  const [, org, site] = SITE.exec(text ?? '') ?? [];
  return org ? { org, site } : null;
}

/** Origins of a site's channel URLs (its "channels" sheet, else "previews"), tokens filled in. */
export function channelOrigins(config, org, site) {
  const rows = (config?.channels ?? config?.previews)?.data ?? [];
  return rows.flatMap((r) => ['page', 'live'].map((tld) => String(r.url ?? '')
    .replaceAll('{org}', org).replaceAll('{site}', site).replaceAll('{tld}', tld)
    .replace(/\{[a-z]+\}/g, 'x')))
    .map((url) => { try { return new URL(url).origin; } catch { return null; } })
    .filter(Boolean);
}

/** Whether an app may be edited: it runs on localhost, or the site's channels list its origin. */
export function appIsAllowed(config, org, site, origin) {
  return LOCAL_HOST.test(new URL(origin).hostname)
    || channelOrigins(config, org, site).includes(origin);
}

/** The records on the page as { path, label }, named as the app shows them (for Publish). */
export function pageRecords(records, labels) {
  return (Array.isArray(records) ? records : [])
    .filter((path) => typeof path === 'string' && path.startsWith('/'))
    .map((path) => ({
      path,
      label: (typeof labels?.[path] === 'string' && labels[path]) || path.split('/').pop(),
    }));
}

/**
 * The status line, and the address bar's tooltip, for a page that passed the check.
 * @returns {{ status: string, title: string }}
 */
export function pageSummary(org, site, count, edit) {
  const here = `${count} ${count === 1 ? 'record' : 'records'} on this page`;
  return {
    title: `${org}/${site} · ${here}`,
    status: `${org}/${site} · ${here} · ${edit ? 'click anything to edit it' : 'previewing'}`,
  };
}
