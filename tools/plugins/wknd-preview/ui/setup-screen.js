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
import { html } from 'da-lit';

/**
 * Shown when the page is opened on its own without a record: what this is, how to add it to
 * DA Live, and a form to preview a published record instead.
 */

const field = (name, label, value, extra = {}) => html`
  <label class="setup-field">
    <span>${label}</span>
    <input name=${name} .value=${value ?? ''} required autocomplete="off" spellcheck="false"
      placeholder=${extra.placeholder ?? ''} pattern=${extra.pattern ?? '.*'}>
  </label>`;

/**
 * @param {object} opts
 * @param {string} opts.appUrl this page, for the library row
 * @param {URLSearchParams} opts.params current query, to keep what was typed
 */
export function setupScreen({ appUrl, params }) {
  const row = [
    ['title', 'WKND preview'],
    ['path', appUrl],
    ['experience', 'split-view'],
  ];
  return html`
    <section class="setup" aria-labelledby="setup-title">
      <p class="setup-kicker">Structured Content preview extension</p>
      <h1 id="setup-title">WKND preview</h1>
      <p class="setup-lede">
        Shows a WKND Structured Content record the way it appears on the WKND Adventures site. Opened from
        the DA Live form editor, it follows every edit live, before you save.
      </p>
      <p class="setup-status">
        Not connected: this page was opened on its own, so no editor is sending it a record.
      </p>

      <h2>Use it in the structured content editor</h2>
      <ol class="setup-steps">
        <li>In DA Live, open <b>Config › Extensions › Structured content extensions</b> for the site and add this row to the <code>sc-library</code> sheet:
          <dl class="setup-row">
            ${row.map(([key, value]) => html`<div><dt>${key}</dt><dd><code>${value}</code></dd></div>`)}
          </dl>
        </li>
        <li>Open a record in the structured content editor and choose <b>WKND preview</b> above the fields. It opens next to the fields, so you edit and preview side by side.</li>
      </ol>

      <h2>How it works</h2>
      <p>
        The editor loads this page in a frame and sends it the record over <code>postMessage</code>:
        once when the record opens, then after every change. The page renders whatever arrives;
        the editor's <b>JSON Preview</b> shows the same data. Nothing is saved or published from here.
      </p>

      <h2>Or preview a published record</h2>
      <form class="setup-form" method="get">
        ${field('org', 'Organization', params.get('org'), { placeholder: 'my-org' })}
        ${field('site', 'Site', params.get('site'), { placeholder: 'my-site' })}
        ${field('path', 'Record path', params.get('path'), { placeholder: '/forms/adventures/costa-rica-surf', pattern: '/.*' })}
        <button type="submit" class="setup-submit">Show the record</button>
      </form>
      <p class="setup-note">Reads the previewed version from aem.page, so the site must allow this page's origin (CORS). For building your own preview extension, see the <a href="https://github.com/adobe-rnd/aem-apps/tree/main/tools/plugins/wknd-preview#readme" target="_blank" rel="noopener">README</a>.</p>
    </section>`;
}
