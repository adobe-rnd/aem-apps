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
const ALLOWED_TAGS = new Set([
  'a', 'b', 'br', 'code', 'em', 'h2', 'h3', 'h4', 'img', 'mark', 'p', 'small', 'span', 'strong',
]);

function isSafeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (raw.startsWith('/') && !raw.startsWith('//')) return true;
  try {
    const parsed = new URL(raw, window.location.href);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = String(html || '');
  const clean = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.cloneNode(true);
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = node.tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) {
      const frag = document.createDocumentFragment();
      [...node.childNodes].forEach((c) => { const n = clean(c); if (n) frag.appendChild(n); });
      return frag;
    }
    const el = document.createElement(tag);
    if (node.hasAttribute('class')) el.setAttribute('class', node.getAttribute('class'));
    if (tag === 'a') {
      const href = node.getAttribute('href');
      if (isSafeUrl(href)) el.setAttribute('href', href);
    }
    if (tag === 'img') {
      const src = node.getAttribute('src');
      if (!isSafeUrl(src)) return null;
      el.setAttribute('src', src);
      el.setAttribute('alt', node.getAttribute('alt') || '');
    }
    [...node.childNodes].forEach((c) => { const n = clean(c); if (n) el.appendChild(n); });
    return el;
  };
  const wrap = document.createElement('div');
  [...template.content.childNodes].forEach((c) => {
    const n = clean(c);
    if (n) wrap.appendChild(n);
  });
  return wrap.innerHTML;
}

const $ = (id) => document.getElementById(id);

let daCtx = null;
let daToken = null;
let daActions = null;

const state = {
  suggestions: [
    {
      terms: 'docs, documentation, guide, help',
      suggestion: 'Documentation & Guides',
      badge: 'Guide',
      url: '/docs',
      navigate: true,
      html: '<strong>Documentation &amp; Guides</strong><small>Browse setup guides and references</small>',
    },
    {
      terms: 'contact, support, sales',
      suggestion: 'Contact Us',
      badge: 'Featured',
      url: '/contact',
      navigate: false,
      html: '<strong>Contact Us</strong><small>Get in touch with our team</small>',
    },
  ],
  fragmentRules: [
    { terms: 'promo, featured', mode: 'html', value: '<h3>Featured Resource</h3><p>Learn more or <a href="/contact">get in touch</a>.</p>' },
    { terms: 'guide', mode: 'fragment', value: '/fragments/promo' },
  ],
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

function configSlug() {
  const manual = String($('sc-config-name')?.value || '').trim();
  if (manual) {
    return manual.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }
  const url = String($('sc-search-url')?.value || '').trim();
  if (!url) return '';
  try {
    const path = new URL(url, window.location.origin).pathname;
    const seg = path.split('/').filter(Boolean).pop() || '';
    return seg.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  } catch { return ''; }
}

function sheetNames() {
  const slug = configSlug();
  return {
    suggestions: slug ? `search-${slug}-suggestions.json` : 'search-suggestions.json',
    featured: slug ? `search-${slug}-featured.json` : 'search-featured.json',
  };
}

function buildFeaturedRules() {
  return state.fragmentRules
    .map((r) => {
      const terms = r.terms.split(',').map((t) => t.trim()).filter(Boolean);
      const val = r.value.trim();
      if (!terms.length || !val) return null;
      return { terms, [r.mode]: val };
    })
    .filter(Boolean);
}

function buildConfigRows() {
  const isFaceted = $('sc-block-name').value === 'Site Search';
  const engine = $('sc-engine').value;
  const useWorker = engine === 'worker' || engine === 'hybrid';
  const usePagefind = engine === 'pagefind' || engine === 'hybrid';
  const rows = [];
  const addons = [];

  if (isFaceted) {
    let provider = 'pagefind';
    if (engine === 'worker') provider = 'client';
    else if (engine === 'hybrid') provider = 'hybrid';
    rows.push(['provider', provider]);
    if (!useWorker) rows.push(['client-enabled', 'false']);
    else rows.push(['source', $('sc-source').value.trim() || '/query-index.json']);
  } else if (useWorker) {
    rows.push(['source', $('sc-source').value.trim() || '/query-index.json']);
  } else {
    rows.push(['client-enabled', 'false']);
  }

  if (usePagefind) {
    addons.push('pagefind');
    const bundle = $('sc-pagefind-bundle').value.trim();
    if (isFaceted) rows.push(['bundle', bundle || '/pagefind/pagefind.js']);
    else if (bundle && bundle !== '/pagefind/pagefind.js') rows.push(['pagefind-bundle', bundle]);
    rows.push([isFaceted ? 'limit' : 'pagefind-limit', $('sc-pagefind-limit').value || '12']);
    const origin = $('sc-pagefind-origin').value.trim();
    if (isFaceted) rows.push(['result-origin', origin || 'local']);
    else if (origin && origin !== 'local') rows.push(['pagefind-origin', origin]);
  }

  if ($('sc-use-suggestions').checked) {
    addons.push('suggestions');
    const sheet = $('sc-suggestion-sheet').value.trim();
    const fields = ($('sc-suggestion-fields').value.trim() || 'title')
      .split(',').map((f) => f.trim()).filter(Boolean);
    const limit = Number($('sc-suggestion-limit').value) || 8;
    if (isFaceted) {
      if (sheet) rows.push(['suggestions-sheet', sheet]);
      rows.push(['suggestions', fields.join(',')]);
      rows.push(['suggestion-limit', String(limit)]);
    } else {
      if (sheet) rows.push(['suggestion-sheet', sheet]);
      if (fields.length) rows.push(['suggestion-fields', fields.join(',')]);
      rows.push(['suggestion-limit', String(limit)]);
    }
  }

  if ($('sc-use-fragments').checked) {
    addons.push('fragments');
    const slots = $('sc-fragment-slots').value.trim();
    const rules = buildFeaturedRules();
    if (slots) rows.push([isFaceted ? 'allow-slots' : 'fragment-slots', slots]);
    if (rules.length) {
      const featured = `/${sheetNames().featured}`;
      if (isFaceted) rows.push(['featured-sheet', featured]);
      else rows.push(['fragment-sheet', featured]);
    }
  }

  if ($('sc-use-ui').checked) {
    const uiMod = $('sc-ui-module').value.trim();
    if (uiMod) rows.push(['ui-module', uiMod]);
    rows.push(['renderer', $('sc-renderer').value]);
  }

  rows.push(['pageSize', $('sc-page-size').value || '12']);
  const includePaths = $('sc-paths').value.trim();
  if (includePaths) rows.push(['paths', includePaths]);
  const excludePaths = $('sc-exclude-paths').value.trim();
  if (excludePaths) rows.push(['exclude-paths', excludePaths]);
  if (!isFaceted && addons.length) rows.unshift(['addons', addons.join(', ')]);
  return rows;
}

function buildBlockTableHtml(rows) {
  const blockName = $('sc-block-name').value.replace(/\s*\(.*\)$/, '');
  const body = rows
    .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
    .join('');
  return `<table><thead><tr><th colspan="2">${escapeHtml(blockName)}</th></tr></thead><tbody>${body}</tbody></table>`;
}

function buildBlockDivHtml(rows) {
  const cls = $('sc-block-name').value.replace(/\s*\(.*\)$/, '').toLowerCase().replace(/\s+/g, '-');
  const inner = rows
    .map(([k, v]) => `  <div><div>${escapeHtml(k)}</div><div>${escapeHtml(v)}</div></div>`)
    .join('\n');
  return `<div class="${cls}">\n${inner}\n</div>`;
}

function buildSheetJson() {
  const data = state.suggestions
    .filter((s) => s.suggestion.trim() || s.html.trim())
    .map((s) => {
      const row = {
        terms: s.terms.trim(),
        suggestion: s.suggestion.trim(),
        badge: s.badge.trim(),
        html: s.html.trim(),
      };
      if (s.url.trim()) row.url = s.url.trim();
      if (s.navigate) row.navigate = true;
      return row;
    });
  return JSON.stringify({
    total: data.length,
    offset: 0,
    limit: data.length,
    ':type': 'sheet',
    data,
  }, null, 2);
}

function renderOutput() {
  const engine = $('sc-engine').value;
  $('sc-worker-fields').hidden = engine === 'pagefind';
  $('sc-pagefind-fields').hidden = engine === 'worker';
  $('sc-ui-fields').hidden = !$('sc-use-ui').checked;
  $('sc-suggestions-fields').hidden = !$('sc-use-suggestions').checked;
  $('sc-fragments-fields').hidden = !$('sc-use-fragments').checked;

  const names = sheetNames();
  $('sc-sheet-hint').textContent = configSlug()
    ? `Sheets for this search: ${names.suggestions} + ${names.featured}`
    : 'Using default sheets: search-suggestions.json + search-featured.json';
  $('sc-suggestions-file').textContent = `(${names.suggestions})`;
  $('sc-output-file').textContent = names.suggestions;

  const rows = buildConfigRows();
  $('sc-table-preview').innerHTML = buildBlockTableHtml(rows);
  $('sc-json-preview').textContent = buildSheetJson();
}

function renderSuggestionRows() {
  const container = $('sc-suggestion-rows');
  container.innerHTML = state.suggestions.map((item, idx) => `
    <div class="sc-dyn-row is-suggestion" data-idx="${idx}">
      <label>Terms (comma-separated)
        <input type="text" data-field="terms" value="${escapeHtml(item.terms)}">
      </label>
      <label>Query Text (<code>suggestion</code>)
        <input type="text" data-field="suggestion" value="${escapeHtml(item.suggestion)}">
      </label>
      <label>Badge
        <input type="text" data-field="badge" value="${escapeHtml(item.badge)}">
      </label>
      <label>URL (optional direct link)
        <div class="sc-input-row">
          <input type="text" data-field="url" value="${escapeHtml(item.url)}">
          <button type="button" data-browse="suggestion" class="sc-btn-sm">Browse…</button>
        </div>
      </label>
      <label class="sc-dyn-full">Custom HTML
        <input type="text" data-field="html" value="${escapeHtml(item.html)}">
      </label>
      <label class="sc-check sc-dyn-full">
        <input type="checkbox" data-field="navigate" ${item.navigate ? 'checked' : ''}>
        <span>Navigate directly to URL on select</span>
      </label>
      <div class="sc-dyn-actions">
        <div class="sc-preview-pill">${sanitizeHtml(item.html || escapeHtml(item.suggestion))}</div>
        <button type="button" data-remove="suggestion" class="sc-btn-sm">Remove</button>
      </div>
    </div>`).join('');
}

function renderFragmentRows() {
  const container = $('sc-fragment-rows');
  container.innerHTML = state.fragmentRules.map((rule, idx) => `
    <div class="sc-dyn-row is-suggestion" data-idx="${idx}">
      <label>Trigger Terms (comma-separated)
        <input type="text" data-rule-field="terms" value="${escapeHtml(rule.terms)}">
      </label>
      <label>Injection Type
        <select data-rule-field="mode">
          <option value="fragment" ${rule.mode === 'fragment' ? 'selected' : ''}>Fragment URL (/fragments/...)</option>
          <option value="html" ${rule.mode === 'html' ? 'selected' : ''}>Inline HTML (banner/header)</option>
          <option value="slot" ${rule.mode === 'slot' ? 'selected' : ''}>Page Slot (data-search-slot)</option>
        </select>
      </label>
      <label class="sc-dyn-full">Value (Fragment path, HTML, or Slot name)
        <div class="sc-input-row">
          <input type="text" data-rule-field="value" value="${escapeHtml(rule.value)}">
          ${rule.mode === 'fragment' ? '<button type="button" data-browse="rule" class="sc-btn-sm">Browse…</button>' : ''}
        </div>
      </label>
      <div class="sc-dyn-actions">
        <div class="sc-preview-pill">${rule.mode === 'html' ? sanitizeHtml(rule.value) : `<span><strong>${escapeHtml(rule.mode)}</strong> &rarr; <code>${escapeHtml(rule.value)}</code></span>`}</div>
        <button type="button" data-remove="rule" class="sc-btn-sm">Remove</button>
      </div>
    </div>`).join('');
}

let cachedPaths;
let pickerTarget = null;

async function discoverPaths() {
  if (cachedPaths) return cachedPaths;
  const found = new Map();
  const add = (path, label = '') => {
    if (!path || !path.startsWith('/')) return;
    const clean = path.replace(/\/$/, '') || '/';
    if (!found.has(clean)) found.set(clean, label);
  };

  try {
    const idx = await fetch('/query-index.json?limit=200');
    if (idx.ok) {
      const json = await idx.json();
      (json.data || []).forEach((row) => add(row.path, row.title || 'Index'));
    }
  } catch { /* optional */ }

  try {
    const sm = await fetch('/sitemap.xml');
    if (sm.ok) {
      const xml = await sm.text();
      [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].forEach((m) => {
        try { add(new URL(m[1]).pathname, 'Sitemap'); } catch { /* ignore */ }
      });
    }
  } catch { /* optional */ }

  try {
    const home = await fetch('/');
    if (home.ok) {
      const html = await home.text();
      [...html.matchAll(/href=["']([^"']+)["']/gi)].forEach((m) => {
        try {
          const u = new URL(m[1], window.location.origin);
          if (u.origin === window.location.origin && !/\.(css|js|png|jpg|svg|ico)$/i.test(u.pathname)) {
            add(u.pathname, u.pathname.includes('fragment') ? 'Fragment' : 'Page');
          }
        } catch { /* ignore */ }
      });
    }
  } catch { /* optional */ }

  if (daCtx && daToken) {
    try {
      const frags = await fetch(
        `https://admin.da.live/list/${daCtx.org}/${daCtx.repo}/fragments`,
        { headers: { Authorization: `Bearer ${daToken}` } },
      );
      if (frags.ok) {
        const list = await frags.json();
        list.filter((i) => i.ext === 'html').forEach((i) => {
          add(`/fragments/${i.name}`, 'DA Fragment');
        });
      }
    } catch { /* optional */ }
  }

  cachedPaths = [...found.entries()].sort((a, b) => {
    const aFrag = a[0].includes('fragment') ? 0 : 1;
    const bFrag = b[0].includes('fragment') ? 0 : 1;
    return aFrag - bFrag || a[0].localeCompare(b[0]);
  });
  return cachedPaths;
}

function renderPickerList(filterText = '') {
  const needle = filterText.trim().toLowerCase();
  const items = (cachedPaths || []).filter(([p, label]) => !needle
    || p.toLowerCase().includes(needle)
    || label.toLowerCase().includes(needle));
  $('sc-picker-list').innerHTML = items.length
    ? items.map(([p, label]) => `<li><button type="button" data-pick="${escapeHtml(p)}"><code>${escapeHtml(p)}</code><span>${escapeHtml(label)}</span></button></li>`).join('')
    : '<li><button type="button" disabled>No matching paths found on this origin</button></li>';
}

async function openPicker(targetInfo) {
  pickerTarget = targetInfo;
  $('sc-picker-filter').value = '';
  $('sc-picker-status').textContent = 'Loading site paths…';
  $('sc-picker').showModal();
  await discoverPaths();
  $('sc-picker-status').textContent = `${cachedPaths.length} paths discovered`;
  renderPickerList();
}

function setStatus(message) {
  $('sc-copy-status').textContent = message;
  setTimeout(() => {
    if ($('sc-copy-status').textContent === message) $('sc-copy-status').textContent = '';
  }, 2500);
}

let daReady = false;
let autoSaveTimer = null;
let persistSheets = null;

function scheduleAutoSave() {
  if (!daCtx || !daToken || !daReady || !persistSheets) return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(async () => {
    const btn = $('sc-save-da');
    btn.disabled = true;
    try {
      await persistSheets();
    } catch (error) {
      setStatus(error.message);
    } finally {
      btn.disabled = false;
    }
  }, 1200);
}

function applyPreset(name) {
  if (name === 'worker') {
    $('sc-engine').value = 'worker';
    $('sc-use-suggestions').checked = true;
    $('sc-use-fragments').checked = false;
    $('sc-use-ui').checked = true;
  } else if (name === 'full') {
    $('sc-engine').value = 'pagefind';
    $('sc-use-suggestions').checked = true;
    $('sc-use-fragments').checked = true;
    $('sc-use-ui').checked = true;
  } else if (name === 'pagefind') {
    $('sc-engine').value = 'pagefind';
    $('sc-use-suggestions').checked = true;
    $('sc-use-fragments').checked = false;
    $('sc-use-ui').checked = true;
    $('sc-pagefind-origin').value = 'local';
  }
  renderOutput();
  scheduleAutoSave();
}

function detectDaOrgRepo() {
  const hashMatch = window.location.hash.match(/^#\/([^/]+)\/([^/]+)/);
  if (hashMatch) return { org: hashMatch[1], repo: hashMatch[2] };
  const hostMatch = window.location.hostname.match(
    /^[^-]+--([^-]+(?:-[^-]+)*)--([^.]+)\.aem\.(?:page|live)$/,
  );
  if (hostMatch) return { org: hostMatch[2], repo: hostMatch[1] };
  return null;
}

function updateEnvironmentUi() {
  const inDa = Boolean(daCtx && daToken);
  const canInsert = Boolean(daActions?.sendHTML);
  $('sc-save-da').hidden = !inDa;
  $('sc-insert-da').hidden = !canInsert;
  $('sc-copy-table').hidden = canInsert;
  $('sc-copy-html').hidden = canInsert;
  $('sc-copy-json').hidden = inDa;
  $('sc-download-json').hidden = inDa;
  $('sc-download-featured').hidden = inDa;

  if (inDa) {
    $('sc-da-banner').hidden = true;
    const step3 = canInsert
      ? '<strong>3. Click &ldquo;Insert Block into Page&rdquo;</strong> — inserts directly into this DA page.'
      : '<strong>3. Copy the table</strong> — paste into your search page.';
    $('sc-steps').innerHTML = `
      <li><strong>1. Describe your search</strong> — paste the URL of the search page (e.g. <code>/search/machines</code>).</li>
      <li><strong>2. Sheets auto-save</strong> — saved directly to DA.live on every edit.</li>
      <li>${step3}</li>`;
    return;
  }

  const detected = detectDaOrgRepo();
  if (detected) {
    const slug = ($('sc-search-url')?.value.trim() || '/search').replace(/^\/+/, '') || 'search';
    $('sc-open-da').href = `https://da.live/edit#/${detected.org}/${detected.repo}/${slug}`;
    $('sc-da-banner').hidden = false;
  }
}

document.addEventListener('input', (event) => {
  const { target } = event;
  if (target.id === 'sc-picker-filter') {
    renderPickerList(target.value);
    return;
  }
  if (target.id === 'sc-config-name' || target.id === 'sc-search-url') {
    const sheet = $('sc-suggestion-sheet');
    if (!sheet.value.trim() || /^\/search(-[a-z0-9-]+)?-suggestions\.json$/.test(sheet.value.trim())) {
      sheet.value = `/${sheetNames().suggestions}`;
    }
    updateEnvironmentUi();
  }
  if (target.id === 'sc-block-name') {
    $('sc-ui-module').value = '/blocks/site-search/ui.js';
  }
  const row = target.closest('[data-idx]');
  if (row && target.dataset.field) {
    const idx = Number(row.dataset.idx);
    const val = target.type === 'checkbox' ? target.checked : target.value;
    state.suggestions[idx][target.dataset.field] = val;
    const pill = row.querySelector('.sc-preview-pill');
    const item = state.suggestions[idx];
    pill.innerHTML = sanitizeHtml(item.html || escapeHtml(item.suggestion));
  } else if (row && target.dataset.ruleField) {
    const idx = Number(row.dataset.idx);
    state.fragmentRules[idx][target.dataset.ruleField] = target.value;
    if (target.dataset.ruleField === 'mode') renderFragmentRows();
    else {
      const pill = row.querySelector('.sc-preview-pill');
      const rule = state.fragmentRules[idx];
      pill.innerHTML = rule.mode === 'html'
        ? sanitizeHtml(rule.value)
        : `<span><strong>${escapeHtml(rule.mode)}</strong> &rarr; <code>${escapeHtml(rule.value)}</code></span>`;
    }
  }
  renderOutput();
  scheduleAutoSave();
});

function buildFeaturedJson() {
  const data = state.fragmentRules
    .filter((r) => r.terms.trim() && r.value.trim())
    .map((r) => ({ terms: r.terms.trim(), [r.mode]: r.value.trim() }));
  return JSON.stringify({
    total: data.length,
    offset: 0,
    limit: data.length,
    ':type': 'sheet',
    data,
  }, null, 2);
}

async function saveSheetToDA(filename, jsonString) {
  const { org, repo, ref = 'main' } = daCtx;
  const fd = new FormData();
  fd.append('data', new Blob([jsonString], { type: 'application/json' }), filename);
  const up = await fetch(`https://admin.da.live/source/${org}/${repo}/${filename}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${daToken}` },
    body: fd,
  });
  if (!up.ok) throw new Error(`Upload ${filename} failed (${up.status})`);
  const slug = filename.replace(/\.json$/, '');
  await fetch(`https://admin.hlx.page/preview/${org}/${repo}/${ref}/${slug}.json`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${daToken}`, 'x-auth-token': daToken },
  });
}

persistSheets = async () => {
  const names = sheetNames();
  await saveSheetToDA(names.suggestions, buildSheetJson());
  await saveSheetToDA(names.featured, buildFeaturedJson());
  setStatus(`Auto-saved ${names.suggestions} + ${names.featured}.`);
};

async function loadSheetsFromDA() {
  const { org, repo } = daCtx;
  const headers = { Authorization: `Bearer ${daToken}` };
  const names = sheetNames();
  try {
    const sug = await fetch(`https://admin.da.live/source/${org}/${repo}/${names.suggestions}`, { headers });
    if (sug.ok) {
      const payload = await sug.json();
      if (Array.isArray(payload?.data) && payload.data.length) {
        state.suggestions = payload.data.map((r) => ({
          terms: r.terms || '',
          suggestion: r.suggestion || '',
          badge: r.badge || '',
          url: r.url || '',
          navigate: Boolean(r.navigate),
          html: r.html || '',
        }));
        renderSuggestionRows();
      }
    }
  } catch { /* use defaults */ }

  try {
    const feat = await fetch(`https://admin.da.live/source/${org}/${repo}/${names.featured}`, { headers });
    if (feat.ok) {
      const payload = await feat.json();
      if (Array.isArray(payload?.data) && payload.data.length) {
        state.fragmentRules = payload.data.map((r) => {
          let mode = 'html';
          if (r.fragment) mode = 'fragment';
          else if (r.slot) mode = 'slot';
          return { terms: r.terms || '', mode, value: r[mode] || '' };
        });
        renderFragmentRows();
      }
    }
  } catch { /* use defaults */ }
  renderOutput();
}

async function initDA() {
  updateEnvironmentUi();
  const standalone = new URLSearchParams(window.location.search).get('standalone') === '1';
  if (window.self === window.top && !standalone) {
    const detected = detectDaOrgRepo();
    if (detected) {
      $('sc-da-go').href = `https://da.live/edit#/${detected.org}/${detected.repo}/search`;
      $('sc-da-prompt').showModal();
    }
  }
  try {
    // eslint-disable-next-line import/no-unresolved
    const mod = await import('https://da.live/nx/utils/sdk.js');
    const { context, token, actions } = await mod.default;
    if (context?.org && context?.repo && token) {
      daCtx = context;
      daToken = token;
      daActions = actions || null;
      await loadSheetsFromDA();
      daReady = true;
      updateEnvironmentUi();
      setStatus('Connected to DA.live — changes save automatically.');
    }
  } catch { /* Standalone mode outside DA.live */ }
}

document.addEventListener('click', async (event) => {
  if (event.target.id === 'sc-insert-da' && daActions?.sendHTML) {
    daActions.sendHTML(buildBlockTableHtml(buildConfigRows()));
    setStatus('Inserted block table into the current DA page.');
    return;
  }
  if (event.target.id === 'sc-save-da' && daCtx && daToken) {
    const btn = event.target;
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      const names = sheetNames();
      await saveSheetToDA(names.suggestions, buildSheetJson());
      await saveSheetToDA(names.featured, buildFeaturedJson());
      setStatus(`Saved & previewed ${names.suggestions} + ${names.featured} in ${daCtx.org}/${daCtx.repo}.`);
    } catch (error) {
      setStatus(error.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save Sheets to DA';
    }
    return;
  }
  if (event.target.id === 'sc-da-stay' || event.target.id === 'sc-da-stay-x') {
    $('sc-da-prompt').close();
    return;
  }
  if (event.target.id === 'sc-picker-close') {
    $('sc-picker').close();
    return;
  }
  const pick = event.target.closest('[data-pick]');
  if (pick && pickerTarget) {
    const path = pick.dataset.pick;
    if (pickerTarget.type === 'suggestion') {
      state.suggestions[pickerTarget.idx].url = path;
      renderSuggestionRows();
    } else {
      state.fragmentRules[pickerTarget.idx].value = path;
      renderFragmentRows();
    }
    $('sc-picker').close();
    renderOutput();
    return;
  }
  const browse = event.target.closest('[data-browse]');
  if (browse) {
    const idx = Number(browse.closest('[data-idx]').dataset.idx);
    await openPicker({ type: browse.dataset.browse, idx });
    return;
  }
  const preset = event.target.closest('[data-preset]');
  if (preset) {
    applyPreset(preset.dataset.preset);
    return;
  }
  const remove = event.target.closest('[data-remove]');
  if (remove) {
    const idx = Number(remove.closest('[data-idx]').dataset.idx);
    if (remove.dataset.remove === 'suggestion') {
      state.suggestions.splice(idx, 1);
      renderSuggestionRows();
    } else {
      state.fragmentRules.splice(idx, 1);
      renderFragmentRows();
    }
    renderOutput();
    scheduleAutoSave();
    return;
  }
  if (event.target.id === 'sc-add-suggestion') {
    state.suggestions.push({
      terms: '', suggestion: '', badge: '', url: '', navigate: false, html: '',
    });
    renderSuggestionRows();
    renderOutput();
    scheduleAutoSave();
  } else if (event.target.id === 'sc-add-rule') {
    state.fragmentRules.push({ terms: '', mode: 'fragment', value: '/fragments/promo' });
    renderFragmentRows();
    renderOutput();
    scheduleAutoSave();
  } else if (event.target.id === 'sc-copy-table') {
    const rows = buildConfigRows();
    const html = buildBlockTableHtml(rows);
    const text = rows.map(([k, v]) => `${k}\t${v}`).join('\n');
    if (window.ClipboardItem) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ]);
    } else {
      await navigator.clipboard.writeText(text);
    }
    setStatus('Copied formatted table for DA.live / Google Docs / Word.');
  } else if (event.target.id === 'sc-copy-html') {
    await navigator.clipboard.writeText(buildBlockDivHtml(buildConfigRows()));
    setStatus('Copied block HTML.');
  } else if (event.target.id === 'sc-copy-json') {
    await navigator.clipboard.writeText(buildSheetJson());
    setStatus('Copied search-suggestions.json.');
  } else if (event.target.id === 'sc-download-featured') {
    const data = state.fragmentRules
      .filter((r) => r.terms.trim() && r.value.trim())
      .map((r) => ({ terms: r.terms.trim(), [r.mode]: r.value.trim() }));
    const payload = JSON.stringify({
      total: data.length,
      offset: 0,
      limit: data.length,
      ':type': 'sheet',
      data,
    }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = sheetNames().featured;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Downloaded ${sheetNames().featured}.`);
  } else if (event.target.id === 'sc-download-json') {
    const blob = new Blob([buildSheetJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = sheetNames().suggestions;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Downloaded ${sheetNames().suggestions}.`);
  }
});

renderSuggestionRows();
renderFragmentRows();
renderOutput();
initDA();
