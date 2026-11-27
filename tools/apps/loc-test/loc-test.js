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
/* eslint-disable no-underscore-dangle, no-await-in-loop, no-restricted-syntax */
/* eslint-disable import/no-unresolved, no-console, class-methods-use-this */
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { LitElement, html, nothing } from 'da-lit';
import {
  createCore, createApi, createConnectorHost, createBrowserRuntime, fetchFromToken,
} from '../../deps/da-translation-core/core.js';
import { DaMerge, canonicalize } from '../../deps/da-translation-core/canonicalize.js';
import {
  DEFAULT_SETTINGS, SETTINGS_KEY, normalizeSettings, resolveDevBase, stringify, settingsProblems,
  persistableSettings, blankCredentials, needsConfirmation,
} from './fixtures.js';
import {
  setupConfig, loadConfig, testConnection, status, planTranslate, executePlan, advanceOnce,
  showJob, cleanup,
} from './steps.js';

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
  await loadStyle(`${NX}/styles/styles.css`);
  [nexter, sl, styles] = await Promise.all([
    getStyle(`${NX}/styles/styles.css`),
    getStyle(`${NX}/public/sl/styles.css`),
    getStyle(import.meta.url),
  ]);
} catch (e) {
  console.warn('Failed to load styles:', e);
}

const SETTING_FIELDS = [
  ['org', 'Org'],
  ['site', 'Site'],
  ['gateway', 'Gateway URL'],
  ['devBase', 'Dev connector base'],
  ['source', 'Source location'],
  ['target', 'Target location'],
  ['sourceLanguage', 'Source language'],
  ['targetLanguage', 'Target language'],
  ['allowlist', 'Org allowlist (comma-separated, optional)'],
  ['connector', 'Connector id'],
  ['options', 'Connector options (JSON object)'],
  ['credentials', 'Credentials (JSON list of {field, value}, masked)', 'password'],
];

const STEPS = [
  { id: 'a', label: 'a. Set up test config' },
  { id: 'b', label: 'b. Load config + tree' },
  { id: 'c', label: 'c. Test connection' },
  { id: 'd', label: 'd. Status' },
  { id: 'e', label: 'e. Plan translate' },
  { id: 'f', label: 'f. Execute and advance' },
  { id: 'g', label: 'g. Show job record and returned page' },
  { id: 'h', label: 'h. Clean up' },
];

function loadSettings() {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
  } catch {
    return normalizeSettings();
  }
}

function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(persistableSettings(settings)));
  } catch {
    console.warn('Settings were not saved.');
  }
}

class LocTestApp extends LitElement {
  static properties = {
    token: { attribute: false },
    user: { attribute: false },
    _confirm: { state: true },
    _settings: { state: true },
    _runs: { state: true },
    _plan: { state: true },
    _refs: { state: true },
  };

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [nexter, sl, styles].filter(Boolean);
    this._settings = loadSettings();
    this._runs = {};
    this._plan = null;
    this._refs = [];
    this._confirm = null;
    this._core = null;
    this._coreKey = null;
  }

  context() {
    const settings = normalizeSettings(this._settings);
    if (settingsProblems(settings).length) {
      this._core?.connectors?.dispose?.();
      this._core = null;
      this._api = null;
      this._coreKey = null;
      return {
        settings, core: null, api: null, token: this.token,
      };
    }
    const allowlist = settings.allowlist.split(',').map((entry) => entry.trim()).filter(Boolean);
    const key = JSON.stringify(settings);
    if (this._coreKey !== key) {
      this._core?.connectors?.dispose?.();
      const fetchWithToken = fetchFromToken(this.token, { gateway: settings.gateway });
      const connectors = createConnectorHost({
        org: settings.org,
        gateway: settings.gateway,
        fetch: fetchWithToken,
        runtime: createBrowserRuntime({ document }),
        devBaseUrl: resolveDevBase(settings),
      });
      const merge = new DaMerge({
        DOMParser, Node, document, canonicalize,
      });
      this._core = createCore({
        org: settings.org,
        fetch: fetchWithToken,
        merge,
        canonicalize,
        connectors,
        gateway: settings.gateway,
        ...(this.user ? { user: this.user } : {}),
        ...(allowlist.length ? { allowlist } : {}),
      });
      this._api = createApi({ org: settings.org, fetch: fetchWithToken });
      this._coreKey = key;
    }
    return {
      settings, core: this._core, api: this._api, token: this.token,
    };
  }

  setRun(id, patch) {
    this._runs = { ...this._runs, [id]: { ...this._runs[id], ...patch } };
  }

  async run(id, work) {
    const started = Date.now();
    this.setRun(id, { running: true, result: null, error: null });
    try {
      const result = await work(this.context());
      this.setRun(id, { running: false, result, ms: Date.now() - started });
      return result;
    } catch (error) {
      this.setRun(id, {
        running: false, error: error?.message ?? String(error), ms: Date.now() - started,
      });
      return null;
    }
  }

  onSetting(key, value) {
    if (['org', 'site'].includes(key) && value !== this._settings[key]) {
      this._plan = null;
      this._refs = [];
    }
    this._settings = { ...this._settings, [key]: value };
    saveSettings(this._settings);
  }

  resetSettings() {
    this._plan = null;
    this._refs = [];
    this._settings = { ...DEFAULT_SETTINGS };
    saveSettings(this._settings);
  }

  async runSetup() {
    const result = await this.run('a', setupConfig);
    if (result?.ok) {
      this._settings = { ...this._settings, credentials: blankCredentials(this._settings) };
      saveSettings(this._settings);
    }
  }

  async runPlan() {
    const outcome = await this.run('e', (ctx) => planTranslate(ctx));
    this._plan = outcome?.plan ?? null;
  }

  async runExecute(options = {}) {
    if (!this._plan) {
      this.setRun('f', { error: 'No plan. Run step e first.' });
      return;
    }
    const log = [];
    this._confirm = null;
    const outcome = await this.run('f', (ctx) => executePlan(ctx, this._plan, {
      ...options,
      onLog: (entry) => {
        log.push(entry);
        this.setRun('f', { log: [...log] });
      },
    }));
    if (outcome?.refs) this._refs = outcome.refs;
    if (outcome?.needsConfirmation) this._confirm = { kind: 'plan' };
    else if (outcome?.pending?.length) this._confirm = { kind: 'jobs', pending: outcome.pending };
  }

  async runAdvance(confirmDestructive) {
    if (!this._refs.length) {
      this.setRun('f', { error: 'No job. Run step f first.' });
      return;
    }
    this._confirm = null;
    await this.run('f', async (ctx) => {
      const results = [];
      for (const ref of this._refs) {
        const result = await advanceOnce(ctx, ref, { confirmDestructive });
        results.push({ ref, result });
        const waiting = needsConfirmation(result.job);
        if (waiting.length && !confirmDestructive) {
          this._confirm = { kind: 'jobs', pending: [{ ref, items: waiting }] };
        }
      }
      return { ok: results.every((entry) => entry.result.ok !== false), advanced: results };
    });
  }

  async runConfirm() {
    const confirm = this._confirm;
    if (!confirm) return;
    if (confirm.kind === 'plan') {
      await this.runExecute({ confirm: true });
      return;
    }
    const items = confirm.pending.flatMap((entry) => entry.items);
    await this.runAdvance(items);
  }

  async runShow() {
    await this.run('g', (ctx) => showJob(ctx, this._refs));
  }

  renderResult(id) {
    const run = this._runs[id];
    if (!run) return nothing;
    const unavailable = run.result?.ok === false
      && stringify(run.result).includes('"code": "not-implemented"');
    return html`
      <div class="result" data-testid="result-${id}">
        ${run.running ? html`<p class="status">Running...</p>` : nothing}
        ${unavailable ? html`<p class="notice" data-testid="unavailable-${id}">Not available yet: core has not implemented this method (C2).</p>` : nothing}
        ${run.error ? html`<p class="error" data-testid="error-${id}">${run.error}</p>` : nothing}
        ${run.result ? html`<p class="status" data-testid="ok-${id}">${run.result.ok === false ? 'ok: false' : 'ok'}${run.ms !== undefined ? ` (${run.ms} ms)` : ''}</p><pre>${stringify(run.result)}</pre>` : nothing}
        ${run.log?.length ? html`<details><summary>Progress log (${run.log.length})</summary><pre>${stringify(run.log)}</pre></details>` : nothing}
      </div>
    `;
  }

  renderStep(step, button) {
    const run = this._runs[step.id];
    const busy = Object.values(this._runs).some((entry) => entry.running);
    return html`
      <section class="step" data-testid="step-${step.id}">
        <h2>${step.label}</h2>
        <div class="actions">
          <button class="accent" data-testid="run-${step.id}" ?disabled=${busy}
            @click=${button}>${run?.running ? 'Running...' : 'Run'}</button>
          ${step.id === 'f' ? html`<button data-testid="advance-f" ?disabled=${busy}
            @click=${() => this.runAdvance()}>Advance once</button>` : nothing}
          ${step.id === 'f' && this._confirm ? html`<button data-testid="confirm-f" ?disabled=${busy}
            @click=${() => this.runConfirm()}>Confirm destructive</button>` : nothing}
        </div>
        ${this.renderResult(step.id)}
      </section>
    `;
  }

  render() {
    const settings = this._settings;
    const handlers = {
      a: () => this.runSetup(),
      b: () => this.run('b', loadConfig),
      c: () => this.run('c', testConnection),
      d: () => this.run('d', status),
      e: () => this.runPlan(),
      f: () => this.runExecute(),
      g: () => this.runShow(),
      h: () => this.run('h', cleanup),
    };
    return html`
      <header><h1>Loc test app</h1>
        <p>Exercises the translation core end to end. Not the dashboard. Works only under /msm-next-checks/.</p>
      </header>
      <section class="settings" data-testid="settings">
        <h2>Settings</h2>
        <div class="fields">
          ${SETTING_FIELDS.map(([key, label, type]) => html`
            <label><span>${label}</span>
              <input type="${type || 'text'}" data-testid="setting-${key}" autocomplete="off"
                .value=${settings[key] ?? ''}
                @input=${(e) => this.onSetting(key, e.target.value)}></label>`)}
        </div>
        <button data-testid="reset-settings" ?disabled=${Object.values(this._runs).some((entry) => entry.running)} @click=${() => this.resetSettings()}>Reset to defaults</button>
        <p class="hint">Plan: ${this._plan ? 'ready' : 'none'}. Jobs: ${this._refs.length ? this._refs.map((ref) => ref.jobId).join(', ') : 'none'}.</p>
      </section>
      ${STEPS.map((step) => this.renderStep(step, handlers[step.id]))}
    `;
  }
}

customElements.define('loc-test-app', LocTestApp);

(async function init() {
  const { context, token } = await DA_SDK;
  const app = document.createElement('loc-test-app');
  app.token = token;
  const sdkUser = context?.user;
  app.user = typeof sdkUser === 'string' ? sdkUser : sdkUser?.email || sdkUser?.name || sdkUser?.id;
  document.body.append(app);
}());
