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
/* eslint-disable import/no-unresolved */
import { html, nothing } from 'da-lit';
import { loadStyle } from 'https://da.live/nx2/utils/utils.js';
import { buildHash } from '../utils/route.js';
import { icon } from '../utils/icons.js';

// The app's top bar, rendered by each screen into its own shadow root so the screen styles its
// controls. Screens adopt `headerStyle` after the canvas style (ui/shared/canvas/).
export const headerStyle = await loadStyle(import.meta.url);

const DIVIDER = html`<span class="divider" aria-hidden="true"></span>`;

// The gear at the end of the bar opens the site picker.
function renderSite({ org, site, onChangeSite }) {
  const key = `${org}/${site}`;
  return html`
    <button type="button" class="nx-action-btn-icon change-site" title="Change site (${key})"
      aria-label="Change site, ${key}" aria-haspopup="dialog"
      @click=${onChangeSite}>${icon({ name: 'settings' })}</button>`;
}

// An endpoint's bar, as the Schema Editor's: back to the list, the endpoint as the title and its
// `status`, `search` centered as on the list, then `end` and the site gear.
export function renderHeader({
  org, site, endpoint, onChangeSite, status, search, end,
}) {
  return html`
    <header class="bar centered-bar">
      <div class="group group-start">
        <a class="nx-action-btn-icon back" href=${buildHash({ org, site })} title="All endpoints"
          aria-label="Back to all endpoints">${icon({ name: 'chevronLeft' })}</a>
        <h1 class="title">${endpoint}</h1>
        ${status ?? nothing}
      </div>
      <div class="group group-center">${search ?? nothing}</div>
      <div class="group group-end">
        ${end ?? nothing}
        ${site ? html`
          ${end ? html`<span class="divider site-divider" aria-hidden="true"></span>` : nothing}
          ${renderSite({ org, site, onChangeSite })}` : nothing}
      </div>
    </header>`;
}

// Like da.live browse's Site Settings: icon and label, ahead of New. Opens the site picker.
function renderSiteButton({ org, site, onChangeSite }) {
  const key = `${org}/${site}`;
  return html`
    <button type="button" class="nx-action-btn-quiet toolbar-btn site-btn"
      title="Change site (${key})" aria-label="Change site, ${key}" aria-haspopup="dialog"
      @click=${onChangeSite}>${icon({ name: 'settings' })}<span class="label">${key}</span></button>`;
}

// The endpoint list's bar, as da.live browse: the title, `search` centered, then `sort`, the
// site and `end` (New).
export function renderBrowseHeader({
  org, site, onChangeSite, search, sort, end,
}) {
  return html`
    <header class="bar centered-bar browse-bar">
      <div class="group group-start"><h1 class="title">Endpoints</h1></div>
      <div class="group group-center">${search ?? nothing}</div>
      <div class="group group-end">
        ${sort ? html`${sort}${DIVIDER}` : nothing}
        ${site ? renderSiteButton({ org, site, onChangeSite }) : nothing}
        ${end ? html`${site ? DIVIDER : nothing}${end}` : nothing}
      </div>
    </header>`;
}
