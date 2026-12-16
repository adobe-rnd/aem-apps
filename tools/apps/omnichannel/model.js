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
// Pure logic: links, status, diff. No DOM, no network.

export const STORE_PATH = '/.da/omni/links.json';
export const STORE_VERSION = 1;

// cyrb53: small, fast, stable string hash (hex).
/* eslint-disable no-bitwise */
export function hash(str = '') {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}
/* eslint-enable no-bitwise */

export const normalize = (text = '') => text.replace(/\s+/g, ' ').trim();

// "/" → "/index.html", "/sell" → "/sell.html", "/docs/" → "/docs/index.html"
export function toDaPath(page = '/') {
  let path = page.trim() || '/';
  if (!path.startsWith('/')) path = `/${path}`;
  if (path.endsWith('/')) return `${path}index.html`;
  return /\.[a-z0-9]+$/i.test(path.split('/').pop()) ? path : `${path}.html`;
}

// "/index.html" → "/", "/sell.html" → "/sell"
export function toPagePath(daPath = '/index.html') {
  const path = daPath.replace(/\.html$/, '');
  return path.endsWith('/index') ? path.slice(0, -5) || '/' : path;
}

export const blockKey = ({ name, variant }) => (variant ? `${name}.${variant}` : name);

export const skillFor = (channel) => `push-to-${channel}`;

export function emptyStore() {
  return { version: STORE_VERSION, links: [] };
}

const parseSnapshot = (text) => {
  try {
    const blocks = JSON.parse(text);
    return Array.isArray(blocks) ? blocks : null;
  } catch {
    return null;
  }
};

// Stored as a DA sheet (one row per link, all values strings) so it opens in da.live/sheet.
// Readable columns first; `snapshot` holds the block hashes and text as JSON.
const fromRow = (row) => {
  // A skill registers a link without a snapshot; the app takes the baseline on its next check.
  // A snapshot that can't be read (e.g. edited by hand in the sheet) is treated the same way.
  const blocks = row.snapshot ? parseSnapshot(row.snapshot) : null;
  return {
    target: row.target,
    channel: row.channel,
    schema: row.schema,
    source: row.source,
    blocks: blocks ?? [],
    ...(blocks ? {} : { pending: true, sourceBlocks: row.sourceBlocks ?? '' }),
    targetHash: row.targetHash,
    linkedAt: row.linkedAt,
    syncedAt: row.syncedAt,
    unlinked: row.unlinked === 'true',
    ...(row.localEdits === 'true' ? { localEdits: true } : {}),
    ...(row.unlinkedAt ? { unlinkedAt: row.unlinkedAt } : {}),
  };
};

export function toSheet(store) {
  const data = store.links.map((link) => ({
    target: link.target,
    channel: link.channel,
    source: link.source,
    sourceBlocks: link.pending ? (link.sourceBlocks ?? '') : link.blocks.map((block) => block.key).join(', '),
    unlinked: String(Boolean(link.unlinked)),
    localEdits: String(Boolean(link.localEdits)),
    unlinkedAt: link.unlinkedAt ?? '',
    syncedAt: link.syncedAt ?? '',
    linkedAt: link.linkedAt ?? '',
    schema: link.schema ?? '',
    targetHash: link.targetHash ?? '',
    snapshot: link.pending ? '' : JSON.stringify(link.blocks),
  }));
  return {
    total: data.length, limit: data.length, offset: 0, data, ':type': 'sheet',
  };
}

export function readStore(json) {
  // The DA sheet editor leaves an empty row when all rows are deleted; skip rows without a target.
  if (Array.isArray(json?.data)) {
    return { version: STORE_VERSION, links: json.data.filter((row) => String(row.target ?? '').trim()).map(fromRow) };
  }
  if (Array.isArray(json?.links)) {
    return { version: json.version ?? STORE_VERSION, links: json.links };
  }
  return emptyStore();
}

export const findLink = (store, target) => store.links.find((link) => link.target === target);

const snapshot = (blocks) => blocks.map(({
  key, name, variant, hash: blockHash, text,
}) => ({
  key, name, variant: variant ?? null, hash: blockHash, text,
}));

// doc: parsed channel doc ({ target, channel, schema, sourcePage, used })
// source: { blocks } matched source blocks (found ones only), target: { hash }
export function createLink({
  doc, sourceBlocks, targetHash, now = new Date().toISOString(),
}) {
  return {
    target: doc.target,
    channel: doc.channel,
    schema: doc.schema,
    source: toDaPath(doc.sourcePage),
    blocks: snapshot(sourceBlocks),
    targetHash,
    linkedAt: now,
    syncedAt: now,
    unlinked: false,
  };
}

export function upsertLink(store, link) {
  const links = store.links.filter((each) => each.target !== link.target);
  return { ...store, links: [...links, link].sort((a, b) => a.target.localeCompare(b.target)) };
}

export function removeLink(store, target) {
  return { ...store, links: store.links.filter((link) => link.target !== target) };
}

// Labels follow the Experience Workspace multi-site (MSM) terms. Edits in the channel doc alone
// are customizations: the content stays "Up to date" until the page changes too.
export const STATES = {
  'in-sync': { label: 'Up to date', tone: 'positive', rank: 6 },
  'source-changed': { label: 'Updates available', tone: 'notice', rank: 2 },
  'target-edited': {
    label: 'Up to date', tone: 'positive', rank: 5, edited: true,
  },
  'both-changed': { label: 'Conflicts', tone: 'notice', rank: 1 },
  'source-missing': { label: 'Source missing', tone: 'negative', rank: 0 },
  'target-missing': { label: 'Content missing', tone: 'negative', rank: 0 },
  unlinked: { label: 'Independent', tone: 'neutral', rank: 7 },
  'not-linked': { label: 'Not linked', tone: 'neutral', rank: 3 },
  pending: { label: 'Linking', tone: 'informative', rank: 3 },
  'local-edits': {
    label: 'Up to date', tone: 'positive', rank: 5, edited: true,
  },
  checking: { label: 'Checking…', tone: 'neutral', rank: 8 },
  error: { label: 'Sync failed', tone: 'negative', rank: 0 },
};

// current: { sourceBlocks: [{ key, hash, text, found }] | null (page missing),
//            targetHash: string | null (doc missing) }
export function linkStatus(link, current) {
  if (link.unlinked) return { state: 'unlinked', changed: [], missing: [] };
  if (current.targetHash === null) return { state: 'target-missing', changed: [], missing: [] };
  if (current.sourceBlocks === null) {
    return { state: 'source-missing', changed: [], missing: link.blocks.map((b) => b.key) };
  }
  const byKey = new Map(current.sourceBlocks.map((block) => [block.key, block]));
  const missing = [];
  const changed = [];
  link.blocks.forEach((before) => {
    const now = byKey.get(before.key);
    if (!now || now.found === false) {
      missing.push(before.key);
      return;
    }
    if (now.hash !== before.hash) {
      changed.push({ key: before.key, before: before.text, after: now.text });
    }
  });
  if (missing.length) return { state: 'source-missing', changed, missing };
  const sourceChanged = changed.length > 0;
  const targetChanged = current.targetHash !== link.targetHash;
  let state = 'in-sync';
  if (sourceChanged && targetChanged) state = 'both-changed';
  else if (sourceChanged) state = 'source-changed';
  else if (targetChanged) state = 'target-edited';
  // Accepted by hand: the doc no longer is what the skill would generate from the page.
  else if (link.localEdits) state = 'local-edits';
  return { state, changed, missing };
}

// Take the current source and channel doc as the new baseline.
export function acceptCurrent(link, current, now = new Date().toISOString()) {
  const byKey = new Map(current.sourceBlocks.map((block) => [block.key, block]));
  return {
    ...link,
    blocks: snapshot(link.blocks.map((block) => byKey.get(block.key) ?? block)),
    targetHash: current.targetHash,
    syncedAt: now,
    localEdits: true,
  };
}

// Turn a link registered by a skill into a full link (snapshot of the current page and doc).
export function baselinePending(
  link,
  { doc, sourceBlocks, targetHash },
  now = new Date().toISOString(),
) {
  const full = createLink({
    doc: { ...doc, target: link.target }, sourceBlocks, targetHash, now,
  });
  return {
    ...full,
    channel: link.channel || full.channel,
    source: link.source || full.source,
    linkedAt: link.linkedAt || now,
    syncedAt: link.syncedAt || now,
    unlinked: link.unlinked,
    ...(link.unlinkedAt ? { unlinkedAt: link.unlinkedAt } : {}),
  };
}

export const setUnlinked = (link, unlinked, now = new Date().toISOString()) => ({
  ...link,
  unlinked,
  ...(unlinked ? { unlinkedAt: now } : { unlinkedAt: undefined }),
});

export const CHANNELS_PATH = '/.da/omni/channels.json';
export const CHANNEL_ROOT = '/omnichannel';
export const defaultFolder = (name) => `${CHANNEL_ROOT}/${name}`;

// "channels/sms/" or " /channels/sms " → "/channels/sms"
export const normalizeFolder = (value) => {
  const path = String(value ?? '').trim().replace(/\/+$/, '').replace(/\/{2,}/g, '/');
  if (!path) return '';
  return path.startsWith('/') ? path : `/${path}`;
};

// Channel config sheet: name, skill, path (folder for the channel docs), optional prompt template
// ({skill} {channel} {page} {target} {folder}).
// Without a sheet, channels seen in existing docs fall back to push-to-<channel> under
// /omnichannel/<channel>.
export function readChannels(json, seen = []) {
  const data = Array.isArray(json?.data) ? json.data : (json?.data?.data ?? []);
  const configured = data
    .map((row) => ({
      name: String(row.name ?? '').trim(),
      skill: String(row.skill ?? '').trim(),
      path: normalizeFolder(row.path),
      prompt: String(row.prompt ?? '').trim(),
    }))
    .filter((row) => row.name)
    .map((row) => ({
      ...row,
      skill: row.skill || skillFor(row.name),
      path: row.path || defaultFolder(row.name),
    }));
  const names = new Set(configured.map((row) => row.name));
  const fallback = [...new Set(seen)].filter((name) => name && name !== '?' && !names.has(name))
    .map((name) => ({
      name, skill: skillFor(name), path: defaultFolder(name), prompt: '', fallback: true,
    }));
  return [...configured, ...fallback];
}

// Problems that block saving the channel config; empty when it is fine.
export function validateChannels(channels) {
  const problems = [];
  const names = new Set();
  channels.forEach((c, i) => {
    const label = c.name || `Row ${i + 1}`;
    if (!c.name) problems.push(`Row ${i + 1}: enter a channel name.`);
    else if (!/^[a-z0-9][a-z0-9-]*$/.test(c.name)) problems.push(`${label}: use lowercase letters, digits and dashes for the name.`);
    else if (names.has(c.name)) problems.push(`${label}: the name is used twice.`);
    names.add(c.name);
    const folder = normalizeFolder(c.path);
    if (folder.startsWith('/.')) problems.push(`${label}: pick a content folder, e.g. /channels/${c.name || 'sms'}.`);
    if (/\.html$/.test(folder)) problems.push(`${label}: the path is a folder, not a page.`);
  });
  return problems;
}

export function channelsSheet(channels, existing = {}) {
  const data = channels.map((c) => ({
    name: c.name.trim(),
    skill: c.skill.trim() || skillFor(c.name.trim()),
    path: normalizeFolder(c.path) || defaultFolder(c.name.trim()),
    prompt: (c.prompt ?? '').trim(),
  }));
  const keep = Object.fromEntries(Object.entries(existing ?? {}).filter(([key]) => key.startsWith(':') && key !== ':type' && key !== ':names'));
  return {
    ...keep, total: data.length, limit: data.length, offset: 0, data, ':type': 'sheet',
  };
}

// Folders to look in for channel docs: every channel's folder plus the default root.
export function channelFolders(channels) {
  const paths = channels.map((c) => c.path).filter(Boolean);
  const folders = [...new Set([CHANNEL_ROOT, ...paths])].sort();
  return folders.filter((folder) => !folders.some((other) => other !== folder && folder.startsWith(`${other}/`)));
}

export const channelSkill = (channels, name) => channels?.find((c) => c.name === name)?.skill
  ?? skillFor(name);

export function channelPrompt(channel, { page, target } = {}) {
  const pagePath = toPagePath(page);
  const folder = channel.path || defaultFolder(channel.name);
  const vars = {
    skill: channel.skill, channel: channel.name, page: pagePath, target: target ?? '', folder,
  };
  if (channel.prompt) return channel.prompt.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all);
  return target
    ? `Use the ${channel.skill} skill to update the ${channel.name} channel from page ${pagePath}. It overwrites ${target}. Save without asking.`
    : `Use the ${channel.skill} skill to create the ${channel.name} channel from page ${pagePath}. Save it in the folder ${folder}. Save without asking.`;
}

// One prompt that runs every channel's skill for a page, one after another.
export function allChannelsPrompt(channels, { page, targets = {} } = {}) {
  if (channels.length === 1) {
    return channelPrompt(channels[0], { page, target: targets[channels[0].name] });
  }
  const steps = channels.map((c, i) => `${i + 1}. ${channelPrompt(c, { page, target: targets[c.name] })}`);
  return `Create or update every channel for page ${toPagePath(page)}. Run these one after another, without asking, and give one combined summary at the end:\n${steps.join('\n')}`;
}

export function resyncPrompt(link, channels) {
  const channel = channels?.find((c) => c.name === link.channel)
    ?? {
      name: link.channel, skill: skillFor(link.channel), path: '', prompt: '',
    };
  return channelPrompt(channel, { page: link.source, target: link.target });
}

// Conflicts: apply the page changes but keep the edits made in the channel doc.
export function mergePrompt(link, channels) {
  const channel = channels?.find((c) => c.name === link.channel)
    ?? {
      name: link.channel, skill: skillFor(link.channel), path: '', prompt: '',
    };
  const keep = `Keep the edits made in ${link.target} where they don't conflict with the page changes.`;
  if (channel.prompt) return `${channelPrompt(channel, { page: link.source, target: link.target })} ${keep}`;
  return `Use the ${channel.skill} skill to update the ${channel.name} channel from page ${toPagePath(link.source)}. Update ${link.target} in place: apply what changed on the page. ${keep} Save without asking.`;
}

// Main action of the "needs attention" box.
export const nextAction = (state) => ({
  'source-changed': 'resync',
  'both-changed': 'merge',
  'source-missing': 'compare',
  'target-missing': 'recreate',
  'not-linked': 'link',
  pending: 'check',
  error: 'check',
}[state] ?? null);

// States an author should look at ("Needs attention" filter). Kept versions (edited) and
// Independent are deliberate.
const NEEDS_ACTION = new Set(['source-changed', 'both-changed', 'source-missing', 'target-missing', 'not-linked', 'error']);
export const needsAction = (state) => NEEDS_ACTION.has(state);

export function countStates(rows) {
  const counts = {};
  rows.forEach((row) => { counts[row.state] = (counts[row.state] ?? 0) + 1; });
  return counts;
}

export const byUrgency = (a, b) => (STATES[a.state]?.rank ?? 9) - (STATES[b.state]?.rank ?? 9)
  || a.target.localeCompare(b.target);

// Word diff (LCS). Bounded: falls back to delete-all/add-all for very long texts.
export function wordDiff(before = '', after = '') {
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  if (a.length * b.length > 400000) {
    return [{ type: 'del', text: before }, { type: 'add', text: after }];
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  const push = (type, text) => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push('same', a[i]); i += 1; j += 1; } else if (dp[i + 1][j] >= dp[i][j + 1]) { push('del', a[i]); i += 1; } else { push('add', b[j]); j += 1; }
  }
  while (i < a.length) { push('del', a[i]); i += 1; }
  while (j < b.length) { push('add', b[j]); j += 1; }
  return out;
}

// ---------- site config entries (Apps card + editor panel) ----------
export const APP_TITLE = 'Omnichannel';
export const APP_HOST = { owner: 'adobe-rnd', repo: 'aem-apps' };

// Where this copy of the app is hosted (main--<repo>--<owner>.aem.live, or .preview.da.live inside
// da.live), so self-hosted copies point to themselves.
export function appHostFrom(hostname = '') {
  const match = hostname.match(/^[^-.]+--([^.]+)--([^.]+)\.(aem\.live|aem\.page|preview\.da\.live)$/);
  return match ? { owner: match[2], repo: match[1] } : APP_HOST;
}

export const configEntries = ({ org, repo }, host = APP_HOST) => {
  const origin = `https://main--${host.repo}--${host.owner}.aem.live`;
  return {
    apps: {
      title: APP_TITLE,
      description: 'See which channel content (email, app, …) was generated from which page, and what is out of date.',
      image: `${origin}/tools/apps/omnichannel/omnichannel-card.svg`,
      path: `https://da.live/app/${host.owner}/${host.repo}/tools/apps/omnichannel/omnichannel#/${org}/${repo}`,
    },
    library: {
      title: APP_TITLE,
      path: `${origin}/tools/apps/omnichannel/omnichannel.html`,
      experience: 'inline',
    },
  };
};

const hasEntry = (config, sheet) => (config?.[sheet]?.data ?? [])
  .some((row) => row.title === APP_TITLE || String(row.path ?? '').includes('/omnichannel/omnichannel'));

// `editor.path` rules open channel docs in the form editor. DA reads them (key/value rows) from the
// first sheet of the site config; the longest matching prefix wins.
export const FORM_EDITOR = 'https://da.live/form#';
const firstSheet = (config) => config?.[':names']?.[0] ?? 'data';
const editorRules = (config) => (config?.[firstSheet(config)]?.data ?? [])
  .filter((row) => row.key === 'editor.path' && row.value)
  .map((row) => String(row.value).split('='));

// Channel folders whose docs do not open in the form editor yet.
export function missingEditorPaths(config, { org, repo }, folders = [CHANNEL_ROOT]) {
  const rules = editorRules(config);
  return folders.filter((folder) => {
    const path = `/${org}/${repo}${folder}`;
    const match = rules.filter(([prefix]) => `${path}/`.startsWith(prefix))
      .sort((a, b) => b[0].length - a[0].length)[0];
    return !match?.[1]?.includes('/form#');
  });
}

// Which of the entries are already in the DA site config (multi-sheet JSON).
export const configStatus = (config, site, folders) => ({
  apps: hasEntry(config, 'apps'),
  library: hasEntry(config, 'library'),
  editor: !site || missingEditorPaths(config, site, folders).length === 0,
});

const appendRows = (config, sheet, rows) => {
  const existing = config[sheet] ?? { offset: 0, data: [] };
  const data = [...(existing.data ?? []), ...rows];
  config[sheet] = {
    ...existing, total: data.length, limit: data.length, offset: existing.offset ?? 0, data,
  };
  const names = config[':names'] ?? [];
  if (!names.includes(sheet)) config[':names'] = [...names, sheet];
};

// Adds the missing entries; every other sheet, row and key stays as it is.
export function addConfigEntries(config, site, host = APP_HOST, folders = [CHANNEL_ROOT]) {
  const out = structuredClone(config ?? {});
  const added = [];
  const missing = missingEditorPaths(out, site, folders);
  if (missing.length) {
    appendRows(out, firstSheet(out), missing.map((folder) => ({
      key: 'editor.path', value: `/${site.org}/${site.repo}${folder}=${FORM_EDITOR}`,
    })));
    added.push('editor');
  }
  Object.entries(configEntries(site, host)).forEach(([sheet, row]) => {
    if (hasEntry(out, sheet)) return;
    appendRows(out, sheet, [row]);
    added.push(sheet);
  });
  if (added.length && !out[':type']) out[':type'] = 'multi-sheet';
  return { config: out, added };
}

// ---------- preview / publish ----------
// Paths for a page's Preview / Publish option: 'all' = the page and its channel docs,
// 'docs' = only the channel docs, otherwise the one channel doc path. Docs that don't exist are
// left out.
export function webPaths(rows, page, choice) {
  const docs = [...new Set(rows
    .filter((row) => row.doc && (row.source === page || row.target === page))
    .map((row) => row.target))];
  if (choice === 'all') return [page, ...docs.filter((path) => path !== page)];
  if (choice === 'docs') return docs;
  return docs.includes(choice) ? [choice] : [];
}

// Where a fixed menu opens for a button rect: below, unless it doesn't fit there and there's more
// room
// above. It scrolls (maxHeight) if it fits on neither side.
export function menuPosition({ top: btnTop, bottom: btnBottom }, height, viewport) {
  const roomBelow = viewport - btnBottom - 12;
  const roomAbove = btnTop - 12;
  const up = height > roomBelow && roomAbove > roomBelow;
  const maxHeight = Math.max(80, up ? roomAbove : roomBelow);
  const top = up ? Math.max(8, btnTop - 4 - Math.min(height, maxHeight)) : btnBottom + 4;
  return { top, maxHeight };
}
