#!/usr/bin/env node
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
 * Sets up an Experience Workspace site for SC Studio, the config half of AGENTS.md:
 *   - org config, data sheet: an editor.path row per records folder, so records open in SC Studio
 *   - site config, channels sheet: the apps and pages that show the records (preview + visual editor)
 *
 * A Helix 6 (Source Bus) site keeps its config on api.aem.live (config/editor/da.json), where
 * Experience Workspace also reads its editor.path rows (da-nx nx2/utils/editor-path.js), so both
 * go in the site config there. Its folders go to Experience Workspace's form: EW opens a .json
 * only in an editor.path editor named "form" (da-live edit-path.js), and offers New ›
 * Structured content only there; records then open in SC Studio by its own links.
 *
 *   node tools/apps/sc-studio/scripts/setup-site.mjs --site <org>/<site> --folders offers,heroes \
 *     --channel "offer|App · offers|https://my-app.example/?tier={tier}|desktop"     # dry run
 *   … --apply                                                                         # do it
 *
 * Options:
 *   --site <org>/<site>   required
 *   --folders a,b         records folders, from the site root (offers, or /offers outside Git Bash)
 *   --channel "schema|label|url|device"   repeatable; an empty schema shows for every record
 *   --apply               write; without it, only prints what it would change
 *
 * It only adds: rows already there are kept, and a folder already routed elsewhere is re-pointed
 * (shown first). Both configs are backed up to ./config-backup-<org>-<site>-<time>/ before a write,
 * and every other sheet is checked to be unchanged after it. Writing the org config needs an
 * org admin. The token is DA_TOKEN, or ~/.aem/da-token.json (npx github:adobe-rnd/da-auth-helper token).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG = 'https://admin.da.live/config';
const AEM_API = 'https://api.aem.live';
// Relative, so Experience Workspace opens Studio on the host it runs on (da.live or author.aem.live)
export const STUDIO = '/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio#';
// Experience Workspace's form, the editor a Helix 6 site's .json records can open in
export const FORM = '/form#';
const DEVICES = ['phone', 'tablet', 'desktop', 'kiosk', 'car'];

const sheet = (rows) => ({ total: rows.length, limit: rows.length, offset: 0, data: rows });

/** A config as a multi-sheet object, whatever shape it came in (none, one sheet, several). */
export function asMultiSheet(cfg) {
  if (!cfg || !Object.keys(cfg).length) return { ':names': [], ':version': 3, ':type': 'multi-sheet' };
  if (cfg[':type'] === 'sheet') return { data: sheet(cfg.data ?? []), ':names': ['data'], ':version': 3, ':type': 'multi-sheet' };
  return structuredClone(cfg);
}

// Experience Workspace reads editor.path (and other key/value settings) only from a config's first
// sheet, so a config that would start with a named sheet (channels, previews) keeps data first.
const dataFirst = (cfg) => {
  const names = cfg[':names'] ?? [];
  if (!cfg.data || !['channels', 'previews'].includes(names[0])) return cfg;
  return { ...cfg, ':names': ['data', ...names.filter((n) => n !== 'data')] };
};

const withSheet = (cfg, name, rows) => ({ ...cfg, [name]: sheet(rows), ':names': [...new Set([...(cfg[':names'] ?? []), name])] });

/** "/offers" → "/offers"; "offers/" → "/offers". */
export const folderPath = (f) => `/${f.trim().replace(/^\/+|\/+$/g, '')}`;

/** "schema|label|url|device" → a channels row, or an Error naming what's wrong. */
export function parseChannel(text) {
  const [schema = '', label = '', url = '', device = 'desktop'] = text.split('|').map((s) => s.trim());
  if (!label) return new Error(`channel "${text}": no label`);
  if (!/^https:\/\//.test(url) && !/^http:\/\/localhost[:/]/.test(url)) return new Error(`channel "${text}": url must be https:// (or http://localhost)`);
  if (!DEVICES.includes(device)) return new Error(`channel "${text}": device must be one of ${DEVICES.join(', ')}`);
  return { schema, label, url, device };
}

/** Each sheet's rows, as a Helix 6 config keeps them (da-nx `sheet2object`), in sheet order. */
export const sheetRows = (cfg) => Object.fromEntries((cfg[':names'] ?? []).map((n) => [n, cfg[n]?.data ?? []]));

/** A Helix 6 config (`{ <sheet>: rows }`) as a multi-sheet object. */
export const fromRows = (rows) => (rows ? Object.entries(rows)
  .reduce((cfg, [name, data]) => withSheet(cfg, name, data), asMultiSheet(null)) : null);

/**
 * The config with an editor.path row per folder, and what changed: the org's, opening the
 * folders in SC Studio, or (Helix 6) the site's, opening them in `editor`.
 */
export function addEditorPaths(cfg, org, site, folders, { editor = STUDIO, where = 'org' } = {}) {
  const next = asMultiSheet(cfg);
  const rows = [...(next.data?.data ?? [])].map((r) => ({ ...r }));
  const changes = [];
  for (const f of folders.map(folderPath)) {
    const prefix = `/${org}/${site}${f}=`;
    const value = `${prefix}${editor}`;
    const row = rows.find((r) => r.key === 'editor.path' && r.value.startsWith(prefix));
    if (!row) {
      rows.push({ key: 'editor.path', value });
      changes.push(`${where} data: add editor.path ${value}`);
    } else if (row.value !== value) {
      changes.push(`${where} data: re-point editor.path ${row.value}  →  ${value}`);
      row.value = value;
    }
  }
  return { cfg: changes.length ? withSheet(next, 'data', rows) : next, changes };
}

/** The site config with the channels added, and what changed. */
export function addSiteSettings(cfg, channels) {
  let next = asMultiSheet(cfg);
  const changes = [];
  const name = next.channels ? 'channels' : next.previews ? 'previews' : 'channels';
  const rows = [...(next[name]?.data ?? [])];
  for (const c of channels) {
    if (rows.some((r) => (r.schema ?? '') === c.schema && r.url === c.url && r.device === c.device)) continue;
    rows.push(c);
    changes.push(`site ${name}: add ${c.schema || '(every schema)'} | ${c.label} | ${c.url} | ${c.device}`);
  }
  if (changes.length) next = withSheet(next, name, rows);
  const ordered = dataFirst(next);
  if (ordered !== next) changes.push('site config: put the data sheet first (Experience Workspace reads editor.path from the first sheet)');
  return { cfg: ordered, changes };
}

/** Everything in a config except the named sheets, to check a write touched nothing else. */
export const except = (cfg, sheets) => JSON.stringify(Object.fromEntries(Object.entries(cfg ?? {})
  .filter(([k]) => !sheets.includes(k) && !k.startsWith(':')).sort(([a], [b]) => a.localeCompare(b))));

async function token() {
  if (process.env.DA_TOKEN) return process.env.DA_TOKEN;
  const cached = JSON.parse(await readFile(join(homedir(), '.aem/da-token.json'), 'utf8').catch(() => '{}'));
  const t = cached.access_token || cached.token;
  if (!t) throw new Error('No IMS token. Set DA_TOKEN or run: npx github:adobe-rnd/da-auth-helper token');
  return t;
}

function args(argv) {
  const out = { channels: [], folders: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--site') out.site = argv[++i];
    else if (a === '--folders') out.folders = argv[++i].split(',').filter(Boolean);
    else if (a === '--channel') out.channels.push(argv[++i]);
    else throw new Error(`Unknown option ${a}. See the comment at the top of scripts/setup-site.mjs.`);
  }
  if (!/^[a-z0-9-]+\/[a-z0-9-]+$/i.test(out.site ?? '')) throw new Error('--site <org>/<site> is required');
  return out;
}

async function main() {
  const opts = args(process.argv.slice(2));
  const [org, site] = opts.site.split('/');
  const channels = opts.channels.map(parseChannel);
  const bad = channels.filter((c) => c instanceof Error);
  opts.folders.filter((f) => /[:\\]/.test(f)).forEach((f) => bad.push(new Error(`folder "${f}" looks like a Windows path (Git Bash rewrites /folder). Write it without the leading slash: --folders offers,heroes`)));
  if (bad.length) throw new Error(bad.map((e) => e.message).join('\n'));

  const headers = { Authorization: `Bearer ${await token()}` };
  // Helix 6: the AEM admin ping says so (x-api-upgrade-available), as Experience Workspace asks it
  const ping = await fetch(`https://admin.hlx.page/ping/${org}/${site}`, { headers }).catch(() => null);
  const bus = ping?.headers.has('x-api-upgrade-available') ?? false;
  const busConfig = `${AEM_API}/${org}/sites/${site}/config/editor/da.json`;
  const get = async (path) => {
    const url = bus && path !== `${org}/` ? busConfig : `${CONFIG}/${path}`;
    const r = await fetch(url, { headers });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`read ${path}: ${r.status}${r.status === 401 || r.status === 403 ? ' (token expired, or no access)' : ''}`);
    return bus && url === busConfig ? fromRows(await r.json()) : r.json();
  };
  const orgCfg = bus ? null : await get(`${org}/`);
  const siteCfg = await get(`${org}/${site}/`);
  if (!bus && !orgCfg) throw new Error(`No org config at ${org}. Is the org name right?`);
  if (bus) console.log(`${org}/${site} is on Helix 6: its config is ${busConfig}; folders open in EW's form`);
  const orgPlan = bus ? { changes: [] } : addEditorPaths(orgCfg, org, site, opts.folders);
  const routed = bus
    ? addEditorPaths(siteCfg, org, site, opts.folders, { editor: FORM, where: 'site' })
    : { cfg: siteCfg, changes: [] };
  const settings = addSiteSettings(routed.cfg, channels);
  const sitePlan = { cfg: settings.cfg, changes: [...routed.changes, ...settings.changes] };
  const changes = [...orgPlan.changes, ...sitePlan.changes];
  console.log(changes.length ? changes.map((c) => `  ${c}`).join('\n') : '  nothing to change');
  if (!opts.apply || !changes.length) {
    if (changes.length) console.log('\nDry run. Add --apply to write.');
    return;
  }

  const dir = resolve(`config-backup-${org}-${site}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await mkdir(dir, { recursive: true });
  if (orgCfg) await writeFile(join(dir, 'org.json'), JSON.stringify(orgCfg, null, 2));
  await writeFile(join(dir, 'site.json'), JSON.stringify(siteCfg ?? {}, null, 2));
  console.log(`\nBacked up the config${orgCfg ? 's' : ''} to ${dir}`);

  const save = async (path, cfg, before, touched) => {
    const body = new FormData();
    body.append('config', JSON.stringify(cfg));
    // Helix 6 takes the rows of each sheet as JSON (Experience Workspace's config.save)
    const r = bus && path !== `${org}/`
      ? await fetch(busConfig, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(sheetRows(cfg)) })
      : await fetch(`${CONFIG}/${path}`, { method: 'POST', headers, body });
    if (!r.ok) throw new Error(`save ${path}: ${r.status}${r.status === 403 ? ' (needs an org admin)' : ''}`);
    const same = except(await get(path), touched) === except(before, touched);
    console.log(`saved ${path} (${r.status}); other sheets unchanged: ${same}`);
    if (!same) throw new Error(`Other sheets in ${path} changed. Restore from ${dir}.`);
  };
  if (orgPlan.changes.length) await save(`${org}/`, orgPlan.cfg, orgCfg, ['data']);
  if (sitePlan.changes.length) await save(`${org}/${site}/`, sitePlan.cfg, siteCfg, bus ? ['data', 'channels', 'previews'] : ['channels', 'previews']);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
