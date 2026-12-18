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
 * Makes a site's structured content safe to translate: adds do-not-translate rules for every model
 * to the site's `.da/translate.json` (`custom-doc-rules` sheet), which Experience Workspace's
 * translation reads (core/model/translation-rules.js says what the rules leave out and why).
 *
 *   node tools/apps/sc-studio/scripts/translation-rules.mjs --site <org>/<site>            # dry run
 *   node tools/apps/sc-studio/scripts/translation-rules.mjs --site <org>/<site> --apply    # write them
 *
 * It only adds rows that aren't there. A site without `.da/translate.json` starts from
 * Experience Workspace's default (Google) config. The file is backed up to
 * ./translate-backup-<org>-<site>-<time>.json before a write.
 * The token is DA_TOKEN, or ~/.aem/da-token.json (npx github:adobe-rnd/da-auth-helper token).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asMultiSheet } from './setup-site.mjs';
import { translationRules } from '../core/model/translation-rules.js';
import { dataSchemaOf } from '../core/model/metadata-schema.js';
import { codeBlockText } from '../core/model/schema-html.js';

const DA_ADMIN = 'https://admin.da.live';
const DEFAULT_CONFIG = 'https://da.live/nx/blocks/loc/connectors/google/translate.json';
const RULES = 'custom-doc-rules';

const sheet = (rows) => ({
  total: rows.length, limit: rows.length, offset: 0, data: rows,
});

/** The config with every rule it lacks added to its `custom-doc-rules` sheet: `{ cfg, changes }`. */
export function addTranslationRules(cfg, rows) {
  const next = asMultiSheet(cfg);
  const have = next[RULES]?.data ?? [];
  const key = (r) => `${r.block}\n${r.rule}`;
  const known = new Set(have.map(key));
  const added = rows.filter((r) => !known.has(key(r)) && known.add(key(r)));
  if (!added.length) return { cfg: next, changes: [] };
  return {
    cfg: { ...next, [RULES]: sheet([...have, ...added]), ':names': [...new Set([...(next[':names'] ?? []), RULES])] },
    changes: added.map((r) => `${r.block} | ${r.rule}`),
  };
}

async function token() {
  if (process.env.DA_TOKEN) return process.env.DA_TOKEN;
  const cached = JSON.parse(await readFile(join(homedir(), '.aem/da-token.json'), 'utf8').catch(() => '{}'));
  const t = cached.access_token || cached.token;
  if (!t) throw new Error('No IMS token. Set DA_TOKEN or run: npx github:adobe-rnd/da-auth-helper token');
  return t;
}

/** Every model of the site: [{ name, schema }] (its data schema). */
async function readModels(org, site, headers) {
  const listing = await fetch(`${DA_ADMIN}/list/${org}/${site}/.da/forms/schemas`, { headers });
  if (!listing.ok) throw new Error(`list models: ${listing.status}`);
  const files = (await listing.json()).filter((f) => ['html', 'json'].includes(f.ext));
  return Promise.all(files.map(async ({ name, ext }) => {
    const r = await fetch(`${DA_ADMIN}/source/${org}/${site}/.da/forms/schemas/${name}.${ext}`, { headers });
    const text = await r.text();
    return { name, schema: dataSchemaOf(JSON.parse(ext === 'json' ? text : codeBlockText(text))) };
  }));
}

async function main() {
  const argv = process.argv.slice(2);
  const site = argv[argv.indexOf('--site') + 1] ?? '';
  if (!argv.includes('--site') || !/^[a-z0-9-]+\/[a-z0-9-]+$/i.test(site)) throw new Error('--site <org>/<site> is required');
  const [org, name] = site.split('/');
  const headers = { Authorization: `Bearer ${await token()}` };
  const models = await readModels(org, name, headers);
  const rows = models.flatMap((m) => translationRules(m.name, m.schema));
  const url = `${DA_ADMIN}/source/${org}/${name}/.da/translate.json`;
  const current = await fetch(url, { headers });
  if (!current.ok && current.status !== 404) throw new Error(`read .da/translate.json: ${current.status}`);
  const before = current.ok ? await current.json() : await (await fetch(DEFAULT_CONFIG)).json();
  const { cfg, changes } = addTranslationRules(before, rows);
  console.log(`${models.length} models. ${current.ok ? 'Existing' : 'New (default Google)'} .da/translate.json.`);
  console.log(changes.length ? changes.map((c) => `  add ${c}`).join('\n') : '  nothing to add');
  if (!changes.length || !argv.includes('--apply')) {
    if (changes.length) console.log('\nDry run. Add --apply to write.');
    return;
  }
  if (current.ok) {
    const backup = resolve(`translate-backup-${org}-${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await writeFile(backup, JSON.stringify(before, null, 2));
    console.log(`Backed up to ${backup}`);
  }
  const body = new FormData();
  body.append('data', new Blob([JSON.stringify(cfg)], { type: 'application/json' }));
  const saved = await fetch(url, { method: 'POST', headers, body });
  if (!saved.ok) throw new Error(`save .da/translate.json: ${saved.status}`);
  console.log(`Saved .da/translate.json (${saved.status}).`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
