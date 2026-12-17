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
/* eslint-disable import/no-unresolved, import/prefer-default-export, no-underscore-dangle */
import { html, nothing } from 'da-lit';

/** Renders a `Guidance` (see `guidance.js`) in place of the screen. */
export function guidancePanel({
  tone, title, body, steps = [], link,
}) {
  const stepList = steps.length
    ? html`<ol class="guidance-steps">${steps.map((step) => html`<li>${step}</li>`)}</ol>`
    : nothing;
  const action = link
    ? html`<p class="guidance-link"><a href=${link.href} target="_blank" rel="noopener">${link.label}</a></p>`
    : nothing;
  return html`
    <section class="guidance" data-tone=${tone} role="status" aria-live="polite">
      <h1 class="guidance-title"><span class="guidance-dot" aria-hidden="true"></span>${title}</h1>
      <p>${body}</p>
      ${stepList}
      ${action}
    </section>`;
}
