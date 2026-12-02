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

// The site's name with a globe, ahead of New (its org in the tooltip). Opens the site picker.
function renderSiteButton({
  org, site, onChangeSite, disabled,
}) {
  const key = `${org}/${site}`;
  return html`
    <button type="button" class="nx-action-btn-quiet toolbar-btn site-btn"
      title="Change site (${key})" aria-label="Change site, ${key}" aria-haspopup="dialog"
      ?disabled=${disabled} @click=${onChangeSite}>${icon({ name: 'globe' })}<span class="label">${site}</span></button>`;
}

// The bar both screens share, as da.live browse: `start`, `search` centered, then `controls`, the
// site and `end`, a divider before `end`. `locked` (while saving or deleting) makes all but `end`
// inert, so only `end` (its pending Save, or New) stays focusable; `end` handles its own state.
function renderBar({
  start, search, controls, org, site, onChangeSite, end, locked = false,
}) {
  return html`
    <header class="bar centered-bar">
      <div class="group group-start" ?inert=${locked}>${start}</div>
      <div class="group group-center" ?inert=${locked}>${search ?? nothing}</div>
      <div class="group group-end">
        <div class="lockable" ?inert=${locked}>
          ${controls ?? nothing}
          ${site ? renderSiteButton({
    org, site, onChangeSite, disabled: locked,
  }) : nothing}
        </div>
        ${site && end ? html`<span class="divider" aria-hidden="true"></span>` : nothing}
        ${end ?? nothing}
      </div>
    </header>`;
}

// An endpoint's bar, as the Schema Editor's: back to the list, the endpoint as the title and its
// `status`; `controls` (as "Included only") and `end` (Discard and Save).
export function renderHeader({
  org, site, endpoint, status, ...rest
}) {
  return renderBar({
    ...rest,
    org,
    site,
    start: html`
      <a class="nx-action-btn-icon back" href=${buildHash({ org, site })} title="All endpoints"
        aria-label="Back to all endpoints">${icon({ name: 'chevronLeft' })}</a>
      <h1 class="title">${endpoint}</h1>
      ${status ?? nothing}`,
  });
}

// The endpoint list's bar: the title and `end` (New). The column headings sort.
export const renderBrowseHeader = (options) => renderBar({
  ...options,
  start: html`<h1 class="title">GraphQL Endpoints</h1>`,
});
