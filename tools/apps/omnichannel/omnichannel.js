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
// Render helpers call each other in both directions; function declarations are hoisted.
/* eslint no-use-before-define: ["error", { functions: false }] */
import {
  STORE_PATH, STATES, readStore, findLink, createLink, upsertLink, removeLink, linkStatus,
  acceptCurrent, setUnlinked, resyncPrompt, mergePrompt, needsAction, byUrgency, wordDiff,
  toPagePath, toDaPath, toSheet, baselinePending, blockKey,
  CHANNELS_PATH, readChannels, channelSkill, channelPrompt, allChannelsPrompt,
  channelFolders, validateChannels, channelsSheet, defaultFolder, skillFor,
  configStatus, addConfigEntries, appHostFrom, webPaths, configEntries, menuPosition,
} from './model.js';
import { parsePage, parseChannelDoc, matchBlocks } from './parse.js';
import { createDaBackend } from './da.js';
import { createMockBackend } from './mock.js';

const params = new URLSearchParams(window.location.search);
const app = document.getElementById('app');

const state = {
  backend: null,
  store: readStore(null),
  channels: [], // from CHANNELS_PATH: { name, skill, path, prompt }
  settings: null, // draft channel rows while the Settings view is open
  canConfigure: false, // user may write the channel config (shows Settings)
  skills: [], // skill names from the site config, for suggestions
  entries: null, // { apps, library }: Omnichannel already in the site config (null = unknown)
  rows: [],
  focus: null, // DA path of the page open in the editor (panel mode)
  sourceTitle: null, // title of the open channel doc's source page
  menu: null, // id of the open "…" menu
  filter: 'all',
  sourceFilter: '',
  open: new Set(),
  web: new Map(), // path → { preview: { url, at } | null, live: { url, at } | null }
  busy: false,
  message: null,
};

// ---------- tiny DOM helper ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  Object.entries(attrs ?? {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else el.setAttribute(key, value === true ? '' : value);
  });
  kids.flat(Infinity).forEach((kid) => {
    if (kid === null || kid === undefined || kid === false) return;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  });
  return el;
}

const badge = (label, tone, title) => h('span', { class: `badge ${tone ?? 'neutral'}`, title }, label);

const formatDate = (iso) => {
  const time = Date.parse(iso ?? '');
  if (Number.isNaN(time)) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(time);
};

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ---------- data ----------
async function loadRows() {
  const { backend } = state;
  state.store = readStore(await backend.readJson(STORE_PATH));
  const channelConfig = await backend.readJson(CHANNELS_PATH).catch(() => null);
  const folders = channelFolders(readChannels(channelConfig));
  const lists = await Promise.all(folders.map((folder) => backend.listDocs(folder)));
  const paths = [...new Set(lists.flat())];
  const docs = new Map();
  await pool(paths, 4, async (path) => {
    const html = await backend.read(path);
    if (!html) return;
    const doc = parseChannelDoc(html, path);
    if (doc.isChannelDoc) docs.set(path, doc);
  });

  state.channels = readChannels(
    channelConfig,
    [
      ...[...docs.values()].map((doc) => doc.channel),
      ...state.store.links.map((link) => link.channel),
    ],
  );

  const targets = [...new Set([...docs.keys(), ...state.store.links.map((link) => link.target)])];
  const pages = new Map();
  const readPage = (path) => {
    if (!pages.has(path)) {
      pages.set(path, backend.read(path).then((html) => (html ? parsePage(html) : null)));
    }
    return pages.get(path);
  };

  return pool(targets, 4, async (target) => {
    const link = findLink(state.store, target);
    const doc = docs.get(target) ?? null;
    const source = link?.source ?? doc?.source;
    const used = (link && !link.pending ? link.blocks : null) ?? doc?.used ?? [];
    try {
      const pageBlocks = source ? await readPage(source) : null;
      const current = {
        sourceBlocks: pageBlocks ? matchBlocks(pageBlocks, used) : null,
        targetHash: doc?.hash ?? null,
      };
      let status = { state: 'not-linked', changed: [], missing: [] };
      if (link?.pending) {
        let pendingState = 'pending';
        if (link.unlinked) pendingState = 'unlinked';
        else if (!doc) pendingState = 'target-missing';
        else if (!current.sourceBlocks) pendingState = 'source-missing';
        status = { state: pendingState, changed: [], missing: [] };
      } else if (link) status = linkStatus(link, current);
      return {
        target,
        source,
        channel: link?.channel ?? doc?.channel ?? '?',
        link,
        doc,
        current,
        ...status,
      };
    } catch (error) {
      return {
        target, source, channel: link?.channel ?? doc?.channel ?? '?', link, doc, state: 'error', error: error.message, changed: [], missing: [],
      };
    }
  });
}

const foundBlocks = (row) => (row.current?.sourceBlocks ?? []).filter((block) => block.found);

// baseline: false on the reload right after saving, so a save that didn't stick can't loop.
async function refresh(message, { baseline = true } = {}) {
  state.busy = true;
  render();
  try {
    state.rows = (await loadRows()).sort(byUrgency);
    const own = state.focus && state.rows.find((row) => row.target === state.focus);
    state.sourceTitle = own?.source
      ? pageTitle(await state.backend.read(own.source).catch(() => null)) : null;
    const pending = baseline ? state.rows.filter((row) => row.state === 'pending') : [];
    if (pending.length) {
      // Links written by a skill: take the baseline now, so they start as Up to date.
      await updateStore((store) => pending.reduce((acc, row) => upsertLink(acc, baselinePending(
        findLink(acc, row.target) ?? row.link,
        { doc: row.doc, sourceBlocks: foundBlocks(row), targetHash: row.doc.hash },
      )), store), message ?? { tone: 'positive', text: `Now tracking ${pending.length === 1 ? 'the channel doc' : `${pending.length} channel docs`} a skill just created or updated. Changes to the page or the doc from here on will show up.` });
      return;
    }
    state.message = message ?? null;
  } catch (error) {
    state.message = { tone: 'negative', text: `Could not load: ${error.message}` };
  }
  state.busy = false;
  render();
  loadWeb();
}

// Preview / live state of the shown pages and channel docs, loaded after the table so it doesn't
// slow it down.
async function loadWeb(paths) {
  if (!state.backend?.status) return;
  const shown = visibleRows().flatMap((row) => [row.source, row.doc ? row.target : null]);
  const list = paths ?? [...new Set(shown)]
    .filter((path) => path?.startsWith('/'));
  await pool(list, 4, async (path) => {
    try {
      state.web.set(path, await state.backend.status(path));
    } catch { /* no links for this path */ }
  });
  render();
}

// Read-modify-write so a parallel save from another tab is not lost.
async function updateStore(change, message) {
  state.busy = true;
  render();
  try {
    const fresh = readStore(await state.backend.readJson(STORE_PATH));
    await state.backend.writeJson(STORE_PATH, toSheet(change(fresh)));
    await refresh(message, { baseline: false });
  } catch (error) {
    state.busy = false;
    state.message = { tone: 'negative', text: error.message };
    render();
  }
}

const ACTIONS = {
  link: (row) => {
    const blocks = foundBlocks(row);
    const skipped = (row.current.sourceBlocks ?? [])
      .filter((block) => !block.found)
      .map((b) => b.key);
    return updateStore(
      (store) => upsertLink(store, createLink({
        doc: row.doc, sourceBlocks: blocks, targetHash: row.doc.hash,
      })),
      { tone: skipped.length ? 'notice' : 'positive', text: `Linked ${row.target} to ${toPagePath(row.source)} (${blocks.length} block${blocks.length === 1 ? '' : 's'})${skipped.length ? `. Not on the page: ${skipped.join(', ')}` : ''}.` },
    );
  },
  accept: (row) => updateStore(
    (store) => upsertLink(
      store,
      acceptCurrent(findLink(store, row.target) ?? row.link, row.current),
    ),
    { tone: 'positive', text: `Kept the current version of ${docName(row)}. It shows as up to date (edited) until the page changes again.` },
  ),
  unlink: async (row) => {
    const ok = await confirmDialog({
      title: 'Unlink from source?',
      text: `${docName(row)} stops receiving updates from ${toPagePath(row.source)}. Its content stays as it is. You can relink it later.`,
      confirm: 'Unlink',
      danger: true,
    });
    if (!ok) return null;
    return updateStore(
      (store) => upsertLink(store, setUnlinked(findLink(store, row.target) ?? row.link, true)),
      { tone: 'positive', text: `Unlinked ${docName(row)}. It no longer receives updates from ${toPagePath(row.source)}.` },
    );
  },
  relink: async (row) => {
    const ok = await confirmDialog({
      title: 'Relink to source?',
      text: `${docName(row)} receives updates from ${toPagePath(row.source)} again. Changes on the page since the last sync show up as updates.`,
      confirm: 'Relink',
    });
    if (!ok) return null;
    return updateStore(
      (store) => upsertLink(store, setUnlinked(findLink(store, row.target) ?? row.link, false)),
      { tone: 'positive', text: `Relinked ${docName(row)} to ${toPagePath(row.source)}.` },
    );
  },
  forget: (row) => updateStore(
    (store) => removeLink(store, row.target),
    { tone: 'positive', text: `Removed the link for ${row.target}.` },
  ),
  // Accept updates / Replace with source: the channel skill regenerates the content from the page.
  resync: async (row, { confirmEdits = false } = {}) => {
    if (confirmEdits) {
      const ok = await confirmDialog({
        title: 'Replace with source?',
        text: `The agent rebuilds ${docName(row)} from ${toPagePath(row.source)}. Edits made in the channel content are replaced.`,
        confirm: 'Replace',
        danger: true,
      });
      if (!ok) return;
    }
    await askAgent(resyncPrompt(row.link ?? row, state.channels), 'Update request', channelSkill(state.channels, row.channel));
  },
  // Merge: apply the page changes but keep the channel edits.
  merge: (row) => askAgent(mergePrompt(row.link ?? row, state.channels), 'Merge request', channelSkill(state.channels, row.channel)),
  recreate: (row) => ACTIONS.generate(row.source, [row.channel]),
  // Create or update channel content for a page by asking the agent to run the channels' skills.
  generate: async (page, names) => {
    const channels = state.channels.filter((c) => names.includes(c.name));
    if (!channels.length || !page) return;
    const targets = Object.fromEntries(state.rows
      .filter((row) => row.source === page)
      .map((row) => [row.channel, row.target]));
    const one = channels.length === 1 ? channels[0] : null;
    const prompt = one
      ? channelPrompt(one, { page, target: targets[one.name] })
      : allChannelsPrompt(channels, { page, targets });
    const what = one ? `${targets[one.name] ? 'Update' : 'Create'} ${one.name}` : `Create linked content for ${channels.length} channels`;
    await askAgent(prompt, `${what} request`, channels.map((c) => c.skill).join(', '), 'the skills link the content');
  },
  // Preview or publish a page and/or its channel docs (AEM admin API).
  web: async (kind, page, choice) => {
    const paths = webPaths(state.rows, page, choice);
    if (!paths.length) return;
    const verb = kind === 'publish' ? 'Publish' : 'Preview';
    state.busy = true;
    state.message = { tone: 'informative', text: `${verb === 'Publish' ? 'Publishing' : 'Previewing'} ${paths.length === 1 ? paths[0] : `${paths.length} documents`}…` };
    render();
    const failed = [];
    await pool(paths, 3, async (path) => {
      try { await state.backend[kind](path); } catch (error) { failed.push(error.message); }
    });
    const done = paths.length - failed.length;
    state.busy = false;
    state.message = failed.length
      ? { tone: 'negative', text: `${verb}ed ${done} of ${paths.length}. ${failed.join(' · ')}` }
      : { tone: 'positive', text: `${verb === 'Publish' ? 'Published' : 'Previewed'} ${paths.length === 1 ? paths[0] : `${paths.length} documents`}.` };
    await loadWeb(paths);
  },
  compare: (row) => {
    if (state.open.has(row.target)) state.open.delete(row.target);
    else state.open.add(row.target);
    render();
  },
  linkAll: () => {
    const rows = state.rows.filter((row) => row.state === 'not-linked' && row.doc);
    return updateStore(
      (store) => rows.reduce((acc, row) => upsertLink(acc, createLink({
        doc: row.doc, sourceBlocks: foundBlocks(row), targetHash: row.doc.hash,
      })), store),
      { tone: 'positive', text: `Linked ${rows.length} channel document${rows.length === 1 ? '' : 's'}.` },
    );
  },
};

// Hand a prompt to the agent: into the chat when there is one, otherwise to the clipboard.
async function askAgent(prompt, what, skills, after = '') {
  const where = await state.backend.prompt(prompt);
  const then = `${after ? `; ${after}` : ''}. Then press Check again.`;
  state.message = {
    tone: 'informative',
    text: where === 'chat'
      ? `${what} put in the chat. Send it${then}`
      : `${what} copied. Paste it into your agent (${skills})${then}`,
  };
  render();
}

// ---------- settings (channel config) ----------
const SETTINGS_FIELDS = ['name', 'skill', 'path', 'prompt'];
const emptyChannel = () => ({
  name: '', skill: '', path: '', prompt: '',
});

const SETTINGS = {
  open: async () => {
    state.settings = state.channels.map((c) => ({
      name: c.name, skill: c.skill, path: c.path, prompt: c.prompt ?? '',
    }));
    if (!state.settings.length) state.settings.push(emptyChannel());
    state.message = null;
    render();
    const [skills, config] = await Promise.all([
      state.backend.listSkills?.().catch(() => []) ?? [],
      state.backend.readConfig?.().catch(() => null) ?? null,
    ]);
    state.skills = skills ?? [];
    state.entries = config
      ? configStatus(config, state.backend.site, channelFolders(state.channels))
      : null;
    if (state.settings) render();
  },
  // Adds the Apps card and the editor panel to the site config (only what is missing).
  addEntries: async () => {
    state.busy = true;
    render();
    try {
      const { site } = state.backend;
      const folders = channelFolders(state.channels);
      const host = appHostFrom(window.location.hostname);
      const current = await state.backend.readConfig();
      const { config, added } = addConfigEntries(current, site, host, folders);
      if (added.length) await state.backend.writeConfig(config);
      state.entries = configStatus(await state.backend.readConfig(), site, folders);
      const names = { apps: 'Apps card', library: 'editor panel', editor: 'form editor for channel docs' };
      state.message = {
        tone: 'positive',
        text: added.length ? `Added the ${added.map((n) => names[n]).join(', ')} to the site config.` : 'Already in the site config.',
      };
    } catch (error) {
      state.message = { tone: 'negative', text: `Could not change the site config: ${error.message}` };
    }
    state.busy = false;
    render();
  },
  close: () => {
    state.settings = null;
    state.message = null;
    render();
  },
  add: () => {
    state.settings.push(emptyChannel());
    render();
    app.querySelector('.settings tbody tr:last-child input')?.focus();
  },
  remove: (index) => {
    state.settings.splice(index, 1);
    render();
  },
  save: async () => {
    const rows = state.settings
      .map((c) => Object.fromEntries(SETTINGS_FIELDS.map((key) => [key, String(c[key] ?? '').trim()])))
      .filter((c) => SETTINGS_FIELDS.some((key) => c[key]));
    const problems = validateChannels(rows);
    if (problems.length) {
      state.message = { tone: 'negative', text: problems.join(' ') };
      render();
      return;
    }
    state.busy = true;
    render();
    try {
      const existing = await state.backend.readJson(CHANNELS_PATH).catch(() => null);
      await state.backend.writeJson(CHANNELS_PATH, channelsSheet(rows, existing));
      state.settings = null;
      state.busy = false;
      await refresh({ tone: 'positive', text: `Saved ${rows.length} channel${rows.length === 1 ? '' : 's'}.` });
    } catch (error) {
      state.busy = false;
      state.message = { tone: 'negative', text: `Could not save the channels: ${error.message}` };
      render();
    }
  },
};

// Main-view prompt when the app is missing from the site config (agents usually can't write it).
async function checkEntries() {
  const config = await state.backend.readConfig?.().catch(() => null);
  if (!config) return;
  state.entries = configStatus(config, state.backend.site, channelFolders(state.channels));
  render();
}

function entriesNotice() {
  const { entries } = state;
  if (!entries || !state.backend.writeConfig || state.settings || state.focus) return null;
  if (entries.apps && entries.library && entries.editor) return null;
  return h(
    'div',
    { class: 'message notice entries-notice', role: 'status' },
    h('span', {}, 'Omnichannel is not fully in the site config yet (Apps card, editor panel, form editor for channel docs).'),
    h('button', {
      type: 'button',
      class: 'btn',
      onclick: SETTINGS.addEntries,
      disabled: state.busy,
      title: 'Adds the missing rows (apps and library sheets, editor.path) to the site config. Needs config rights.',
    }, 'Add to Apps and editor'),
  );
}

function entriesView() {
  const { entries } = state;
  if (!entries || !state.backend.writeConfig) return null;
  const site = state.backend.site ?? {};
  const done = entries.apps && entries.library && entries.editor;
  const status = (ok, label) => h('li', {}, `${ok ? '✓' : '–'} ${label}`);
  return h(
    'div',
    { class: 'entries' },
    h('h2', {}, 'Find the app'),
    h(
      'ul',
      { class: 'muted' },
      status(entries.apps, `Apps card on da.live/apps#/${site.org}/${site.repo}`),
      status(entries.library, 'Editor panel (Library → Omnichannel)'),
      status(entries.editor, 'Channel docs open in the form editor (editor.path)'),
    ),
    done ? null : h('button', {
      type: 'button',
      class: 'btn',
      onclick: SETTINGS.addEntries,
      disabled: state.busy,
      title: 'Adds the missing rows (apps and library sheets, editor.path) to the site config. Needs config rights.',
    }, 'Add to Apps and editor'),
  );
}

function settingsView() {
  const input = (channel, key, attrs) => h('input', {
    type: 'text',
    value: channel[key],
    'aria-label': attrs.label,
    placeholder: attrs.placeholder,
    list: attrs.list,
    class: `field-${key}`,
    oninput: (e) => {
      channel[key] = e.target.value;
      if (key === 'name') {
        // Keep the folder and skill suggestions in step with the name.
        const row = e.target.closest('tr');
        row.querySelector('.field-path').placeholder = defaultFolder(channel.name || '<name>');
        row.querySelector('.field-skill').placeholder = skillFor(channel.name || '<name>');
      }
    },
  });
  const skills = state.skills.filter((name) => name !== 'omni-link');
  return h(
    'section',
    { class: 'settings' },
    h('h2', {}, 'Channels'),
    h(
      'p',
      { class: 'muted' },
      'Each channel has an agent skill that builds its document from a page, and a folder where the documents are saved. ',
      'Create linked content asks the skill to save new documents in that folder.',
    ),
    h(
      'table',
      { class: 'channels' },
      h('thead', {}, h('tr', {}, ['Channel', 'Skill', 'Folder', 'Prompt (optional)', ''].map((label) => h('th', {}, label)))),
      h('tbody', {}, state.settings.map((channel, i) => h(
        'tr',
        {},
        h('td', {}, input(channel, 'name', { label: 'Channel name', placeholder: 'e.g. sms' })),
        h('td', {}, input(channel, 'skill', { label: 'Skill', placeholder: skillFor(channel.name || '<name>'), list: 'omni-skills' })),
        h('td', {}, input(channel, 'path', { label: 'Folder', placeholder: defaultFolder(channel.name || '<name>') })),
        h('td', {}, input(channel, 'prompt', { label: 'Prompt', placeholder: 'Default prompt' })),
        h('td', { class: 'actions' }, h('button', {
          type: 'button', class: 'btn small', title: 'Remove this channel', onclick: () => SETTINGS.remove(i),
        }, 'Remove')),
      ))),
    ),
    h('datalist', { id: 'omni-skills' }, skills.map((name) => h('option', { value: name }))),
    h(
      'p',
      { class: 'muted small' },
      'Leave Skill or Folder empty for the defaults shown. A custom prompt can use {skill}, {channel}, {page}, {folder} and {target} (the existing document, empty when creating). ',
      'Removing a channel or changing its folder does not touch existing documents; linked documents are still tracked.',
    ),
    entriesView(),
    h(
      'div',
      { class: 'settings-actions' },
      h('button', {
        type: 'button', class: 'btn', onclick: SETTINGS.add, disabled: state.busy,
      }, 'Add channel'),
      h('span', { class: 'spacer' }),
      h('button', {
        type: 'button', class: 'btn', onclick: SETTINGS.close, disabled: state.busy,
      }, 'Cancel'),
      h('button', {
        type: 'button', class: 'btn primary', onclick: SETTINGS.save, disabled: state.busy,
      }, state.busy ? 'Saving…' : 'Save'),
    ),
  );
}

// ---------- UI pieces (layout follows the Experience Workspace multi-site panel) ----------
function docName(row) {
  return row.doc?.title || row.target.split('/').pop().replace(/\.html$/, '');
}

function pageTitle(html) {
  if (!html) return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.querySelector('h1, h2')?.textContent.trim() || null;
}

const appUrl = () => {
  const host = appHostFrom(window.location.hostname);
  return configEntries(state.backend.site ?? {}, host).apps.path;
};

// Dot status, e.g. "● Up to date" or "● Published".
const dot = (label, tone, { href, title } = {}) => h(href ? 'a' : 'span', {
  class: `dot ${tone}`, href, title, target: href ? '_blank' : undefined, rel: href ? 'noopener' : undefined,
}, label);

const syncInfo = (row) => STATES[row.state] ?? { label: row.state, tone: 'neutral' };

// Preview / live state from the AEM admin API; null while unknown.
function publishInfo(path) {
  const web = state.web.get(path);
  if (!web) return null;
  if (web.live) {
    return {
      label: 'Published', tone: 'informative', href: web.live.url, title: `Published ${formatDate(web.live.at)}. Open the live page.`,
    };
  }
  if (web.preview) {
    return {
      label: 'Previewed', tone: 'preview', href: web.preview.url, title: `Previewed ${formatDate(web.preview.at)}. Open the preview.`,
    };
  }
  return { label: 'Unpublished', tone: 'neutral' };
}
const publishDot = (path) => {
  const info = publishInfo(path);
  return info ? dot(info.label, info.tone, info) : null;
};

// Sync pill with an icon, e.g. "✓ Up to date".
const PILL_ICON = {
  positive: '✓', notice: '↻', negative: '!', informative: '…', neutral: '–',
};
const pill = (label, tone) => h('span', { class: `pill ${tone}` }, h('span', { 'aria-hidden': 'true' }, PILL_ICON[tone] ?? ''), label);

// "…" menu. items: { label, run | href, danger, disabled } or '-' (separator).
function menu(id, items, label = 'More actions') {
  const list = items.filter(Boolean).filter((item, i, all) => item !== '-' || all[i - 1] !== '-');
  while (list[0] === '-') list.shift();
  while (list.at(-1) === '-') list.pop();
  if (!list.length) return null;
  const open = state.menu === id;
  const close = () => { state.menu = null; };
  const wrap = h(
    'div',
    { class: 'menu' },
    h('button', {
      type: 'button',
      class: 'icon-btn',
      title: label,
      'aria-label': label,
      'aria-haspopup': 'menu',
      'aria-expanded': open ? 'true' : 'false',
      onclick: (e) => {
        e.stopPropagation();
        state.menu = open ? null : id;
        render();
      },
    }, '…'),
    open ? h('ul', { class: 'menu-list', role: 'menu' }, list.map((item) => {
      if (item === '-') return h('li', { class: 'sep', role: 'separator' });
      const cls = item.danger ? 'danger' : undefined;
      return h('li', { role: 'none' }, item.href
        ? h('a', {
          role: 'menuitem', class: cls, href: item.href, target: '_blank', rel: 'noopener', onclick: () => { close(); render(); },
        }, item.label)
        : h('button', {
          type: 'button',
          role: 'menuitem',
          class: cls,
          disabled: state.busy || item.disabled,
          onclick: (e) => {
            e.stopPropagation();
            close();
            render();
            item.run();
          },
        }, item.label));
    })) : null,
  );
  if (open) requestAnimationFrame(() => placeMenu(wrap));
  return wrap;
}

// Fixed position so the menu isn't clipped by the table's scroll box.
function placeMenu(wrap) {
  const list = wrap.querySelector('.menu-list');
  if (!list?.isConnected) return;
  const btn = wrap.querySelector('.icon-btn').getBoundingClientRect();
  const { top, maxHeight } = menuPosition(btn, list.scrollHeight, window.innerHeight);
  Object.assign(list.style, {
    visibility: 'visible',
    top: `${top}px`,
    maxHeight: `${maxHeight}px`,
    right: `${Math.max(8, document.documentElement.clientWidth - btn.right)}px`,
  });
}

document.addEventListener('click', () => {
  if (!state.menu) return;
  state.menu = null;
  render();
});
window.addEventListener('scroll', (e) => {
  if (!state.menu || e.target.closest?.('.menu-list')) return;
  state.menu = null;
  render();
}, { passive: true, capture: true });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !state.menu) return;
  state.menu = null;
  render();
});

// ---------- dialogs ----------
function showDialog(build) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const dialog = h('dialog', { class: 'dialog' });
    const done = (value) => {
      dialog.close();
      dialog.remove();
      if (opener?.isConnected) opener.focus();
      resolve(value);
    };
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    dialog.append(...build(done));
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('[autofocus]')?.focus();
  });
}

function confirmDialog({
  title, text, confirm, danger = false,
}) {
  return showDialog((done) => [
    h('h2', {}, title),
    h('p', {}, text),
    h(
      'div',
      { class: 'dialog-actions' },
      h('button', {
        type: 'button', class: 'btn', autofocus: danger, onclick: () => done(false),
      }, 'Cancel'),
      h('button', {
        type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, autofocus: !danger, onclick: () => done(true),
      }, confirm),
    ),
  ]);
}

// "Create linked content": pick the channels (and the page, in the full app).
async function createDialog(page) {
  if (!state.channels.length) {
    state.message = { tone: 'notice', text: state.canConfigure ? 'No channels yet. Add one in Settings first.' : 'No channels are set up on this site yet. Ask a site admin to add them (or run the omni-setup skill).' };
    render();
    return;
  }
  const existing = (path) => new Set(state.rows
    .filter((row) => row.source === path)
    .map((row) => row.channel));
  const picked = new Set(state.channels
    .filter((c) => !existing(page).has(c.name))
    .map((c) => c.name));
  if (!picked.size) state.channels.forEach((c) => picked.add(c.name));
  let pageValue = page ? toPagePath(page) : '';
  const result = await showDialog((done) => {
    const list = h('div', { class: 'channel-picks' });
    const fill = () => {
      const has = pageValue ? existing(toDaPath(pageValue)) : new Set();
      list.replaceChildren(...state.channels.map((c) => h(
        'label',
        { class: 'pick' },
        h('input', {
          type: 'checkbox',
          checked: picked.has(c.name),
          onchange: (e) => (e.target.checked ? picked.add(c.name) : picked.delete(c.name)),
        }),
        badge(c.name, 'channel'),
        h('span', {}, has.has(c.name) ? 'Update linked content' : 'Create linked content'),
        h('span', { class: 'muted small' }, c.skill),
      )));
    };
    fill();
    const error = h('p', { class: 'dialog-error', role: 'alert' });
    return [
      h('h2', {}, 'Create linked content'),
      h('p', { class: 'muted' }, 'The agent builds the channel content from the page with each channel\'s skill and links it, so it receives updates from the page.'),
      page ? h('p', {}, 'Source page ', h('strong', {}, toPagePath(page))) : h(
        'label',
        { class: 'field' },
        h('span', {}, 'Source page'),
        h('input', {
          type: 'text',
          placeholder: 'e.g. /products',
          value: pageValue,
          autofocus: true,
          oninput: (e) => {
            [pageValue] = e.target.value.trim().replace(/^https?:\/\/[^/]+/, '').split(/[?#]/);
            fill();
          },
        }),
      ),
      h('fieldset', {}, h('legend', {}, 'Channels'), list),
      error,
      h(
        'div',
        { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => done(null) }, 'Cancel'),
        h('button', {
          type: 'button',
          class: 'btn primary',
          autofocus: !!page,
          onclick: () => {
            if (!pageValue) error.textContent = 'Enter the source page, e.g. /products.';
            else if (!picked.size) error.textContent = 'Pick at least one channel.';
            else done({ page: page ?? toDaPath(pageValue), names: [...picked] });
          },
        }, 'Create'),
      ),
    ];
  });
  if (result) await ACTIONS.generate(result.page, result.names);
}

// ---------- needs-attention box ----------
const btn = (label, run, kind = '') => h('button', {
  type: 'button', class: `btn ${kind}`.trim(), disabled: state.busy, onclick: run,
}, label);

function attention(row) {
  const compare = btn(state.open.has(row.target) ? 'Hide changes' : 'Compare with source', () => ACTIONS.compare(row), 'quiet');
  const box = {
    'source-changed': {
      tone: 'informative',
      title: 'Updates available',
      text: 'The source page changed since the last sync. No conflicts with edits in this content.',
      actions: [btn('Accept updates', () => ACTIONS.resync(row), 'primary'), compare, btn('Keep current version', () => ACTIONS.accept(row), 'quiet')],
    },
    'both-changed': {
      tone: 'notice',
      title: 'Conflicts detected',
      text: 'The source page and this content both changed. Choose how to apply the updates.',
      actions: [btn('Merge', () => ACTIONS.merge(row), 'primary'), btn('Replace with source', () => ACTIONS.resync(row, { confirmEdits: true })), compare],
    },
    'source-missing': {
      tone: 'negative',
      title: row.current?.sourceBlocks ? 'Source blocks missing' : 'Source page missing',
      text: row.current?.sourceBlocks
        ? `No longer on the source page: ${row.missing.join(', ')}.`
        : `${toPagePath(row.source)} was deleted or moved.`,
      actions: row.current?.sourceBlocks
        ? [btn('Replace with source', () => ACTIONS.resync(row, { confirmEdits: true }), 'primary'), compare, btn('Unlink', () => ACTIONS.unlink(row), 'quiet')]
        : [btn('Unlink', () => ACTIONS.unlink(row)), btn('Remove link', () => ACTIONS.forget(row), 'quiet')],
    },
    'target-missing': {
      tone: 'negative',
      title: 'Content missing',
      text: `${row.target} was deleted or moved.`,
      actions: [btn('Create again', () => ACTIONS.recreate(row), 'primary'), btn('Remove link', () => ACTIONS.forget(row))],
    },
    'not-linked': {
      tone: 'informative',
      title: 'Not linked',
      text: `Built from ${toPagePath(row.source ?? '')}, but changes aren't tracked yet.`,
      actions: [btn('Link', () => ACTIONS.link(row), 'primary')],
    },
    pending: {
      tone: 'informative',
      title: 'Linking',
      text: 'Linked by a skill. Tracking starts with the next check.',
      actions: [btn('Check again', () => refresh(), 'primary'), btn('Remove link', () => ACTIONS.forget(row), 'quiet')],
    },
    error: {
      tone: 'negative',
      title: 'Couldn\'t check for updates',
      text: row.error ?? 'Something went wrong. No changes were made.',
      actions: [btn('Try again', () => refresh(), 'primary')],
    },
  }[row.state];
  if (!box) return null;
  return h(
    'div',
    { class: `attention ${box.tone}`, role: 'status' },
    h('strong', {}, box.title),
    h('p', {}, box.text),
    h('div', { class: 'attention-actions' }, box.actions),
  );
}

// ---------- changes (Compare with source) ----------
function diffView(before, after) {
  return h('p', { class: 'diff' }, wordDiff(before, after).map((part) => (part.type === 'same'
    ? part.text
    : h(part.type === 'add' ? 'ins' : 'del', {}, part.text))));
}

function changes(row) {
  const parts = [];
  row.changed.forEach((change) => parts.push(h('div', { class: 'change' }, h('code', {}, change.key), diffView(change.before, change.after))));
  if (row.missing.length) {
    parts.push(h('h4', {}, 'No longer on the page'));
    parts.push(h('p', {}, row.missing.map((key) => h('code', {}, key))));
  }
  if (!parts.length) parts.push(h('p', { class: 'muted' }, 'No changes on the source page since the last sync.'));
  return h('div', { class: 'changes' }, h('h4', {}, 'Changed on the source page since the last sync'), parts);
}

// ---------- menus ----------
const webItems = (paths, scope) => (state.backend.status && paths.length ? [
  { label: `Preview${scope}`, run: () => ACTIONS.web('preview', paths[0], 'all') },
  { label: `Publish${scope}`, run: () => ACTIONS.web('publish', paths[0], 'all') },
] : []);

function contentMenuItems(row, { inPanel = false, pageItems = [] } = {}) {
  const linked = row.link && !row.link.pending;
  const edited = STATES[row.state]?.edited;
  return [
    row.doc ? { label: 'Open', href: state.backend.formUrl(row.target) } : null,
    row.source && row.source !== state.focus ? { label: 'Open source page', href: state.backend.editUrl(row.source) } : null,
    inPanel ? { label: 'View in Omnichannel app', href: appUrl() } : null,
    '-',
    ...(row.doc ? [
      { label: 'Preview', run: () => ACTIONS.web('preview', row.source, row.target) },
      { label: 'Publish', run: () => ACTIONS.web('publish', row.source, row.target) },
    ] : []),
    '-',
    ...pageItems,
    '-',
    linked && row.state !== 'unlinked' && (row.changed.length || row.missing.length) ? { label: state.open.has(row.target) ? 'Hide changes' : 'Compare with source', run: () => ACTIONS.compare(row) } : null,
    linked && ['in-sync', 'local-edits', 'target-edited'].includes(row.state) ? {
      label: edited ? 'Replace with source' : 'Update from source',
      run: () => ACTIONS.resync(row, { confirmEdits: edited }),
    } : null,
    '-',
    linked && row.state !== 'unlinked' && row.state !== 'target-missing' ? { label: 'Unlink from source', danger: true, run: () => ACTIONS.unlink(row) } : null,
    row.state === 'unlinked' ? { label: 'Relink to source', run: () => ACTIONS.relink(row) } : null,
    row.link && ['unlinked', 'source-missing'].includes(row.state) ? { label: 'Remove link', danger: true, run: () => ACTIONS.forget(row) } : null,
  ];
}

// ---------- linked content card (editor panel) ----------
function blockChips(row) {
  const keys = (row.link?.blocks ?? row.doc?.used ?? [])
    .map((block) => block.key ?? blockKey(block));
  if (!keys.length) return null;
  const changedKeys = new Set(row.changed.map((c) => c.key));
  const missingKeys = new Set(row.missing);
  return h('div', { class: 'blocks' }, keys.map((key) => {
    let tone = '';
    if (changedKeys.has(key)) tone = 'changed';
    else if (missingKeys.has(key)) tone = 'missing';
    return h('code', { class: tone }, key);
  }));
}

const docLink = (row, cls) => (row.doc
  ? h('a', {
    class: cls, href: state.backend.formUrl(row.target), target: '_blank', rel: 'noopener', title: row.target,
  }, docName(row))
  : h('span', { class: cls, title: row.target }, docName(row)));

const syncDot = (row) => {
  const sync = syncInfo(row);
  return dot(sync.label, sync.tone, { title: [sync.edited ? 'Edited in the channel content.' : '', row.link?.syncedAt ? `Last synced ${formatDate(row.link.syncedAt)}` : ''].filter(Boolean).join(' ') || undefined });
};

function card(row) {
  const sync = syncInfo(row);
  return h(
    'article',
    { class: `card state-${row.state}` },
    h(
      'div',
      { class: 'card-head' },
      badge(row.channel, 'channel'),
      docLink(row, 'card-name'),
      menu(`card:${row.target}`, contentMenuItems(row, { inPanel: !!state.focus }), `Actions for ${docName(row)}`),
    ),
    h(
      'div',
      { class: 'dots' },
      syncDot(row),
      row.doc ? publishDot(row.target) : null,
      sync.edited ? h('span', { class: 'muted small' }, 'Edited') : null,
    ),
    attention(row),
    state.open.has(row.target) ? changes(row) : null,
  );
}

// ---------- editor panel ----------
function overall(rows) {
  if (!rows.length) return null;
  const attentionRows = rows.filter((row) => needsAction(row.state));
  if (!attentionRows.length) {
    return rows.every((row) => row.state === 'unlinked') ? pill('Independent', 'neutral') : pill('Up to date', 'positive');
  }
  const worst = syncInfo(attentionRows[0]);
  return pill(attentionRows.length === 1 ? worst.label : `${attentionRows.length} need attention`, worst.tone);
}

const lastSynced = (rows) => {
  const times = rows.map((row) => Date.parse(row.link?.syncedAt ?? '')).filter((t) => !Number.isNaN(t));
  return times.length ? h('span', { class: 'muted small' }, `Last synced ${formatDate(new Date(Math.max(...times)).toISOString())}`) : null;
};

function sourcePanel(rows) {
  const page = state.focus;
  const docPaths = rows.filter((row) => row.doc).map((row) => row.target);
  return [
    h(
      'div',
      { class: 'identity' },
      rows.length
        ? h('div', { class: 'sync-line' }, overall(rows), lastSynced(rows))
        : h('p', { class: 'muted' }, 'No channel content is linked to this page yet.'),
      menu('page', [
        { label: 'View in Omnichannel app', href: appUrl() },
        '-',
        ...webItems([page, ...docPaths], docPaths.length ? ' page + linked content' : ' page'),
        ...(docPaths.length > 1 ? [
          { label: 'Preview linked content only', run: () => ACTIONS.web('preview', page, 'docs') },
          { label: 'Publish linked content only', run: () => ACTIONS.web('publish', page, 'docs') },
        ] : []),
      ], 'Page actions'),
    ),
    h(
      'section',
      { class: 'linked' },
      state.busy && !rows.length ? h('p', { class: 'muted small' }, 'Loading…') : null,
      rows.map((row) => card(row)),
      h('button', {
        type: 'button', class: 'btn add', disabled: state.busy, onclick: () => createDialog(page),
      }, h('span', { 'aria-hidden': 'true' }, '+ '), 'Create linked content'),
    ),
  ];
}

function contentPanel(row) {
  const sync = syncInfo(row);
  const unlinked = row.state === 'unlinked';
  const source = row.source
    ? h('a', { href: state.backend.editUrl(row.source), target: '_blank', rel: 'noopener' }, state.sourceTitle || toPagePath(row.source))
    : '—';
  return [
    h(
      'div',
      { class: 'identity' },
      h(
        'div',
        { class: 'source-line' },
        h('span', { class: 'muted small' }, unlinked ? 'Unlinked from' : 'Source page'),
        h('h2', { class: 'title' }, source),
      ),
      menu('page', contentMenuItems(row, { inPanel: true }).filter((item) => item?.label !== 'Open'), 'Content actions'),
    ),
    h(
      'div',
      { class: 'sync-line' },
      unlinked
        ? h('span', { class: 'muted' }, 'This content doesn\'t receive updates from its source.')
        : pill(sync.label, sync.tone),
      unlinked ? null : lastSynced([row]),
      state.backend.status ? publishDot(row.target) : null,
    ),
    attention(row),
    state.open.has(row.target) ? changes(row) : null,
  ];
}

function panelView() {
  const rows = state.rows.filter((row) => row.source === state.focus || row.target === state.focus);
  const own = rows.find((row) => row.target === state.focus);
  return h('div', { class: 'panel' }, own ? contentPanel(own) : sourcePanel(rows));
}

// ---------- full app ----------
function visibleRows() {
  let { rows } = state;
  const query = state.sourceFilter.trim().toLowerCase();
  if (query) rows = rows.filter((row) => [row.source ?? '', toPagePath(row.source ?? '')].some((v) => v.toLowerCase().includes(query)));
  if (state.filter === 'action') rows = rows.filter((row) => needsAction(row.state));
  else if (state.filter !== 'all') rows = rows.filter((row) => row.channel === state.filter);
  return rows;
}

const HEADERS = ['Source page', 'Channel', 'Linked content', 'Status', 'Published', 'Last synced', 'Blocks', ''];

function groups(rows) {
  if (!rows.length) {
    if (state.busy) return h('p', { class: 'empty' }, 'Loading…');
    if (state.rows.length) return h('p', { class: 'empty' }, 'Nothing matches the filters.');
    return h('p', { class: 'empty' }, 'No linked channel content yet. Set up channels in Settings, then use Create linked content.');
  }
  const bySource = new Map();
  rows.forEach((row) => {
    const key = row.source ?? '(unknown source)';
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push(row);
  });
  const body = [...bySource.entries()].map(([source, list]) => {
    const known = source.startsWith('/');
    const docPaths = list.filter((row) => row.doc).map((row) => row.target);
    // Page actions live in each row's menu, so every row has a single … menu.
    const pageItems = known ? [
      { label: 'Create linked content from this page', run: () => createDialog(source) },
      ...webItems([source, ...docPaths], ' page + linked content'),
    ] : [];
    const trs = [];
    list.forEach((row) => {
      const tr = h(
        'tr',
        { class: `item state-${row.state}` },
        h('td', {}, badge(row.channel, 'channel')),
        h('td', { class: 'name' }, docLink(row, 'doc-name'), h('div', { class: 'muted small path' }, row.target)),
        h('td', {}, syncDot(row), syncInfo(row).edited ? h('span', { class: 'muted small' }, ' · Edited') : null),
        h('td', {}, row.doc ? publishDot(row.target) : null),
        h('td', { class: 'muted small nowrap' }, row.link?.syncedAt ? formatDate(row.link.syncedAt) : '—'),
        h('td', {}, blockChips(row)),
        h('td', { class: 'actions' }, menu(`card:${row.target}`, contentMenuItems(row, { pageItems }), `Actions for ${docName(row)}`)),
      );
      trs.push(tr);
      const extra = [attention(row), state.open.has(row.target) ? changes(row) : null]
        .filter(Boolean);
      // The source cell spans this row, so it covers every other column.
      if (extra.length) trs.push(h('tr', { class: 'detail' }, h('td', { colspan: HEADERS.length - 1 }, extra)));
    });
    trs[0].prepend(h(
      'td',
      { class: 'source', rowspan: trs.length },
      h(
        'div',
        { class: 'source-name' },
        known ? h('a', { href: state.backend.editUrl(source), target: '_blank', rel: 'noopener' }, toPagePath(source)) : h('span', {}, source),
        known ? publishDot(source) : null,
      ),
    ));
    return h('tbody', { class: 'group' }, trs);
  });
  return h(
    'div',
    { class: 'table-wrap' },
    h(
      'table',
      { class: 'links' },
      h('thead', {}, h('tr', {}, HEADERS
        .map((label) => h('th', { scope: 'col' }, label || h('span', { class: 'sr-only' }, 'Actions'))))),
      body,
    ),
  );
}

function toolbar() {
  const { rows } = state;
  const attentionCount = rows.filter((row) => needsAction(row.state)).length;
  const upToDate = rows.filter((row) => ['in-sync', 'local-edits', 'target-edited'].includes(row.state)).length;
  const independent = rows.filter((row) => row.state === 'unlinked').length;
  const notLinked = rows.filter((row) => row.state === 'not-linked').length;
  const channels = [...new Set(rows.map((row) => row.channel))].sort();
  return h(
    'div',
    { class: 'toolbar' },
    h(
      'div',
      { class: 'chips' },
      upToDate ? dot(`${upToDate} up to date`, 'positive') : null,
      attentionCount ? dot(`${attentionCount} need${attentionCount === 1 ? 's' : ''} attention`, 'notice') : null,
      independent ? dot(`${independent} independent`, 'neutral') : null,
    ),
    h(
      'div',
      { class: 'controls' },
      h(
        'select',
        { onchange: (e) => { state.filter = e.target.value; render(); }, 'aria-label': 'Filter' },
        [['all', 'All'], ['action', 'Needs attention'], ...channels.map((c) => [c, `Channel: ${c}`])]
          .map(([value, label]) => h('option', { value, selected: state.filter === value }, label)),
      ),
      h('input', {
        type: 'search',
        class: 'source-filter',
        placeholder: 'Filter source pages',
        'aria-label': 'Filter source pages',
        value: state.sourceFilter,
        oninput: (e) => {
          state.sourceFilter = e.target.value;
          const pos = e.target.selectionStart;
          render();
          const input = app.querySelector('.source-filter');
          input.focus();
          input.setSelectionRange(pos, pos);
        },
      }),
      notLinked ? h('button', {
        type: 'button', class: 'btn', disabled: state.busy, onclick: ACTIONS.linkAll,
      }, `Link all (${notLinked})`) : null,
      h('button', {
        type: 'button', class: 'btn', disabled: state.busy, onclick: () => refresh(),
      }, state.busy ? 'Checking…' : 'Check again'),
      h('button', {
        type: 'button', class: 'btn primary', disabled: state.busy, onclick: () => createDialog(null),
      }, '+ Create linked content'),
    ),
  );
}

function demoBar() {
  const { simulate } = state.backend;
  if (!simulate) return null;
  return h(
    'details',
    { class: 'demo' },
    h('summary', {}, 'Demo: simulate changes'),
    h('div', { class: 'demo-buttons' }, Object.entries(simulate).map(([label, fn]) => h('button', {
      type: 'button',
      class: 'btn small',
      onclick: async () => {
        fn();
        state.backend.afterSimulate?.();
        if (label === 'Reset demo') await state.backend.writeJson(STORE_PATH, null);
        await refresh({ tone: 'informative', text: `Demo: ${label}.` });
      },
    }, label))),
  );
}

// Toast-like message; success messages go away on their own.
function messageView() {
  const { message } = state;
  if (!message) return null;
  if (message.tone === 'positive' && !message.timer) {
    message.timer = setTimeout(() => {
      if (state.message !== message) return;
      state.message = null;
      render();
    }, 6000);
  }
  return h(
    'div',
    { class: `message ${message.tone}`, role: 'status' },
    message.tone === 'positive' ? h('span', { 'aria-hidden': 'true', class: 'message-icon' }, '✓') : null,
    h('span', { class: 'message-text' }, message.text),
    h('button', {
      type: 'button', class: 'icon-btn', 'aria-label': 'Dismiss', title: 'Dismiss', onclick: () => { state.message = null; render(); },
    }, '×'),
  );
}

function render() {
  const panel = !!state.focus;
  app.classList.toggle('in-panel', panel);
  app.replaceChildren(...[
    panel ? null : h(
      'header',
      { class: 'top' },
      h('h1', {}, 'Omnichannel'),
      state.backend && state.canConfigure && !state.settings ? h('button', {
        type: 'button', class: 'btn', disabled: state.busy, onclick: SETTINGS.open, title: 'Set up channels, skills and folders',
      }, 'Settings') : null,
    ),
    state.backend && !state.settings && !panel ? toolbar() : null,
    messageView(),
    state.backend ? entriesNotice() : null,
    state.settings ? settingsView() : null,
    state.backend && !state.settings && panel ? panelView() : null,
    state.backend && !state.settings && !panel ? groups(visibleRows()) : null,
    state.backend && !state.settings ? demoBar() : null,
  ].filter(Boolean));
}

// ---------- boot ----------
function siteFromHash() {
  const [, org, repo] = window.location.hash.replace(/^#/, '').split('/');
  return org && repo ? { org, repo } : null;
}

async function connectDa() {
  const nx = params.get('nx') ? `https://${params.get('nx')}--da-nx--adobe.aem.live` : 'https://da.live';
  const timeout = new Promise((_, reject) => { setTimeout(() => reject(new Error('No answer from Experience Workspace after 8 seconds')), 8000); });
  const { default: DA_SDK } = await Promise.race([import(`${nx}/nx/utils/sdk.js`), timeout]);
  const sdk = await Promise.race([DA_SDK, timeout]);
  const ctx = sdk.context ?? {};
  const hashSite = siteFromHash();
  const site = hashSite ?? { org: params.get('org') ?? ctx.org, repo: params.get('repo') ?? ctx.repo };
  if (!site.org || !site.repo) throw new Error('No site. Open with #/<org>/<site>.');
  // Panel mode: DA opened the app in the editor for a page. The full app is opened with
  // #/<org>/<site>.
  const pagePath = !hashSite && ctx.path && !ctx.path.startsWith('/tools/') && ctx.path !== '/' ? ctx.path : null;
  if (pagePath) {
    state.focus = pagePath.endsWith('.html') ? pagePath : `${pagePath}.html`;
  }
  return createDaBackend({
    ...site,
    token: sdk.token,
    daFetch: sdk.actions?.daFetch,
    setPrompt: sdk.actions?.setPrompt,
  });
}

async function boot() {
  const inFrame = window.parent !== window;
  const mock = params.has('mock') || !inFrame;
  render();
  try {
    state.backend = mock ? createMockBackend() : await connectDa();
    if (mock && params.get('page')) state.focus = toDaPath(params.get('page'));
  } catch (error) {
    state.message = { tone: 'negative', text: `${error.message} Showing demo data instead.` };
    state.backend = createMockBackend();
  }
  if (state.backend.mode === 'mock' && !state.message) {
    state.message = { tone: 'informative', text: 'Demo mode: open this app from da.live to work on a real site.' };
  }
  if (!state.focus) {
    // Settings is only offered to users who can save the channel config; DA enforces it on save
    // too.
    state.backend.canWrite?.(CHANNELS_PATH).then((ok) => {
      state.canConfigure = ok;
      render();
    }).catch(() => {});
  }
  await refresh(state.message);
  if (!state.focus) await checkEntries();
  // #/<org>/<site>/setup (link from the omni-setup skill): add the missing site-config rows right
  // away.
  const setup = window.location.hash.split('/')[3] === 'setup';
  const { entries } = state;
  const complete = entries && entries.apps && entries.library && entries.editor;
  if (setup && entries && state.backend.writeConfig && !complete) {
    await SETTINGS.addEntries();
  }
}

boot();
