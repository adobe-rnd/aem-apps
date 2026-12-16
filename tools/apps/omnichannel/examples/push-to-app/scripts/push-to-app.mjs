#!/usr/bin/env node
/*
Copyright 2026 Adobe Systems Incorporated

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/
/* eslint-disable no-console, import/no-extraneous-dependencies */
// Hero app: extract only the hero banner block of a page into the DA `channel-app` schema.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromHtml } from 'hast-util-from-html';
import { select, selectAll } from 'hast-util-select';
import { toString } from 'hast-util-to-string';
import {
  createEngine, convertJsonToHtml, convertHtmlToJson, validateData, validateSchema,
} from '@adobe/da-sc-sdk';
// eslint-disable-next-line import/extensions
import { mapHero, HERO_CHECKS as CHECKS } from '../../../lib/blocks.mjs';
// eslint-disable-next-line import/extensions
import { applyGoverned } from '../../../lib/governance.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const recipe = JSON.parse(await readFile(join(ROOT, 'recipe.json'), 'utf8'));
const { org, repo, origin } = recipe.site;

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (n) => {
  const i = args.indexOf(`--${n}`);
  return i > -1 ? args[i + 1] : undefined;
};
const daUrl = (path) => `https://admin.da.live/source/${org}/${repo}${path}`;
const slugOf = (page) => (page.replace(/^\/|\.html$/g, '') || 'index').replace(/\//g, '-');

async function token() {
  const t = process.env.DA_TOKEN;
  if (!t) {
    console.error('DA_TOKEN is not set (IMS token from da.live).');
    process.exit(2);
  }
  return t;
}

async function loadSchema() {
  const { schema } = JSON.parse(await readFile(join(ROOT, recipe.schema.cache), 'utf8'));
  return schema;
}

async function cmdSchema() {
  const res = await fetch(daUrl(`/.da/forms/schemas/${recipe.schema.name}.html`), {
    headers: { Authorization: `Bearer ${await token()}` },
  });
  if (!res.ok) throw new Error(`schema fetch ${res.status}`);
  const html = await res.text();
  const code = select('pre code', fromHtml(html)) || select('pre', fromHtml(html));
  const schema = JSON.parse(toString(code));
  const { valid, schemaIssues } = validateSchema({ schema });
  if (!valid) console.warn('schema issues:', schemaIssues);
  await writeFile(join(ROOT, recipe.schema.cache), `${JSON.stringify({ name: recipe.schema.name, schema }, null, 2)}\n`);
  console.log(`cached ${recipe.schema.name}`);
}

const absolute = (src) => {
  if (!src) return src;
  const u = new URL(src, origin);
  if (u.origin === origin) u.search = '';
  return u.href;
};

async function extract(page) {
  const path = page.startsWith('/') ? page : `/${page}`;
  let html;
  if (flag('html')) html = await readFile(flag('html'), 'utf8');
  else {
    const res = await fetch(`${origin}${path.replace(/\/$/, '/index')}.plain.html`);
    if (!res.ok) throw new Error(`page fetch ${res.status}`);
    html = await res.text();
  }
  const tree = fromHtml(html, { fragment: true });
  const blocks = selectAll(`div.${recipe.block}`, tree);
  const schema = await loadSchema();
  const base = {
    page: path, block: recipe.block, found: blocks.length, ignored: 'all other blocks',
  };
  const idx = Number(flag('block')) || 1;
  if (blocks.length === 0 || (blocks.length > 1 && !flag('block')) || !blocks[idx - 1]) {
    const reason = blocks.length ? `${blocks.length} hero blocks, pass --block N` : 'no hero block on this page';
    return { ...base, decision: 'ask', reason };
  }
  const mapped = mapHero(blocks[idx - 1], absolute);
  const data = {};
  const failed = [];
  Object.keys(schema.properties).forEach((k) => {
    if (mapped[k] === undefined) return;
    if (CHECKS[k] && !CHECKS[k](mapped[k])) failed.push({ field: k, value: mapped[k] });
    else data[k] = mapped[k];
  });
  const missing = Object.keys(schema.properties).filter((k) => !(k in data));
  const reqMissing = (schema.required || []).filter((k) => missing.includes(k));
  const filled = Object.keys(data).length / Object.keys(schema.properties).length;
  return {
    ...base,
    decision: reqMissing.length || failed.length ? 'ask' : 'auto',
    confidence: Number(filled.toFixed(2)),
    missing,
    failedChecks: failed,
    data,
  };
}

async function build(page) {
  const r = await extract(page);
  if (r.decision !== 'auto') return { result: r };
  let governance = { applied: false };
  if (flag('governed')) {
    const g = await applyGoverned(flag('governed'), recipe.channel, r.data);
    if (!g.ok) {
      return {
        result: {
          ...r, decision: 'ask', reason: 'governed data rejected', problems: g.problems,
        },
      };
    }
    governance = {
      applied: true, rules: g.rules, changes: g.changes,
    };
    r.data = g.data;
  }
  const schema = await loadSchema();
  const v = validateData({ schema, data: r.data });
  const json = {
    metadata: {
      // DA's form editor needs a title to treat the document as Structured Content.
      title: r.data.title,
      schemaName: recipe.schema.name,
      sourcePage: r.page,
      sourceBlock: recipe.block,
      channel: recipe.channel,
      governanceRules: governance.rules?.join(', ') || 'none',
    },
    data: r.data,
  };
  const { document, model } = createEngine({ schema, document: json }).getState();
  const { html, error } = convertJsonToHtml({ json: document, model });
  if (error) throw new Error(error);
  const back = convertHtmlToJson({ html }).json;
  return {
    result: r,
    governance,
    valid: v.valid,
    errors: v.errors,
    html,
    roundTrip: JSON.stringify(back.data) === JSON.stringify(document.data),
  };
}

async function main() {
  const page = flag('page') || '/';
  if (cmd === 'schema') return cmdSchema();
  if (cmd === 'extract') return console.log(JSON.stringify(await extract(page), null, 2));
  if (cmd === 'build' || cmd === 'push') {
    const b = await build(page);
    if (b.result.decision !== 'auto' || !b.valid) {
      console.log(JSON.stringify({ ...b, html: undefined }, null, 2));
      process.exit(1);
    }
    const out = `${recipe.output.daFolder}/${slugOf(page)}.html`;
    if (cmd === 'build') {
      if (flag('out')) await writeFile(flag('out'), b.html);
      const summary = {
        target: out, roundTrip: b.roundTrip, governance: b.governance, data: b.result.data,
      };
      return console.log(JSON.stringify(summary, null, 2));
    }
    if (!b.governance.applied) {
      console.error('push needs --governed <file>: apply the Governance Agent rules first (see SKILL.md).');
      process.exit(1);
    }
    const form = new FormData();
    form.append('data', new Blob([b.html], { type: 'text/html' }));
    const headers = { Authorization: `Bearer ${await token()}` };
    const res = await fetch(daUrl(out), { method: 'POST', headers, body: form });
    if (!res.ok) throw new Error(`push ${res.status}`);
    return console.log(`pushed ${out}`);
  }
  console.log('usage: push-to-app.mjs <schema|extract|build|push> [--page /] [--html file] [--block N] [--governed file] [--out file]');
  return process.exit(cmd ? 1 : 0);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
