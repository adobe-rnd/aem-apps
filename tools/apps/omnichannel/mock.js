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
/* global globalThis */
// In-memory backend for demos and tests (?mock=1). State survives reloads in localStorage.
const KEY = 'omni-links-mock';
const STORE = '/.da/omni/links.json';

const initialPage = () => ({
  heroTitle: 'The all-in-one platform',
  heroSubtitle: 'Everything your team needs in one place',
  stats: [['20K+', 'Customers'], ['5M', 'Orders per year']],
  ctaHeading: 'Start your free trial',
  pricing: 'Plans start at $19',
});

const row = (key, value) => `<div><div><h3>${key}</h3></div><div>${value}</div></div>`;
const p = (text) => `<p>${text}</p>`;
const ul = (items) => `<ul>${items.map((item) => `<li>${item}</li>`).join('')}</ul>`;

export function pageHtml(page) {
  return `<body><header></header><main>
<div><div class="hp-hero"><div><div><h1>${page.heroTitle}</h1><h2>${page.heroSubtitle}</h2>
<p><img src="https://content.da.live/mock/hero.jpg"></p><p><a href="/register">Try for free</a></p></div></div></div></div>
<div><div class="hp-stats">${page.stats.map(([v, l]) => `<div><div>${v}</div><div>${l}</div></div>`).join('')}</div></div>
<div><div class="hp-pricing"><div><div>${page.pricing}</div></div></div></div>
<div><div class="hp-cta banner"><div><div><h2>${page.ctaHeading}</h2><p><strong><a href="/register">Get started</a></strong></p></div></div></div></div>
</main><footer></footer></body>`;
}

const form = (meta) => `<div class="da-form">${Object.entries(meta).map(([k, v]) => row(k, p(v))).join('')}</div>`;

export function emailHtml(page, prefix = 'Email version: ') {
  return `<body><header></header><main><div>
${form({
    title: `${prefix}${page.heroTitle}`, 'x-schema-name': 'channel-email', sourcePage: '/', channel: 'email', governanceRules: 'brand_voice.writing-style.email-output',
  })}
<div class="channel-email">${row('subject', p(`${prefix}${page.heroTitle}`))}${row('preheader', p(page.heroSubtitle))}
${row('order', ul(['hp-hero', 'hp-stats', 'hp-cta']))}${row('hp-hero', ul(['self://#hp-hero-1']))}
${row('hp-stats', ul(page.stats.map((_, i) => `self://#hp-stats-${i + 2}`)))}${row('hp-cta', ul(['self://#hp-cta-9']))}</div>
<div class="hp-hero hp-hero-1">${row('title', p(page.heroTitle))}${row('subtitle', p(page.heroSubtitle))}</div>
${page.stats.map(([v, l], i) => `<div class="hp-stats hp-stats-${i + 2}">${row('value', p(v))}${row('label', p(l))}</div>`).join('')}
<div class="hp-cta hp-cta-9">${row('variant', p('banner'))}${row('heading', p(page.ctaHeading))}</div>
</div></main><footer></footer></body>`;
}

export function appHtml(page) {
  return `<body><header></header><main><div>
${form({
    title: page.heroTitle, 'x-schema-name': 'channel-app', sourcePage: '/', sourceBlock: 'hp-hero', channel: 'app',
  })}
<div class="channel-app">${row('title', p(page.heroTitle))}${row('subtitle', p(page.heroSubtitle))}</div>
</div></main><footer></footer></body>`;
}

function initialState() {
  const page = initialPage();
  return {
    files: {
      '/index.html': pageHtml(page),
      '/omnichannel/email/index.html': emailHtml(page),
      '/omnichannel/app/index.html': appHtml(page),
    },
    page,
    json: {},
  };
}

export function createMockBackend({ storage = globalThis.localStorage, setPrompt } = {}) {
  let state;
  try {
    state = JSON.parse(storage?.getItem(KEY)) ?? initialState();
  } catch {
    state = initialState();
  }
  const persist = () => storage?.setItem(KEY, JSON.stringify(state));

  return {
    mode: 'mock',
    async listDocs(folder) {
      return Object.keys(state.files).filter((path) => path.startsWith(`${folder}/`)).sort();
    },
    async read(path) { return state.files[path] ?? null; },
    async readJson(path) { return state.json[path] ?? null; },
    async writeJson(path, data) { state.json[path] = data; persist(); },
    async canWrite() { return true; },
    site: { org: 'demo', repo: 'site' },
    async readConfig() {
      return state.config ?? {
        ':names': ['data', 'library'],
        data: {
          total: 0, limit: 0, offset: 0, data: [],
        },
        library: {
          total: 0, limit: 0, offset: 0, data: [],
        },
      };
    },
    async writeConfig(config) { state.config = config; persist(); },
    async listSkills() { return ['omni-link', 'push-to-app', 'push-to-email']; },
    async status(path) { return state.web?.[path] ?? { preview: null, live: null }; },
    async preview(path) {
      state.web = state.web ?? {};
      state.web[path] = { ...(state.web[path] ?? { live: null }), preview: { url: `#preview:${path}`, at: new Date().toUTCString() } };
      persist();
    },
    async publish(path) {
      await this.preview(path);
      state.web[path].live = { url: `#live:${path}`, at: new Date().toUTCString() };
      persist();
    },
    editUrl: (path) => `#edit:${path}`,
    formUrl: (path) => `#form:${path}`,
    async prompt(text) {
      if (setPrompt) { setPrompt(text); return 'chat'; }
      try { await navigator.clipboard.writeText(text); } catch { /* demo only */ }
      return 'clipboard';
    },
    // Demo helpers
    simulate: {
      'Edit hero title on the page': () => {
        state.page.heroTitle = `${state.page.heroTitle.replace(/ \(v\d+\)$/, '')} (v${Date.now() % 1000})`;
        state.files['/index.html'] = pageHtml(state.page);
      },
      'Edit pricing on the page (not linked)': () => {
        state.page.pricing = `Plans start at $${19 + (Date.now() % 10)}`;
        state.files['/index.html'] = pageHtml(state.page);
      },
      'Edit the email doc by hand': () => {
        state.files['/omnichannel/email/index.html'] = state.files['/omnichannel/email/index.html']
          .replace(/<h3>preheader<\/h3><\/div><div><p>[^<]*/, '<h3>preheader</h3></div><div><p>Hand-tuned preheader');
      },
      'Run push-to-email and push-to-app (re-sync)': () => {
        state.files['/omnichannel/email/index.html'] = emailHtml(state.page);
        state.files['/omnichannel/app/index.html'] = appHtml(state.page);
        // Like the real skills: register the link with an empty snapshot, so the app takes a new
        // baseline.
        const store = state.json[STORE];
        if (Array.isArray(store?.data)) {
          store.data = store.data.map((link) => ({
            ...link, snapshot: '', targetHash: '', localEdits: 'false',
          }));
        }
      },
      'Delete the stats block on the page': () => {
        state.page.stats = [];
        state.files['/index.html'] = pageHtml(state.page).replace(/<div><div class="hp-stats"><\/div><\/div>/, '');
      },
      'Reset demo': () => { state = initialState(); },
    },
    afterSimulate: persist,
  };
}
