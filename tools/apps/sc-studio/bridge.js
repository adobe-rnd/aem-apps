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
/*
 * SC Studio bridge: makes any web app (Next.js, React, Astro, plain HTML) editable in
 * SC Studio's page mode, the way Universal Editor's cors.js does for UE. A classic
 * script, not a module: Edge Delivery serves code without CORS headers.
 *
 * In the app:
 *   <meta name="sc:site" content="<org>/<site>">        the DA site the records live in
 *   <script src="https://main--aem-apps--adobe-rnd.aem.live/tools/apps/sc-studio/bridge.js" defer></script>
 * and the same markup as Universal Editor:
 *   data-content-path="/folder/record"                  an element rendered from one record
 *   data-aue-prop="<field>" data-aue-type="text|richtext|media" data-aue-label="…"
 * Optional, when the app's prop names differ from the record's fields:
 *   <script type="application/json" id="sc-bridge-config">{"props":{"appName":"field"}}</script>
 *
 * Inert unless SC Studio frames the page. Messages (all carry v: 1):
 *   app -> Studio  sc:ready (no data) · sc:page { site, url, records, labels, outline, head }
 *                  sc:select { path, field, label, kind, inline } · sc:edit { path, field, value }
 *   Studio -> app  sc:connect { edit, accepts } · sc:mode { edit, accepts }
 *                  sc:record { path, data }
 *                  (accepts: the app passed Studio's channels check, so text fields edit on click)
 *                  sc:draft { path, data }  (also re-dispatched as a window "sc:draft" event)
 *                  sc:reveal { path, field }  (Studio's Outline: scroll to it and select it)
 * outline: the records on the page in document order, with their fields; head: the page's title,
 * description, canonical, robots and share image, each with the fields on the page that show the
 * same text (sources), so Studio can say where a value comes from.
 */
(() => {
  if (window.self === window.top || window.scBridge) return;
  window.scBridge = { v: 1 };

  const V = 1;
  const STUDIO = /^https:\/\/[a-z0-9-]+--aem-apps--adobe-rnd\.(preview\.da\.live|aem\.(page|live))$/;
  const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
  // Studio served by `aem up` frames local apps only
  // a copy of the bridge under test, served by `aem up` or by the app itself (not from Studio's own
  // hosts), also trusts a Studio served by `aem up`: a local Studio framed in Experience Workspace
  // can't make the app load a script from localhost (Chrome's local network access)
  const SELF = (() => { try { return new URL(document.currentScript?.src ?? '').origin; } catch { return ''; } })();
  const SELF_LOCAL = LOCAL.test(SELF) || SELF === window.location.origin;
  const allowed = (origin) => STUDIO.test(origin)
    || ((LOCAL.test(window.location.origin) || SELF_LOCAL) && LOCAL.test(origin));
  const INLINE = new Set(['text', 'richtext']);
  const EDIT_MS = 250;

  function readProps() {
    try {
      const props = JSON.parse(document.getElementById('sc-bridge-config')?.textContent || '{}').props ?? {};
      return Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v === 'string'));
    } catch {
      return {};
    }
  }
  const props = readProps();

  let studio = null; // Studio's origin, once it has connected
  let edit = false;
  // Studio has checked this app and takes its edits: start inline edits on click
  let accepts = false;
  let selected = null; // { root, el, path, field }
  // { el, path, field, type, start, base, ready, timer }: editable from the click; `ready` once
  // Studio has sent the record, which it needs before it accepts an edit
  let editing = null;
  let held = null; // an edit finished before its record arrived: { path, field, base, typed }
  let lastPage = '';
  // Edit-mode outlines, switched on and off with `media`: the bridge never sets attributes
  // on elements the app's framework owns (React would report a hydration mismatch).
  const style = document.createElement('style');
  // the selected element's name, above its top-left corner like Universal Editor's chip
  const chip = document.createElement('div');
  chip.className = 'sc-chip';
  let chipFor = null;
  const placeChip = () => {
    if (!chipFor?.isConnected) return chip.remove();
    const box = chipFor.getBoundingClientRect();
    chip.style.left = `${box.left + window.scrollX}px`;
    chip.style.top = `${Math.max(0, box.top + window.scrollY - 24)}px`;
    if (!chip.isConnected) document.body.append(chip);
    return undefined;
  };
  const chipSize = new ResizeObserver(placeChip);
  window.addEventListener('resize', placeChip);
  function showChip(target) {
    chipSize.disconnect();
    chipFor = target;
    if (!target) {
      chip.remove();
      return;
    }
    chip.textContent = target.dataset.aueLabel || target.dataset.aueProp || 'record';
    chipSize.observe(target);
    placeChip();
  }

  const recordOf = (el) => el?.closest('[data-content-path]') ?? null;
  const fieldOf = (el) => props[el.dataset.aueProp] ?? el.dataset.aueProp;
  const typeOf = (el) => el.dataset.aueType || 'text';
  const send = (type, payload = {}) => studio
    && window.parent.postMessage({ ...payload, v: V, type }, studio);

  const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const textOf = (el) => (el.dataset.aueType === 'media' ? '' : el.textContent.replace(/\s+/g, ' ').trim().slice(0, 300));
  /** An image's own address: Next.js and other optimisers wrap it as ?url=… */
  function imagePath(src) {
    try {
      const url = new URL(src, window.location.href);
      const inner = url.searchParams.get('url');
      return inner ? new URL(inner, window.location.href).pathname : url.pathname;
    } catch { return ''; }
  }
  const mediaOf = (el) => {
    const img = el.matches('img') ? el : el.querySelector('img');
    return img ? imagePath(img.currentSrc || img.src) : '';
  };

  /** The page's head, and for each value the fields on the page showing the same text or image. */
  function headOf(outline) {
    const meta = (sel) => document.querySelector(sel)?.getAttribute('content') ?? '';
    const head = {
      title: document.title,
      description: meta('meta[name="description"]'),
      canonical: document.querySelector('link[rel="canonical"]')?.href ?? '',
      robots: meta('meta[name="robots"]'),
      image: meta('meta[property="og:image"]'),
    };
    const fields = outline.flatMap((r) => r.fields.map((f) => ({ ...f, path: r.path })));
    const sources = {};
    ['title', 'description'].forEach((key) => {
      const value = norm(head[key]);
      if (!value) return;
      sources[key] = fields.filter((f) => f.text.length >= 4 && value.includes(norm(f.text)))
        .sort((a, b) => b.text.length - a.text.length).slice(0, 3)
        .map(({ path, field, label }) => ({ path, field, label }));
    });
    const image = head.image && imagePath(head.image);
    if (image) {
      sources.image = fields.filter((f) => f.media && f.media === image)
        .slice(0, 3).map(({ path, field, label }) => ({ path, field, label }));
    }
    return { ...head, sources };
  }

  /** The records in document order (each once), how deep each sits in another, and its fields. */
  function outlineOf(roots, labels) {
    const seen = new Set();
    const first = (el) => !seen.has(el.dataset.contentPath) && seen.add(el.dataset.contentPath);
    return roots.filter(first)
      .map((root) => {
        let depth = 0;
        for (let up = recordOf(root.parentElement); up; up = recordOf(up.parentElement)) depth += 1;
        const fields = [];
        root.querySelectorAll('[data-aue-prop]').forEach((el) => {
          const field = fieldOf(el);
          if (recordOf(el) !== root || fields.some((f) => f.field === field)) return;
          fields.push({
            field,
            label: el.dataset.aueLabel || field,
            kind: typeOf(el),
            text: textOf(el),
            media: mediaOf(el),
          });
        });
        return {
          path: root.dataset.contentPath, label: labels[root.dataset.contentPath], depth, fields,
        };
      });
  }

  function sendPage() {
    const roots = [...document.querySelectorAll('[data-content-path]')];
    const records = [...new Set(roots.map((el) => el.dataset.contentPath))];
    // a name per record for Studio's Publish list: its label, else its first heading, else
    // its first field with text (an image field has none), else all its text
    const labels = {};
    roots.forEach((el) => {
      const text = el.dataset.aueLabel
        || el.querySelector('h1, h2, h3, h4')?.textContent
        || [...el.querySelectorAll('[data-aue-prop]')].map((f) => f.textContent.trim()).find(Boolean)
        || el.textContent;
      labels[el.dataset.contentPath] ??= text.trim().replace(/\s+/g, ' ').slice(0, 80);
    });
    const site = document.querySelector('meta[name="sc:site"]')?.content ?? '';
    const outline = outlineOf(roots, labels);
    const page = JSON.stringify({
      site, url: window.location.href, records, labels, outline, head: headOf(outline),
    });
    if (page === lastPage) return;
    lastPage = page;
    send('sc:page', JSON.parse(page));
  }

  /** Long text as the app shows it: a paragraph per blank-line block, built as DOM (no HTML). */
  function paragraphs(el, text) {
    el.replaceChildren(...text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => {
      const node = document.createElement('p');
      p.split('\n').forEach((line, i) => node.append(...(i ? [document.createElement('br'), line] : [line])));
      return node;
    }));
  }

  /** An image's https address; a path relative to the site (./media_…) is served from its origin */
  function imageSrc(src) {
    if (typeof src !== 'string') return '';
    const [org, site] = (document.querySelector('meta[name="sc:site"]')?.content ?? '').split('/');
    try {
      const url = new URL(src, org && site ? `https://main--${site}--${org}.aem.page/` : undefined);
      return url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }

  function show(el, value) {
    const type = typeOf(el);
    if (type === 'media') {
      const src = imageSrc(typeof value === 'string' ? value : value?.src);
      if (src) el.setAttribute('src', src);
      if (typeof value?.alt === 'string' && el.hasAttribute('alt')) el.setAttribute('alt', value.alt);
    } else if (typeof value === 'string') {
      if (type === 'richtext') paragraphs(el, value);
      else el.textContent = value;
    }
  }

  const valueOf = (el, type) => (type === 'richtext' ? el.innerText : el.innerText.replace(/\s*\n\s*/g, ' '));

  function flushEdit() {
    if (!editing?.ready) return; // sent when the record arrives
    clearTimeout(editing.timer);
    send('sc:edit', { path: editing.path, field: editing.field, value: valueOf(editing.el, editing.type) });
  }

  const squash = (text) => text.replace(/\s+/g, ' ').trim();
  /**
   * What was typed before the stored value arrived, applied to the stored value. The app may
   * show a field differently from how it's stored ({{tokens}} filled in, say): text added at the
   * end is kept; another change to such a field can't be placed, so the stored value wins.
   */
  function rebase(base, typed, stored) {
    if (typeof stored !== 'string' || squash(stored) === squash(base)) return typed;
    return typed.startsWith(base) ? stored + typed.slice(base.length) : stored;
  }

  function caretToEnd(el) {
    window.getSelection()?.selectAllChildren(el);
    window.getSelection()?.collapseToEnd();
  }

  function stopEditing(revert = false) {
    if (!editing) return;
    const {
      el, start, base, ready, path, field, type,
    } = editing;
    if (revert) el.innerText = start;
    flushEdit();
    const value = valueOf(el, type);
    if (!ready && !revert && value !== base) {
      held = {
        path, field, base, typed: value,
      };
    }
    editing = null;
    el.removeAttribute('contenteditable');
    el.classList.remove('sc-editing');
    el.style.removeProperty('text-transform');
    show(el, value);
  }

  function onKey(e) {
    if (!editing || e.target !== editing.el) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      stopEditing(true);
    } else if (e.key === 'Enter' && editing.type === 'text') {
      e.preventDefault();
      stopEditing();
    }
  }

  /** Editable at once, with the text the app shows; Studio's stored value replaces it later. */
  function startEditing(el, path, field) {
    const type = typeOf(el);
    // innerText applies CSS text-transform: show and read the text as stored (an uppercase
    // eyebrow would otherwise save in capitals); stopEditing puts the app's style back
    el.style.textTransform = 'none';
    const base = valueOf(el, type);
    el.innerText = base;
    el.setAttribute('contenteditable', 'plaintext-only');
    el.classList.add('sc-editing');
    editing = {
      el, path, field, type, start: base, base, ready: false, timer: 0,
    };
    el.focus();
    caretToEnd(el);
  }

  function select(root, el, { quiet = false } = {}) {
    stopEditing();
    document.querySelectorAll('.sc-selected').forEach((n) => n.classList.remove('sc-selected'));
    const target = el ?? root;
    target.classList.add('sc-selected');
    showChip(target);
    selected = {
      root, el, path: root.dataset.contentPath, field: el ? fieldOf(el) : null,
    };
    const inline = Boolean(el && INLINE.has(typeOf(el)));
    send('sc:select', {
      path: selected.path,
      field: selected.field,
      label: target.dataset.aueLabel ?? '',
      kind: el ? typeOf(el) : 'record', // not "type": that names the message
      inline,
    });
    if (inline && accepts && !quiet) startEditing(el, selected.path, selected.field);
  }

  /** Studio's Outline picked a record or field: bring it into view and select it. */
  function onReveal({ path, field }) {
    if (typeof path !== 'string') return;
    const roots = [...document.querySelectorAll('[data-content-path]')].filter((el) => el.dataset.contentPath === path);
    const root = roots.find((el) => el.getClientRects().length) ?? roots[0];
    if (!root) return;
    const el = typeof field === 'string'
      ? [...root.querySelectorAll('[data-aue-prop]')].find((f) => recordOf(f) === root && fieldOf(f) === field) ?? null
      : null;
    (el ?? root).scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (edit) select(root, el, { quiet: true });
  }

  function onClick(e) {
    if (!edit) return;
    if (editing?.el.contains(e.target)) {
      e.preventDefault(); // place the caret, never follow a link
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const prop = e.target.closest?.('[data-aue-prop]');
    const root = recordOf(prop ?? e.target);
    if (!root) return;
    select(root, prop && recordOf(prop) === root ? prop : null);
  }

  function setMode(on) {
    edit = on;
    style.media = on ? 'all' : 'not all';
    if (on) return;
    stopEditing();
    document.querySelectorAll('.sc-selected').forEach((n) => n.classList.remove('sc-selected'));
    showChip(null);
    selected = null;
  }

  /**
   * Studio opened the record, so it now takes edits: swap in the stored value (e.g. with
   * {{tokens}}), keep what was already typed, and send it.
   */
  function onRecord({ path, data }) {
    if (!data || typeof data !== 'object') return;
    if (held?.path === path) {
      const { field, base, typed } = held;
      held = null;
      send('sc:edit', { path, field, value: rebase(base, typed, data[field]) });
    }
    // a Studio that doesn't send `accepts` only allows editing from here
    const target = selected?.el;
    const inline = target && INLINE.has(typeOf(target));
    if (!accepts && inline && selected.path === path && editing?.el !== target) {
      startEditing(target, path, selected.field);
    }
    if (!editing || editing.ready || editing.path !== path) return;
    const { el, base, field } = editing;
    const stored = data[field];
    const typed = valueOf(el, editing.type);
    const value = rebase(base, typed, stored);
    if (value !== typed) {
      el.innerText = value;
      caretToEnd(el);
    }
    editing.start = typeof stored === 'string' ? stored : base;
    editing.ready = true;
    if (value !== editing.start) flushEdit();
  }

  function onDraft({ path, data }) {
    if (typeof path !== 'string' || !data || typeof data !== 'object') return;
    document.querySelectorAll(`[data-content-path="${CSS.escape(path)}"]`).forEach((root) => {
      root.querySelectorAll('[data-aue-prop]').forEach((el) => {
        // this record's own fields only (not a nested record's), and not the one being typed in
        if (recordOf(el) !== root || el === editing?.el) return;
        const field = fieldOf(el);
        if (Object.hasOwn(data, field)) show(el, data[field]);
      });
    });
    window.dispatchEvent(new CustomEvent('sc:draft', { detail: { path, data } }));
  }

  function addStyles() {
    style.media = 'not all';
    style.textContent = `
      [data-content-path]:hover { outline: 1px dashed #3b63fb; outline-offset: 2px; }
      [data-content-path] [data-aue-prop]:hover { outline: 2px solid #3b63fb; outline-offset: 2px; cursor: pointer; }
      .sc-selected { outline: 2px solid #3b63fb; outline-offset: 2px; }
      .sc-editing { outline: 2px solid #3b63fb !important; outline-offset: 2px; background: rgb(59 99 251 / 8%); cursor: text !important; white-space: pre-wrap; }
      .sc-chip { position: absolute; z-index: 2147483647; padding: 0 8px; border-radius: 4px 4px 0 0;
        background: #3b63fb; color: #fff; font: 600 12px/22px system-ui, sans-serif; pointer-events: none; }`;
    document.head.append(style);
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || !allowed(e.origin) || e.data?.v !== V) return;
    const { type, ...msg } = e.data;
    if (type === 'sc:connect') {
      studio = e.origin;
      lastPage = '';
      accepts = msg.accepts === true;
      setMode(msg.edit === true);
      sendPage();
      return;
    }
    if (e.origin !== studio) return;
    if (type === 'sc:mode') {
      accepts = msg.accepts === true;
      setMode(msg.edit === true);
    } else if (type === 'sc:record') onRecord(msg);
    else if (type === 'sc:draft') onDraft(msg);
    else if (type === 'sc:reveal') onReveal(msg);
  });

  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('input', (e) => {
    if (!editing || e.target !== editing.el) return;
    clearTimeout(editing.timer);
    editing.timer = setTimeout(flushEdit, EDIT_MS);
  }, true);
  document.addEventListener('focusout', (e) => { if (editing && e.target === editing.el) stopEditing(); }, true);
  // a click in Studio (Undo, the form) leaves the app's frame: finish the inline edit
  window.addEventListener('blur', () => stopEditing());

  let pageTimer;
  new MutationObserver(() => {
    clearTimeout(pageTimer);
    pageTimer = setTimeout(sendPage, 300);
  }).observe(document.documentElement, { childList: true, subtree: true });

  addStyles();
  window.parent.postMessage({ v: V, type: 'sc:ready' }, '*'); // carries no data
})();
