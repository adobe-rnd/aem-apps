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
import { icon } from '../utils/icons.js';
import '../endpoint-menu/endpoint-menu.js';

// The app's top bar, as in the GraphQL Endpoints app. The host adopts `headerStyle` after the
// canvas style (ui/shared/canvas/).
export const headerStyle = await loadStyle(import.meta.url);

// Like the GraphQL Endpoints app's site button: the site's name with a globe (its org in the
// tooltip), at the end of the bar. Opens the site picker.
function renderSiteButton({ org, site, onChangeSite }) {
  const key = `${org}/${site}`;
  return html`
    <button type="button" class="nx-action-btn-quiet toolbar-btn site-btn"
      title="Change site (${key})" aria-label="Change site, ${key}" aria-haspopup="dialog"
      @click=${onChangeSite}>${icon({ name: 'globe' })}<span class="label">${site}</span></button>`;
}

// As the GraphQL Endpoints app's endpoint bar: "GraphQL Endpoint" and the endpoint, which switches
// to another endpoint of the site, then the site at the end. No bottom border.
export function renderHeader({
  org, site, endpoint, endpoints, onChangeSite, onEndpointChange,
}) {
  return html`
    <header class="bar title-bar">
      <div class="group group-start">
        ${endpoint ? html`
          <h1 class="title-label">GraphQL Endpoint</h1>
          <gqi-endpoint-menu .endpoint=${endpoint} .endpoints=${endpoints}
            @endpoint-change=${onEndpointChange}></gqi-endpoint-menu>` : html`
          <h1 class="title">GraphiQL</h1>`}
      </div>
      <div class="group group-end">${site ? renderSiteButton({ org, site, onChangeSite }) : nothing}</div>
    </header>`;
}
