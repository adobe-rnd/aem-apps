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
// Email: pick the email-worthy blocks of a page and map them into the DA `channel-email` schema.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromHtml } from 'hast-util-from-html';
import { select, selectAll } from 'hast-util-select';
import { toString } from 'hast-util-to-string';
import {
  createEngine, convertJsonToHtml, convertHtmlToJson, validateData, validateSchema,
} from '@adobe/da-sc-sdk';
import {
  mapHero, mapStats, mapTeaser, mapQuotes, mapCta, HERO_CHECKS,
// eslint-disable-next-line import/extensions
} from '../../../lib/blocks.mjs';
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
// --flag a:1,b:2 -> { a: 1, b: 2 }; --skip a,b -> Set
const pairs = (n) => Object.fromEntries((flag(n) || '').split(',').filter(Boolean)
  .map((p) => p.split(':')).map(([k, v]) => [k, Number(v)]));
const skip = new Set((flag('skip') || '').split(',').filter(Boolean));
const daUrl = (path) => `https://admin.da.live/source/${org}/${repo}${path}`;
const slugOf = (page) => (page.replace(/^\/|\.html$/g, '') || 'index').replace(/\//g, '-');

function token() {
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
    headers: { Authorization: `Bearer ${token()}` },
  });
  if (!res.ok) throw new Error(`schema fetch ${res.status}`);
  const tree = fromHtml(await res.text());
  const schema = JSON.parse(toString(select('pre code', tree) || select('pre', tree)));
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

const MAPPERS = {
  'hp-hero': (b, entry) => {
    const all = mapHero(b, absolute);
    const d = {};
    (entry.fields || Object.keys(all)).forEach((k) => {
      if (all[k] !== undefined) d[k] = all[k];
    });
    return [d];
  },
  'hp-stats': (b) => mapStats(b),
  'hp-teaser': (b) => [mapTeaser(b, absolute)],
  'hp-quotes': (b) => mapQuotes(b, absolute),
  'hp-cta': (b, entry) => [mapCta(b, absolute, entry.variant)],
};

const isUrl = (v) => /^https?:\/\//.test(v);
const isImg = (v) => isUrl(v) && /\.(jpe?g|png|webp|avif|gif|svg)$/i.test(new URL(v).pathname);
const isLink = (v) => isUrl(v.url) && v.label && v.label.length <= 40;
// Sanity checks per field; a failure means "ask the user", never silently fill.
const CHECKS = {
  'hp-hero': HERO_CHECKS,
  'hp-stats': { value: (v) => v.length <= 12 },
  'hp-teaser': { image: isImg, cta: isLink },
  'hp-quotes': {
    logo: isImg, portrait: isImg, link: isLink, quote: (v) => v.length <= 400,
  },
  'hp-cta': { 'primary-cta': isLink, 'secondary-cta': isLink },
};

const classes = (el) => [].concat(el.properties.className || []);

async function loadPage(path) {
  if (flag('html')) return readFile(flag('html'), 'utf8');
  const res = await fetch(`${origin}${path.replace(/\/$/, '/index')}.plain.html`);
  if (!res.ok) throw new Error(`page fetch ${res.status}`);
  return res.text();
}

async function extract(page) {
  const path = page.startsWith('/') ? page : `/${page}`;
  const tree = fromHtml(await loadPage(path), { fragment: true });
  const all = selectAll('div[class]', tree).filter((d) => recipe.blocks
    .some((e) => classes(d)[0] === e.block));
  const schema = await loadSchema();
  const instancePick = pairs('instance');
  const itemPick = pairs('item');
  const data = {};
  const order = [];
  const questions = [];
  const report = [];

  recipe.blocks.forEach((entry) => {
    const { block } = entry;
    if (skip.has(block)) {
      report.push({ block, status: 'skipped by user' });
      return;
    }
    // Variant blocks must carry the variant class; plain entries must not carry any variant.
    const found = all.filter((d) => classes(d)[0] === block
      && (entry.variant ? classes(d).includes(entry.variant) : classes(d).length === 1));
    if (!found.length) {
      const name = entry.variant ? `${block} ${entry.variant}` : block;
      if (entry.required) questions.push({ block, reason: `no ${name} block on this page` });
      report.push({ block, status: entry.required ? 'missing' : 'not on page' });
      return;
    }
    if (found.length > 1 && !instancePick[block]) {
      questions.push({ block, reason: `${found.length} ${block} blocks, pass --instance ${block}:N` });
      report.push({ block, status: 'ambiguous', found: found.length });
      return;
    }
    const el = found[(instancePick[block] || 1) - 1];
    if (!el) {
      questions.push({ block, reason: `--instance ${block}:${instancePick[block]} does not exist` });
      return;
    }
    let items = MAPPERS[block](el, entry);
    const available = items.length;
    if (itemPick[block]) items = items.slice(itemPick[block] - 1, itemPick[block]);
    else if (entry.max) items = items.slice(0, entry.max);

    const def = schema.$defs[block];
    const failed = [];
    items = items.map((item) => {
      const kept = {};
      Object.entries(item).forEach(([k, v]) => {
        if (!def.properties[k]) return;
        const check = CHECKS[block]?.[k];
        if (check && !check(v)) failed.push({ field: k, value: v });
        else kept[k] = v;
      });
      const reqMissing = (def.required || []).filter((k) => !(k in kept));
      if (reqMissing.length) failed.push({ field: reqMissing.join(','), value: 'missing' });
      return kept;
    });
    if (!items.length) failed.push({ field: '*', value: 'no content recognised' });
    if (failed.length) questions.push({ block, reason: 'content did not pass checks', failed });
    else {
      data[block] = items;
      order.push(block);
    }
    report.push({
      block, status: failed.length ? 'ask' : 'mapped', items: items.length, available,
    });
  });

  // Keep the page's reading order in the email.
  order.sort((a, b) => all.findIndex((d) => classes(d)[0] === a)
    - all.findIndex((d) => classes(d)[0] === b));
  const hero = data['hp-hero']?.[0] || {};
  const out = {
    subject: hero[recipe.subject.field],
    preheader: hero[recipe.preheader.field],
    order,
    ...data,
  };
  ['subject', 'preheader'].forEach((k) => {
    if (!out[k]) {
      delete out[k];
      questions.push({ field: k, reason: `no ${recipe[k].from} ${recipe[k].field} to use` });
    }
  });
  return {
    page: path,
    decision: questions.length ? 'ask' : 'auto',
    blocks: report,
    questions,
    data: out,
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
      title: r.data.subject,
      schemaName: recipe.schema.name,
      sourcePage: r.page,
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
        target: out,
        roundTrip: b.roundTrip,
        governance: b.governance,
        blocks: b.result.blocks,
        data: b.result.data,
      };
      return console.log(JSON.stringify(summary, null, 2));
    }
    if (!b.governance.applied) {
      console.error('push needs --governed <file>: apply the Governance Agent rules first (see SKILL.md).');
      process.exit(1);
    }
    const form = new FormData();
    form.append('data', new Blob([b.html], { type: 'text/html' }));
    const headers = { Authorization: `Bearer ${token()}` };
    const res = await fetch(daUrl(out), { method: 'POST', headers, body: form });
    if (!res.ok) throw new Error(`push ${res.status}`);
    return console.log(`pushed ${out}`);
  }
  console.log('usage: push-to-email.mjs <schema|extract|build|push> [--page /] [--html file] '
    + '[--instance block:N] [--item block:N] [--skip block,block] [--governed file] [--out file]');
  return process.exit(cmd ? 1 : 0);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
