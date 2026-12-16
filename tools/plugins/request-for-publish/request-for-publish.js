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
/* eslint-disable no-underscore-dangle, import/no-unresolved, no-console */
/* eslint-disable class-methods-use-this, function-paren-newline */
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { LitElement, html, nothing } from 'da-lit';
import {
  resolveWorkflowConfig,
  previewContent,
  submitPublishRequest,
  resendPublishRequest,
  withdrawPublishRequest,
  getUserEmail,
  checkExistingRequest,
} from './utils.js';
import { DA_FOLDER_REFUSAL, isDaFolderPath } from '../../shared/da-folder.js';

// Super Lite (sl-*) — Spectrum-aligned controls for DA; pairs with S2 tokens in CSS.
// NX style pipeline matches other da.live shell apps: nx.js loadStyle + getStyle.
const NX = 'https://da.live/nx2';
let nexter = null;
let sl = null;
let styles = null;
try {
  const [{ default: getStyle }, { loadStyle, getColorScheme }] = await Promise.all([
    import(`${NX}/public/utils/styles.js`),
    import(`${NX}/scripts/nx.js`),
  ]);
  document.documentElement.style.colorScheme = getColorScheme() === 'dark-scheme' ? 'dark' : 'light';
  await Promise.all([
    loadStyle(`${NX}/styles/styles.css`),
    loadStyle(`${NX}/public/sl/styles.css`),
  ]);
  await import(`${NX}/public/sl/components.js`);
  [nexter, sl, styles] = await Promise.all([
    getStyle(`${NX}/styles/styles.css`),
    getStyle(`${NX}/public/sl/styles.css`),
    getStyle(import.meta.url),
  ]);
} catch (e) {
  console.warn('Failed to load styles:', e);
}

// RUM helper – safely fires a checkpoint if the RUM script is loaded
function sampleRUM(checkpoint, data = {}) {
  try {
    window.hlx?.rum?.sampleRUM?.(checkpoint, data);
  } catch { /* noop */ }
}

function getContextOrgSite(context = {}) {
  return {
    org: context.org || '',
    site: context.site || context.repo || '',
  };
}

function normalizeContext(context = {}) {
  return {
    ...context,
    ...getContextOrgSite(context),
    path: context.path.replace(/\.html$/, ''),
  };
}

class RequestForPublishPlugin extends LitElement {
  static properties = {
    context: { attribute: false },
    path: { attribute: false },
    token: { attribute: false },
    _isLoading: { state: true },
    _isSubmitting: { state: true },
    _message: { state: true },
    _userEmail: { state: true },
    _approvers: { state: true },
    _cc: { state: true },
    _approversSource: { state: true },
    _submitted: { state: true },
    _existingRequest: { state: true },
    _isResending: { state: true },
    _notificationsOff: { state: true },
    _isWithdrawing: { state: true },
    _withdrawn: { state: true },
    _commentsRequired: { state: true },
    _commentsMinLength: { state: true },
    _submitPhase: { state: true },
  };

  constructor() {
    super();
    this._isLoading = true;
    this._isSubmitting = false;
    this._message = null;
    this._userEmail = '';
    this._approvers = [];
    this._cc = [];
    this._approversSource = '';
    this._submitted = false;
    this._existingRequest = null;
    this._isResending = false;
    this._notificationsOff = false;
    this._isWithdrawing = false;
    this._withdrawn = false;
    this._commentsRequired = false;
    this._commentsMinLength = 10;
    this._supportContact = '';
    this._submitPhase = '';
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [nexter, sl, styles].filter(Boolean);
    this.init();
  }

  get contentPath() {
    // Remove org/site prefix to get the content path
    return this.path.replace(/^\/[^/]+\/[^/]+/, '');
  }

  get previewUrl() {
    // Build AEM preview URL: https://main--<site>--<org>.aem.page/<path>
    const { org, site } = getContextOrgSite(this.context);
    const path = this.contentPath?.replace(/\/index$/, '') || '';
    return `https://main--${site}--${org}.aem.page${path}`;
  }

  get diffUrl() {
    // Use the Page Status diff tool with embed mode for clean iframe display
    // https://tools.aem.live/tools/page-status/diff.html?org={org}&site={site}&path={path}&embed=true
    const { org, site } = getContextOrgSite(this.context);
    return `https://tools.aem.live/tools/page-status/diff.html?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}&path=${encodeURIComponent(this.contentPath)}`;
  }

  get _submitButtonLabel() {
    if (this._submitPhase === 'previewing') return 'Previewing content...';
    if (this._submitPhase === 'waiting') return 'Site is busy, waiting...';
    if (this._submitPhase === 'submitting') return 'Submitting request...';
    return 'Request Publish';
  }

  get requesterPendingRequestsUrl() {
    const { org, site } = getContextOrgSite(this.context);
    return `https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-inbox/publish-requests-inbox?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}&requester=true`;
  }

  get setupUrl() {
    const { org, site } = getContextOrgSite(this.context);
    return `https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup?org=${encodeURIComponent(org)}&site=${encodeURIComponent(site)}`;
  }

  async init() {
    this._isLoading = true;

    // Fetch user email from Adobe IMS profile
    this._userEmail = await getUserEmail(this.token);

    // Detect approvers for this content path
    const { org, site } = getContextOrgSite(this.context);
    const result = await resolveWorkflowConfig(this.contentPath, org, site, this.token);
    this._approvers = result.approvers || [];
    this._cc = result.cc || [];
    this._approversSource = result.source || 'unknown';
    this._commentsRequired = result.commentsRequired || false;
    this._commentsMinLength = result.commentsMinLength ?? 10;
    this._supportContact = result.supportContact || '';
    this._notificationsOff = result.notificationsDisabled === true;

    if (result.accentColor) {
      this.style.setProperty('--pw-accent', result.accentColor);
    }
    if (result.accentColorHover) {
      this.style.setProperty('--pw-accent-hover', result.accentColorHover);
    }

    // Show error if config is missing or no matching rule found
    if (result.source === 'unregistered' || result.source === 'no-config') {
      this._isLoading = false;
      return;
    }
    if (result.error) {
      this._message = { type: 'error', text: result.error };
      this._isLoading = false;
      return;
    }

    // Check if there's already a pending request for this path by this user
    if (this._userEmail) {
      try {
        this._existingRequest = await checkExistingRequest(
          org, site, this.contentPath, this._userEmail, this.token,
        );
      } catch (error) {
        // The worker says the site is busy.
        this._message = { type: 'error', text: error.message };
      }
    }

    // Sample RUM enhancer if the RUM script is loaded
    window.hlx?.rum?.sampleRUM?.enhance?.();

    sampleRUM('request-for-publish:loaded', { source: this.contentPath });
    this._isLoading = false;
  }

  async handleSubmit() {
    if (this._isSubmitting) return;
    this._isSubmitting = true;
    this._message = null;

    // A .da folder holds site config and request data: never previewed or requested.
    if (isDaFolderPath(this.contentPath)) {
      this._isSubmitting = false;
      this._message = { type: 'error', text: DA_FOLDER_REFUSAL };
      return;
    }

    const textarea = this.shadowRoot.querySelector('#comment');
    const comment = (textarea?.value ?? '').trim();

    if (this._commentsRequired && comment.length < this._commentsMinLength) {
      this._isSubmitting = false;
      this._message = { type: 'error', text: `Please provide a description of at least ${this._commentsMinLength} characters.` };
      return;
    }

    const authorEmail = this._userEmail;
    if (!authorEmail) {
      this._isSubmitting = false;
      this._message = { type: 'error', text: 'Could not determine your email. Please try again.' };
      return;
    }

    const { org, site } = getContextOrgSite(this.context);

    // Preview content first so .aem.page is up to date for approvers. On Helix 6
    // a failed preview stops the request; legacy sites send it anyway, as before.
    this._submitPhase = 'previewing';
    const preview = await previewContent(org, site, this.contentPath, this.token, {
      onWait: (ms) => { this._submitPhase = ms ? 'waiting' : 'previewing'; },
    });
    if (!preview.success && preview.backend === 'hlx6') {
      this._isSubmitting = false;
      this._submitPhase = '';
      const text = preview.busy ? `The request was not sent. ${preview.error}`
        : `${preview.error}. The request was not sent.`;
      this._message = { type: 'error', text };
      return;
    }

    this._submitPhase = 'submitting';
    const result = await submitPublishRequest(
      {
        org,
        site,
        path: this.contentPath,
        previewUrl: this.previewUrl,
        authorEmail,
        comment,
        approvers: this._approvers,
        cc: this._cc,
      },
      this.token,
    );

    this._isSubmitting = false;
    this._submitPhase = '';

    if (result.success) {
      this._submitted = true;
      const next = this._notificationsOff ? 'Approvers will find it in their inbox.' : 'Approvers have been notified.';
      this._message = { type: 'success', text: `Publish request sent! ${next}` };
    } else {
      this._message = { type: 'error', text: result.message };
    }
  }

  async handleResend() {
    if (this._isResending) return;
    this._isResending = true;
    this._message = null;

    const { org, site } = getContextOrgSite(this.context);

    const result = await resendPublishRequest(
      {
        org,
        site,
        path: this.contentPath,
        previewUrl: this.previewUrl,
        authorEmail: this._userEmail,
        approvers: this._approvers,
        cc: this._cc,
      },
      this.token,
    );

    this._isResending = false;

    if (result.success) {
      this._message = { type: 'success', text: 'Publish request re-sent to approvers.' };
    } else {
      this._message = { type: 'error', text: result.message };
    }
  }

  async handleWithdraw() {
    if (this._isWithdrawing) return;
    this._isWithdrawing = true;
    this._message = null;

    const { org, site } = getContextOrgSite(this.context);

    const result = await withdrawPublishRequest(
      org, site, this.contentPath, this._userEmail, this.token,
    );

    this._isWithdrawing = false;

    if (result.success) {
      this._existingRequest = null;
      this._withdrawn = true;
    } else {
      this._message = { type: 'error', text: result.error || 'Failed to withdraw request.' };
    }
  }

  renderLoading() {
    return html`
      <div class="loading-container" role="status" aria-live="polite" aria-busy="true">
        <div class="spectrum-loading-indicator" aria-hidden="true"></div>
        <p class="loading-label">Loading…</p>
      </div>
    `;
  }

  renderMessage() {
    if (!this._message) return nothing;
    return html`<div class="message ${this._message.type}">${this._message.text}</div>`;
  }

  renderExistingRequest() {
    const actionDisabled = this._isResending || this._isWithdrawing;
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--neutral">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 15a1 1 0 1 1 1-1 1 1 0 0 1-1 1Zm1-4.5a1 1 0 0 1-2 0v-4a1 1 0 0 1 2 0Z" fill="currentColor"/></svg>
        </div>
        <h3 class="status-heading">Request Pending</h3>
        <p class="status-body">You already have a pending publish request for this content. Please wait while your request is reviewed.</p>

        <section class="review-card">
          <dl class="detail-list">
            <div class="detail-row">
              <dt>Content</dt>
              <dd><code>${this._existingRequest.path}</code></dd>
            </div>
            <div class="detail-row">
              <dt>Approver</dt>
              <dd><code>${this._existingRequest.approver}</code></dd>
            </div>
            <div class="detail-row">
              <dt>Status</dt>
              <dd><code>${this._existingRequest.status}</code></dd>
            </div>
          </dl>
        </section>

        ${this.renderMessage()}

        <div class="status-actions">
          ${this._notificationsOff ? nothing : html`<sl-button
            class="pw-fill-accent"
            @click=${this.handleResend}
            ?disabled=${actionDisabled}
          >
            ${this._isResending ? 'Resending...' : 'Resend Publish Request'}
          </sl-button>`}
          <sl-button
            class="pw-fill-negative"
            @click=${this.handleWithdraw}
            ?disabled=${actionDisabled}
          >
            ${this._isWithdrawing ? 'Withdrawing...' : 'Withdraw Publish Request'}
          </sl-button>
        </div>

        ${this._supportContact ? html`<p class="status-note">If your content owner is away, contact <a href="mailto:${this._supportContact}">${this._supportContact}</a> for assistance with content approvals.</p>` : nothing}
      </div>
    `;
  }

  renderSetupNeeded() {
    const unregistered = this._approversSource === 'unregistered';
    const reason = unregistered
      ? 'This site isn\'t registered for the publish workflow yet.'
      : 'This site has no approver rules yet.';
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--neutral">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 15a1 1 0 1 1 1-1 1 1 0 0 1-1 1Zm1-4.5a1 1 0 0 1-2 0v-4a1 1 0 0 1 2 0Z" fill="currentColor"/></svg>
        </div>
        <h3 class="status-heading">${unregistered ? 'Site Not Registered' : 'Setup Incomplete'}</h3>
        <p class="status-body">
          ${reason} A config admin for the site needs to finish setup before publish requests can be submitted.
        </p>
        <p class="status-note">
          <a href=${this.setupUrl} target="_blank" rel="noopener" class="action-link">Open publish requests setup</a>
        </p>
      </div>
    `;
  }

  renderWithdrawn() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--success">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 17.5L3.5 11.5l1.41-1.41L9.5 14.67l9.59-9.59L20.5 6.5z" fill="currentColor"/></svg>
        </div>
        <h3 class="status-heading status-heading--success">Request Withdrawn</h3>
        <p class="status-body">Your publish request for <strong>${this.contentPath}</strong> has been withdrawn successfully.</p>
        <p class="status-note">You can submit a new publish request at any time.</p>
      </div>
    `;
  }

  renderSubmitted() {
    return html`
      <div class="status-page">
        <div class="status-icon status-icon--success">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 17.5L3.5 11.5l1.41-1.41L9.5 14.67l9.59-9.59L20.5 6.5z" fill="currentColor"/></svg>
        </div>
        <h3 class="status-heading status-heading--success">Request Sent!</h3>
        <p class="status-body">Your publish request has been sent to the following approvers:</p>

        <section class="review-card">
          <ul class="approvers-list">
            ${this._approvers.map((approver) => html`<li><code>${approver}</code></li>`)}
          </ul>
          ${this._cc.length > 0 ? html`
            <p class="review-card-title cc-title">CC'd</p>
            <ul class="approvers-list">
              ${this._cc.map((email) => html`<li><code>${email}</code></li>`)}
            </ul>
          ` : nothing}
        </section>

        ${this.renderMessage()}
        <p class="status-note">${this._notificationsOff
    ? 'The list below only shows pending requests. Ask your approver for the outcome.'
    : 'You will receive an email when your request is approved or rejected.'}</p>
        <p class="status-note">
          <a target="_blank" rel="noopener" href="${this.requesterPendingRequestsUrl}" class="action-link">
            <svg class="action-icon" viewBox="0 0 18 18"><path d="M15.5 1h-13A1.5 1.5 0 0 0 1 2.5v13A1.5 1.5 0 0 0 2.5 17h13a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 15.5 1Zm.5 14.5a.5.5 0 0 1-.5.5h-13a.5.5 0 0 1-.5-.5v-13a.5.5 0 0 1 .5-.5h13a.5.5 0 0 1 .5.5v13ZM13 4.5a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 0-.354.854L9.793 6.5 5.146 11.146a.5.5 0 0 0 .708.708L10.5 7.207l1.646 1.647A.5.5 0 0 0 13 8.5v-4Z"/></svg>
            View all my pending publish requests
          </a>
        </p>
      </div>
    `;
  }

  renderForm() {
    return html`
      <div class="form-container">
        <header class="form-header">
          <p class="form-subtitle">Submit this website update for approval</p>
        </header>

        <section class="review-card">
          <h4 class="review-card-title">Request Details</h4>
          <dl class="detail-list">
            <div class="detail-row">
              <dt>Page</dt>
              <dd><code>${this.contentPath}</code></dd>
            </div>
            <div class="detail-row">
              <dt>Requested by</dt>
              <dd><code>${this._userEmail}</code></dd>
            </div>
            <div class="detail-row">
              <dt>Preview</dt>
              <dd>
                <a href="${this.previewUrl}" target="_blank" rel="noopener" class="action-link">
                  <svg class="action-icon" viewBox="0 0 18 18"><path d="M15.5 1h-13A1.5 1.5 0 0 0 1 2.5v13A1.5 1.5 0 0 0 2.5 17h13a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 15.5 1Zm.5 14.5a.5.5 0 0 1-.5.5h-13a.5.5 0 0 1-.5-.5v-13a.5.5 0 0 1 .5-.5h13a.5.5 0 0 1 .5.5v13ZM13 4.5a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 0-.354.854L9.793 6.5 5.146 11.146a.5.5 0 0 0 .708.708L10.5 7.207l1.646 1.647A.5.5 0 0 0 13 8.5v-4Z"/></svg>
                  View Preview
                </a>
              </dd>
            </div>
          </dl>
        </section>

        <section class="review-card">
          <h4 class="review-card-title">Content Changes</h4>
          <p class="review-card-body">Before submitting, please proofread and review your edits. Have you been SMART?</p>
          <ul class="smart-checklist">
            <li><span aria-hidden="true">S</span> Streamline Site Structure</li>
            <li><span aria-hidden="true">M</span> Metadata for SEO</li>
            <li><span aria-hidden="true">A</span> Accessibility compliant</li>
            <li><span aria-hidden="true">R</span> Redirects requested</li>
            <li><span aria-hidden="true">T</span> Tested all links</li>
          </ul>
          <a href="${this.diffUrl}" target="_blank" rel="noopener" class="action-link">
            <svg class="action-icon" viewBox="0 0 18 18"><path d="M16.5 1h-15A1.5 1.5 0 0 0 0 2.5v13A1.5 1.5 0 0 0 1.5 17h15a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 16.5 1ZM9 16H1.5a.5.5 0 0 1-.5-.5V3h8v13Zm8-.5a.5.5 0 0 1-.5.5H10V3h7v12.5Z"/></svg>
            View Existing Page
          </a>
        </section>

        <section class="review-card">
          <h4 class="review-card-title">Will be reviewed by</h4>
          <ul class="approvers-list">
            ${this._approvers.map((approver) => html`<li><code>${approver}</code></li>`)}
          </ul>
          ${this._cc.length > 0 ? html`
            <p class="review-card-title cc-title">CC</p>
            <ul class="approvers-list">
              ${this._cc.map((email) => html`<li><code>${email}</code></li>`)}
            </ul>
          ` : nothing}
        </section>

        <div class="form-group">
          <label for="comment">Please provide a description of your website content changes and reason for the content update.${this._commentsRequired ? html` <span class="required-marker">*</span>` : nothing}</label>
          <sl-textarea
            id="comment"
            placeholder="Overview of the website updates and context for the content update request."
            rows="3"
          ></sl-textarea>
          ${this._commentsRequired ? html`<span class="field-hint">Minimum ${this._commentsMinLength} characters required.</span>` : nothing}
        </div>

        ${this.renderMessage()}

        <div class="form-actions">
          <sl-button
            class="pw-fill-accent"
            @click=${() => this.handleSubmit()}
            ?disabled=${this._isSubmitting}
          >
            ${this._submitButtonLabel}
          </sl-button>
        </div>
      </div>
    `;
  }

  render() {
    if (this._isLoading) {
      return this.renderLoading();
    }

    if (this._approversSource === 'unregistered' || this._approversSource === 'no-config') {
      return this.renderSetupNeeded();
    }

    if (this._withdrawn) {
      return this.renderWithdrawn();
    }

    if (this._submitted) {
      return this.renderSubmitted();
    }

    if (this._existingRequest) {
      return this.renderExistingRequest();
    }

    return this.renderForm();
  }
}

customElements.define('request-for-publish', RequestForPublishPlugin);

/**
 * Self-initialize when loaded as HTML (fullsize-dialog mode)
 * This runs when the script is loaded directly via the HTML file
 */
(async function initAsDialog() {
  console.log('[Request Publish Plugin] Initializing...');

  // Only run if we're in a browser context with a body
  if (typeof window === 'undefined' || !document.body) {
    console.log('[Request Publish Plugin] No window or body, skipping');
    return;
  }

  try {
    // Wait for DA SDK
    console.log('[Request Publish Plugin] Waiting for DA SDK...');
    const { context: sdkContext, token } = await DA_SDK;
    const context = normalizeContext(sdkContext);
    console.log('[Request Publish Plugin] Got SDK context:', context);

    const { org, site, path } = context;

    // Create and append the component
    const cmp = document.createElement('request-for-publish');
    cmp.context = context;
    cmp.path = `/${org}/${site}${path}`;
    cmp.token = token;

    console.log('[Request Publish Plugin] Appending component to body');
    document.body.append(cmp);
  } catch (error) {
    console.error('[Request Publish Plugin] Initialization error:', error);
  }
}());

/**
 * DA Plugin export - for Sidekick panel mode (not currently used)
 * @param {Object} sdk - The DA SDK with context, token, actions
 * @returns {Object} Plugin configuration
 */
export default async function init({ context: sdkContext, token }) {
  const context = normalizeContext(sdkContext);
  return {
    title: 'Request Publish',
    searchEnabled: false,
    panel: {
      render: (container) => {
        const { org, site, path } = context;
        const cmp = document.createElement('request-for-publish');
        cmp.context = context;
        cmp.path = `/${org}/${site}${path}`;
        cmp.token = token;
        container.append(cmp);
      },
    },
  };
}
