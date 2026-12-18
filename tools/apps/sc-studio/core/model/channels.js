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
 * The channels beside a record in record mode: the rows of the site's "channels" (or "previews")
 * sheet, the devices they name, and the record the address points at. Pure, so it is tested
 * without a browser.
 */
import { servedUrl } from '../routes.js';

export const DEVICES = {
  phone: { w: 390, h: 844 },
  tablet: { w: 820, h: 1180 },
  desktop: { w: 1280, h: 800 },
  kiosk: { w: 1080, h: 1920 },
  car: { w: 1280, h: 480 },
};

/**
 * The record: Studio's own hash when it names one (the record switcher reloads Studio on a new
 * hash; DA's shell ignores hash changes), else DA's context, else whatever the hash has.
 * @param {{ path?: string, org?: string, repo?: string }} [context] DA's
 * @param {string} hash \`window.location.hash\`
 */
export function resolveDoc(context, hash) {
  const fromHash = String(hash ?? '').replace(/^#/, '');
  const own = fromHash.split('/').filter(Boolean).length >= 3 ? fromHash : '';
  const full = own || (context?.path && context.path.split('/').length > 3
    ? context.path : fromHash || context?.path || '');
  const [, org, site, ...rest] = full.replace(/\.html$/, '').split('/');
  return {
    org: org || context?.org, site: site || context?.repo, path: `/${rest.join('/')}`,
  };
}

/** A channel's URL for a record on a tier, tokens filled, as the site serves it. */
export function fillChannel(template, doc, tier) {
  return servedUrl(template
    .replaceAll('{tier}', tier)
    .replaceAll('{tld}', tier === 'live' ? 'live' : 'page')
    .replaceAll('{path}', doc.path)
    .replaceAll('{slug}', doc.path.split('/').pop())
    .replaceAll('{org}', doc.org)
    .replaceAll('{site}', doc.site));
}

/** https, or http://localhost while Studio itself runs locally. */
export function allowedUrl(url, local) {
  return /^https:\/\//.test(url || '') || (local && /^http:\/\/localhost[:/]/.test(url || ''));
}

/**
 * The channel rows for a record's model: the "channels" sheet, else "previews"; rows with a
 * label, an allowed URL and a known device; local apps first, since they have your code changes.
 * Rows for other models are left out, unless none is for this one.
 * @param {object} config the site's DA config
 * @param {string} schema the record's model, '' when unknown
 * @param {boolean} local Studio itself runs locally
 */
export function channelsFor(config, schema, local) {
  const rows = (config?.channels ?? config?.previews)?.data ?? [];
  const all = rows
    .map((r) => ({ ...r, device: (r.device || 'phone').trim().toLowerCase() }))
    .filter((r) => r.label && allowedUrl(r.url, local) && DEVICES[r.device])
    .sort((a, b) => Number(/^http:/.test(b.url)) - Number(/^http:/.test(a.url)));
  const mine = all.filter((r) => !r.schema || !schema || r.schema === schema);
  return mine.length ? mine : all;
}
