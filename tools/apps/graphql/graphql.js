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
/* eslint-disable no-underscore-dangle, import/no-unresolved */
import { html, LitElement, nothing } from 'da-lit';
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { hashChange, loadStyle } from 'https://da.live/nx2/utils/utils.js';
import { getColorScheme, setConfig } from 'https://da.live/nx2/scripts/nx.js';
import { showToast, VARIANT_ERROR } from 'https://da.live/nx2/blocks/shared/toast/toast.js';
import { core, loadServiceUrl, shellUrl } from './adapters/index.js';
import { buildHash, isSameRoute, toRoute } from './ui/utils/route.js';
import { messageStyle, renderMessage } from './ui/shared/message/message.js';
import { canvasStyle } from './ui/shared/canvas/canvas.js';
import { headerStyle, renderBrowseHeader, renderHeader } from './ui/header/header.js';

const EL_NAME = 'graphql-app';

const [buttonStyle, style] = await Promise.all([
  loadStyle('https://da.live/nx2/styles/buttons.css'),
  loadStyle(import.meta.url),
]);

const setHash = ({ route, replace }) => {
  const url = new URL(window.location.href);
  url.hash = buildHash(route);
  if (replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
};

const showLoadError = () => showToast({
  text: 'Part of the app could not be loaded. Reload the page to try again.',
  variant: VARIANT_ERROR,
});

const isSameSite = (a, b) => a?.org === b?.org && a?.site === b?.site;

// Routes the hash to a screen and loads the site the screens share.
class Graphql extends LitElement {
  static properties = {
    _route: { state: true },
    _site: { state: true },
    _isNew: { state: true },
    _changingSite: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [
      buttonStyle, canvasStyle, headerStyle, messageStyle, style,
    ];
    const unsubscribeHash = hashChange.subscribe((details) => {
      const route = toRoute(details);
      const staleHash = route?.site && window.location.hash !== buildHash(route);
      if (staleHash) setHash({ route, replace: true });
      this.openRoute(route);
    });
    // Unsaved changes, or a save or delete still in progress.
    const onBeforeUnload = (event) => {
      if (this.screen?.dirty || this.screen?.busy) event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    this._teardown = () => {
      unsubscribeHash();
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._teardown?.();
  }

  get screen() {
    return this.shadowRoot.querySelector('gql-endpoint-screen, gql-endpoints-screen');
  }

  async openRoute(route, { isNew, confirmed } = {}) {
    const current = this._route;
    // The first hash event may carry no route, which still has to open the site picker.
    if (this._opened && isSameRoute({ route, other: current })) {
      this._isNew = isNew;
      return;
    }
    // A save or delete in progress holds the screen, as its controls are locked.
    if (this.screen?.busy) {
      setHash({ route: current, replace: true });
      return;
    }
    if (!confirmed && this.screen?.dirty) {
      setHash({ route: current, replace: true });
      if (!await this.screen.confirmLeave() || this._route !== current) return;
      setHash({ route });
    }
    this._opened = true;
    this._route = route;
    this._isNew = isNew;
    if (route?.site) shellUrl.mirror(buildHash(route));
    if (!isSameSite(route, current) || this._site?.error) this._site = undefined;
    if (!route?.site) {
      this.handleChangeSite();
      return;
    }
    if (!this._site) await this.loadSite(route);
  }

  // Until it loads, the site is { org, site, loading: true }: the screen shows its loading state.
  async loadSite(route) {
    this._site = { org: route.org, site: route.site, loading: true };
    const [loaded, serviceUrl] = await Promise.all([
      core.listEndpoints(route),
      loadServiceUrl(route),
    ]);
    if (this._route !== route) return;
    this._site = {
      ...loaded, org: route.org, site: route.site, serviceUrl,
    };
  }

  handleRouteChange({ detail }) {
    const { route, isNew, replace } = detail;
    setHash({ route, replace });
    this.openRoute(route, { isNew, confirmed: true });
  }

  async handleChangeSite() {
    try {
      await import('./ui/shared/site-picker/site-picker.js');
      this._changingSite = true;
    } catch {
      showLoadError();
    }
  }

  handleEndpointsChange({ detail }) {
    this._site = { ...this._site, endpoints: detail.endpoints };
  }

  handleSiteChange({ detail }) {
    this._changingSite = undefined;
    window.location.hash = buildHash(detail);
  }

  renderNoSite() {
    return renderMessage({
      heading: 'No site selected',
      text: 'Choose an organization and site to manage its GraphQL endpoints.',
      action: 'Choose a site',
      onAction: () => this.handleChangeSite(),
    });
  }

  renderSiteMissing() {
    const { org, site } = this._route;
    return renderMessage({
      heading: 'Site not found',
      text: html`No site was found at <strong>${org}/${site}</strong>. Verify the organization
        and site names, or request access from your administrator.`,
      action: 'Change site',
      onAction: () => this.handleChangeSite(),
      role: 'alert',
    });
  }

  renderSiteError() {
    const { org, site } = this._route;
    return renderMessage({
      heading: 'The site could not be loaded',
      text: html`<strong>${org}/${site}</strong> could not be loaded. Check your connection and
        access, then try again.`,
      action: 'Try again',
      onAction: () => this.loadSite(this._route),
      role: 'alert',
    });
  }

  renderScreen() {
    const { endpoint } = this._route;
    if (endpoint) {
      return html`
        <gql-endpoint-screen .site=${this._site} name=${endpoint}
          ?isNew=${!!this._isNew}
          @route-change=${this.handleRouteChange}
          @endpoints-change=${this.handleEndpointsChange}
          @change-site=${this.handleChangeSite}></gql-endpoint-screen>`;
    }
    return html`
      <gql-endpoints-screen .site=${this._site}
        @route-change=${this.handleRouteChange}
        @endpoints-change=${this.handleEndpointsChange}
        @change-site=${this.handleChangeSite}></gql-endpoints-screen>`;
  }

  // The shell's own states, shown in the same canvas as the screens.
  renderState() {
    if (!this._route?.site) return this.renderNoSite();
    if (this._site?.error) return this.renderSiteError();
    return this.renderSiteMissing();
  }

  renderMain() {
    // A screen shows its own loading state, so the page keeps its layout until it fills in.
    const loaded = this._site;
    if (loaded && !loaded.error && (loaded.loading || loaded.found)) return this.renderScreen();
    const { org, site, endpoint } = this._route ?? {};
    const onChangeSite = () => this.handleChangeSite();
    return html`
      ${endpoint
    ? renderHeader({
      org, site, endpoint, onChangeSite,
    })
    : renderBrowseHeader({ org, site, onChangeSite })}
      <div class="content">${this.renderState()}</div>`;
  }

  renderSitePicker() {
    const { org, site } = this._route ?? {};
    return html`
      <gql-site-picker .org=${org} .site=${site}
        @site-change=${this.handleSiteChange}
        @site-cancel=${() => { this._changingSite = undefined; }}></gql-site-picker>`;
  }

  render() {
    return html`
      ${this.renderMain()}
      ${this._changingSite ? this.renderSitePicker() : nothing}`;
  }
}

customElements.define(EL_NAME, Graphql);

document.documentElement.style.colorScheme = getColorScheme() === 'dark-scheme' ? 'dark' : 'light';
// nx2 components (nx-search's and nx-menu's icons) read `codeBase` once, on first load, to build
// `<use href>` URLs, which must be same-origin: point it at the app's `ui/`, whose img/icons/ has
// those icons. Anything that loads them (the lists below, the screens) must load after this.
await setConfig({ codeBase: new URL('ui', import.meta.url).href });
// The adapters fetch through the DA SDK, so wait for the shell's handshake before loading data.
// Both screens are ready before the first route, so either can show its loading state at once.
await Promise.all([
  DA_SDK,
  import('./ui/endpoints-screen/endpoints-screen.js'),
  import('./ui/endpoint-screen/endpoint-screen.js'),
]);
document.body.append(document.createElement(EL_NAME));
