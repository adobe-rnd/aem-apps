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
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import {
  toDaPath, toPagePath, createLink, linkStatus, acceptCurrent, setUnlinked, emptyStore,
  upsertLink, findLink, wordDiff, toSheet, readStore, needsAction, nextAction, readChannels,
  channelPrompt, allChannelsPrompt, resyncPrompt, mergePrompt, baselinePending,
  validateChannels, channelsSheet, channelFolders, addConfigEntries, configStatus, appHostFrom,
  missingEditorPaths, webPaths,
} from '../../../../tools/apps/omnichannel/model.js';
import { parsePage, parseChannelDoc, matchBlocks } from '../../../../tools/apps/omnichannel/parse.js';
import { pageHtml, emailHtml, appHtml } from '../../../../tools/apps/omnichannel/mock.js';

const page = () => ({
  heroTitle: 'The all-in-one platform',
  heroSubtitle: 'Resolve every issue',
  stats: [['20K+', 'Customers']],
  ctaHeading: 'Start your free trial',
  pricing: 'Plans start at $19',
});

const current = (pageState, docHtml, used, target = '/omnichannel/email/index.html') => ({
  sourceBlocks: matchBlocks(parsePage(pageHtml(pageState), DOMParser), used),
  targetHash: parseChannelDoc(docHtml, target, DOMParser).hash,
});

const linkFor = (pageState, docHtml, target = '/omnichannel/email/index.html') => {
  const doc = parseChannelDoc(docHtml, target, DOMParser);
  const now = current(pageState, docHtml, doc.used, target);
  return {
    doc,
    link: createLink({
      doc, sourceBlocks: now.sourceBlocks, targetHash: doc.hash, now: 't0',
    }),
  };
};

test('page paths', () => {
  assert.equal(toDaPath('/'), '/index.html');
  assert.equal(toDaPath('/sell'), '/sell.html');
  assert.equal(toDaPath('/docs/'), '/docs/index.html');
  assert.equal(toPagePath('/index.html'), '/');
  assert.equal(toPagePath('/sell.html'), '/sell');
});

test('reads the blocks a channel doc uses, with variants', () => {
  const doc = parseChannelDoc(emailHtml(page()), '/omnichannel/email/index.html', DOMParser);
  assert.equal(doc.isChannelDoc, true);
  assert.equal(doc.channel, 'email');
  assert.equal(doc.source, '/index.html');
  assert.deepEqual(doc.used, [
    { name: 'hp-hero', variant: null },
    { name: 'hp-stats', variant: null },
    { name: 'hp-cta', variant: 'banner' },
  ]);
  const app = parseChannelDoc(appHtml(page()), '/omnichannel/app/index.html', DOMParser);
  assert.deepEqual(app.used, [{ name: 'hp-hero', variant: null }]);
  const dotted = parseChannelDoc(`<body><main><div><div class="da-form">
    <div><div><h3>x-schema-name</h3></div><div><p>channel-sms</p></div></div>
    <div><div><h3>sourcePage</h3></div><div><p>/</p></div></div></div>
    <div class="channel-sms"><div><div><h3>order</h3></div><div><ul><li>hp-hero</li><li>hp-cta.banner</li></ul></div></div></div>
    </div></main></body>`, '/omnichannel/sms/index.html', DOMParser);
  assert.deepEqual(dotted.used, [{ name: 'hp-hero', variant: null }, { name: 'hp-cta', variant: 'banner' }]);
});

test('matches page blocks by name and variant', () => {
  const blocks = parsePage(pageHtml(page()), DOMParser);
  const [cta, quotes] = matchBlocks(blocks, [{ name: 'hp-cta', variant: 'banner' }, { name: 'hp-quotes' }]);
  assert.equal(cta.found, true);
  assert.equal(cta.key, 'hp-cta.banner');
  assert.equal(quotes.found, false);
});

test('in sync right after linking', () => {
  const html = emailHtml(page());
  const { doc, link } = linkFor(page(), html);
  assert.equal(link.blocks.length, 3);
  assert.equal(linkStatus(link, current(page(), html, doc.used)).state, 'in-sync');
});

test('an edit to a block the doc does not use keeps it in sync', () => {
  const html = emailHtml(page());
  const { doc, link } = linkFor(page(), html);
  const edited = { ...page(), pricing: 'Plans start at $29' };
  assert.equal(linkStatus(link, current(edited, html, doc.used)).state, 'in-sync');
});

test('source changed, with the changed block and its text', () => {
  const html = emailHtml(page());
  const { doc, link } = linkFor(page(), html);
  const edited = { ...page(), heroTitle: 'The all-in-one company' };
  const status = linkStatus(link, current(edited, html, doc.used));
  assert.equal(status.state, 'source-changed');
  assert.deepEqual(status.changed.map((c) => c.key), ['hp-hero']);
  assert.match(status.changed[0].after, /The all-in-one company/);
});

test('target edited, both changed, accept, missing, unlinked', () => {
  const html = emailHtml(page());
  const { doc, link } = linkFor(page(), html);
  const handEdited = emailHtml(page(), 'Mail: ');
  assert.equal(linkStatus(link, current(page(), handEdited, doc.used)).state, 'target-edited');

  const edited = { ...page(), heroTitle: 'New title' };
  const resynced = emailHtml(edited);
  const now = current(edited, resynced, doc.used);
  assert.equal(linkStatus(link, now).state, 'both-changed');
  assert.equal(linkStatus(acceptCurrent(link, now, 't1'), now).state, 'local-edits');

  const noStats = current({ ...page(), stats: [] }, html, doc.used);
  noStats.sourceBlocks = noStats.sourceBlocks.map((b) => (b.name === 'hp-stats' ? { ...b, found: false } : b));
  const missing = linkStatus(link, noStats);
  assert.equal(missing.state, 'source-missing');
  assert.deepEqual(missing.missing, ['hp-stats']);

  assert.equal(linkStatus(link, { sourceBlocks: null, targetHash: 'x' }).state, 'source-missing');
  assert.equal(linkStatus(link, { sourceBlocks: [], targetHash: null }).state, 'target-missing');
  assert.equal(linkStatus(setUnlinked(link, true), now).state, 'unlinked');
});

test('store upsert replaces by target', () => {
  const { link } = linkFor(page(), emailHtml(page()));
  let store = upsertLink(emptyStore(), link);
  store = upsertLink(store, { ...link, syncedAt: 't2' });
  assert.equal(store.links.length, 1);
  assert.equal(findLink(store, link.target).syncedAt, 't2');
});

test('store round-trips through DA sheet format and reads the old format', () => {
  const { link } = linkFor(page(), emailHtml(page()));
  const store = upsertLink(emptyStore(), setUnlinked(link, true));
  const sheet = JSON.parse(JSON.stringify(toSheet(store)));
  assert.equal(sheet[':type'], 'sheet');
  assert.ok(Object.values(sheet.data[0]).every((value) => typeof value === 'string'));
  assert.deepEqual(readStore(sheet), store);
  assert.deepEqual(readStore({ version: 1, links: [link] }).links, [link]);
});

test('word diff', () => {
  assert.deepEqual(wordDiff('a b c', 'a x c'), [
    { type: 'same', text: 'a ' }, { type: 'del', text: 'b' }, { type: 'add', text: 'x' }, { type: 'same', text: ' c' },
  ]);
});

test('channel config sheet: configured channels first, seen channels fall back to push-to-<name>', () => {
  const sheet = { ':type': 'sheet', data: [{ name: 'email', skill: 'push-to-email' }, { name: 'sms', skill: '' }, { name: '' }] };
  assert.deepEqual(readChannels(sheet, ['app', 'email', '?']).map((c) => `${c.name}:${c.skill}`), [
    'email:push-to-email', 'sms:push-to-sms', 'app:push-to-app',
  ]);
  assert.deepEqual(readChannels(null, ['app']).map((c) => c.skill), ['push-to-app']);
});

test('channel prompt: create vs update, and custom template', () => {
  const email = { name: 'email', skill: 'push-to-email', prompt: '' };
  assert.match(channelPrompt(email, { page: '/index.html' }), /push-to-email skill to create the email channel from page \/\./);
  assert.match(channelPrompt(email, { page: '/sell.html', target: '/omnichannel/email/sell.html' }), /update .* from page \/sell\. It overwrites \/omnichannel\/email\/sell\.html/);
  const custom = { ...email, prompt: 'Run {skill} for {page} into {target}' };
  assert.equal(channelPrompt(custom, { page: '/index.html' }), 'Run push-to-email for / into ');
  assert.match(resyncPrompt({ channel: 'app', source: '/index.html', target: '/omnichannel/app/index.html' }, [{ name: 'app', skill: 'my-app-skill', prompt: '' }]), /my-app-skill/);
});

test('channel folders: default /omnichannel/<name>, custom folders normalized and used in create prompts', () => {
  const channels = readChannels({ data: [{ name: 'sms', skill: '', path: 'channels/sms/' }, { name: 'app' }] });
  assert.deepEqual(channels.map((c) => c.path), ['/channels/sms', '/omnichannel/app']);
  assert.deepEqual(channelFolders(channels), ['/channels/sms', '/omnichannel']);
  assert.match(channelPrompt(channels[0], { page: '/index.html' }), /Save it in the folder \/channels\/sms\./);
  assert.doesNotMatch(channelPrompt(channels[0], { page: '/index.html', target: '/channels/sms/index.html' }), /folder/);
});

test('channel settings: validation and the saved sheet', () => {
  assert.deepEqual(validateChannels([{ name: 'sms', path: '/channels/sms' }]), []);
  const problems = validateChannels([{ name: '' }, { name: 'SMS' }, { name: 'app', path: '/.da/x' }, { name: 'app', path: '/x/a.html' }]);
  assert.equal(problems.length, 5);
  const sheet = channelsSheet([{
    name: 'sms', skill: ' ', path: '', prompt: '',
  }], { ':type': 'sheet', ':colWidths': [1], data: [] });
  assert.deepEqual(sheet.data, [{
    name: 'sms', skill: 'push-to-sms', path: '/omnichannel/sms', prompt: '',
  }]);
  assert.equal(sheet.total, 1);
  assert.deepEqual(sheet[':colWidths'], [1]);
  assert.equal(sheet[':type'], 'sheet');
});

test('readStore skips the empty row the DA sheet editor leaves behind', () => {
  const sheet = { ':type': 'sheet', ':sheetname': 'data', data: [{ target: '', channel: '', snapshot: '' }] };
  assert.equal(readStore(sheet).links.length, 0);
});

test('a link row written by a skill (no snapshot) is pending, survives a save, and baselines to in sync', () => {
  const row = {
    target: '/omnichannel/email/index.html',
    channel: 'email',
    source: '/index.html',
    sourceBlocks: 'hp-hero, hp-stats',
    unlinked: 'false',
    linkedAt: '2026-12-01T00:00:00Z',
    syncedAt: '2026-12-08T00:00:00Z',
    snapshot: '',
    targetHash: '',
  };
  const store = readStore({ ':type': 'sheet', data: [row] });
  const [link] = store.links;
  assert.equal(link.pending, true);
  const [saved] = toSheet(store).data;
  assert.equal(saved.snapshot, '');
  assert.equal(saved.sourceBlocks, 'hp-hero, hp-stats');

  const html = emailHtml(page());
  const doc = parseChannelDoc(html, link.target, DOMParser);
  const now = current(page(), html, doc.used);
  const full = baselinePending(link, { doc, sourceBlocks: now.sourceBlocks, targetHash: doc.hash });
  assert.equal(full.pending, undefined);
  assert.equal(full.linkedAt, '2026-12-01T00:00:00Z');
  assert.equal(linkStatus(full, now).state, 'in-sync');
  assert.notEqual(toSheet({ links: [full] }).data[0].snapshot, '');
});

test('create / update all: one numbered prompt, update for existing docs, create for new', () => {
  const channels = [{ name: 'app', skill: 'push-to-app' }, { name: 'email', skill: 'push-to-email' }];
  const text = allChannelsPrompt(channels, { page: '/index.html', targets: { email: '/omnichannel/email/index.html' } });
  assert.match(text, /every channel for page \//);
  assert.match(text, /1\. Use the push-to-app skill to create the app channel/);
  assert.match(text, /2\. Use the push-to-email skill to update the email channel .* overwrites \/omnichannel\/email\/index\.html/);
});

test('accept marks local edits; a skill re-run (pending row) clears them', () => {
  const html = emailHtml(page());
  const { doc, link } = linkFor(page(), html);
  const handEdited = emailHtml(page(), 'Mail: ');
  const now = current(page(), handEdited, doc.used);
  const accepted = acceptCurrent(link, now, 't1');
  assert.equal(linkStatus(accepted, now).state, 'local-edits');
  const [row] = toSheet({ links: [accepted] }).data;
  assert.equal(row.localEdits, 'true');
  const reread = readStore({ ':type': 'sheet', data: [row] }).links[0];
  assert.equal(linkStatus(reread, now).state, 'local-edits');
  const edited = { ...page(), heroTitle: 'Again new' };
  assert.equal(linkStatus(accepted, current(edited, handEdited, doc.used)).state, 'source-changed');

  const pending = readStore({ ':type': 'sheet', data: [{ ...row, snapshot: '', targetHash: '' }] }).links[0];
  const { sourceBlocks } = current(page(), html, doc.used);
  const regenerated = baselinePending(pending, { doc, sourceBlocks, targetHash: doc.hash });
  assert.equal(linkStatus(regenerated, current(page(), html, doc.used)).state, 'in-sync');
});

test('a snapshot that cannot be read is treated like a skill-registered link, not a crash', () => {
  const store = readStore({
    ':type': 'sheet',
    data: [{
      target: '/omnichannel/app/index.html', channel: 'app', source: '/index.html', snapshot: '{broken',
    }],
  });
  assert.equal(store.links[0].pending, true);
});

test('needs attention: open problems only; local edits and independent content are deliberate', () => {
  ['source-changed', 'both-changed', 'source-missing', 'target-missing', 'not-linked', 'error']
    .forEach((s) => assert.equal(needsAction(s), true, s));
  ['in-sync', 'local-edits', 'target-edited', 'unlinked', 'pending'].forEach((s) => assert.equal(needsAction(s), false, s));
  assert.equal(nextAction('both-changed'), 'merge');
  assert.equal(nextAction('target-edited'), null);
});

test('merge prompt keeps the channel edits; a custom prompt gets the same instruction appended', () => {
  const link = { channel: 'email', source: '/index.html', target: '/omnichannel/email/index.html' };
  const merge = mergePrompt(link, [{ name: 'email', skill: 'push-to-email', prompt: '' }]);
  assert.match(merge, /push-to-email/);
  assert.match(merge, /Keep the edits made in \/omnichannel\/email\/index.html/);
  assert.doesNotMatch(merge, /overwrites/);
  assert.match(mergePrompt(link, [{ name: 'email', skill: 's', prompt: 'Run {skill} on {page}.' }]), /^Run s on \/\. Keep the edits/);
});

test('addConfigEntries adds only missing Apps and library rows and keeps the rest', () => {
  const config = {
    ':names': ['data', 'library', 'skills'],
    data: {
      total: 0, limit: 0, offset: 0, data: [],
    },
    library: {
      total: 1, limit: 1, offset: 0, data: [{ title: 'Other', path: 'x' }],
    },
    skills: {
      total: 1, limit: 1, offset: 0, data: [{ key: 'a', content: 'b' }],
    },
  };
  const { config: out, added } = addConfigEntries(config, { org: 'acme', repo: 'web' });
  assert.deepEqual(added, ['editor', 'apps', 'library']);
  assert.deepEqual(out[':names'], ['data', 'library', 'skills', 'apps']);
  assert.deepEqual(out.skills, config.skills);
  assert.equal(out.library.data.length, 2);
  assert.equal(out.library.total, 2);
  assert.match(out.apps.data[0].path, /#\/acme\/web$/);
  assert.deepEqual(configStatus(out, { org: 'acme', repo: 'web' }), { apps: true, library: true, editor: true });
  assert.deepEqual(addConfigEntries(out, { org: 'acme', repo: 'web' }).added, []);
  assert.equal(config.library.data.length, 1);
});

test('appHostFrom finds a self-hosted copy and falls back to the default host', () => {
  assert.deepEqual(appHostFrom('main--omni--acme.aem.live'), { owner: 'acme', repo: 'omni' });
  assert.deepEqual(appHostFrom('main--omni-x--acme.preview.da.live'), { owner: 'acme', repo: 'omni-x' });
  assert.deepEqual(appHostFrom('main--aem-apps--adobe-rnd.aem.live'), { owner: 'adobe-rnd', repo: 'aem-apps' });
  assert.deepEqual(appHostFrom('localhost'), { owner: 'adobe-rnd', repo: 'aem-apps' });
  const { config } = addConfigEntries({}, { org: 'a', repo: 'b' }, appHostFrom('main--omni--acme.aem.live'));
  assert.equal(config.library.data[0].path, 'https://main--omni--acme.aem.live/tools/apps/omnichannel/omnichannel.html');
});

test('editor.path rules go into the first sheet, one per uncovered channel folder', () => {
  const site = { org: 'acme', repo: 'web' };
  const config = {
    ':names': ['flags', 'data'],
    flags: {
      total: 1, limit: 1, offset: 0, data: [{ key: 'editor.path', value: '/acme/web/omnichannel=https://da.live/form#' }],
    },
    data: {
      total: 0, limit: 0, offset: 0, data: [],
    },
  };
  assert.deepEqual(missingEditorPaths(config, site, ['/channels/sms', '/omnichannel']), ['/channels/sms']);
  const { config: out } = addConfigEntries(config, site, undefined, ['/channels/sms', '/omnichannel']);
  assert.equal(out.flags.data[1].value, '/acme/web/channels/sms=https://da.live/form#');
  assert.equal(out.data.data.length, 0);
  assert.equal(configStatus(out, site, ['/channels/sms', '/omnichannel']).editor, true);
  const fresh = addConfigEntries({}, site).config;
  assert.deepEqual(fresh[':names'], ['data', 'apps', 'library']);
  assert.equal(fresh.data.data[0].value, '/acme/web/omnichannel=https://da.live/form#');
});

test('webPaths picks the page and its existing channel docs', () => {
  const rows = [
    { source: '/index.html', target: '/omnichannel/email/index.html', doc: {} },
    { source: '/index.html', target: '/omnichannel/app/index.html', doc: {} },
    { source: '/index.html', target: '/omnichannel/sms/index.html', doc: null },
    { source: '/about.html', target: '/omnichannel/email/about.html', doc: {} },
  ];
  assert.deepEqual(webPaths(rows, '/index.html', 'all'), ['/index.html', '/omnichannel/email/index.html', '/omnichannel/app/index.html']);
  assert.deepEqual(webPaths(rows, '/index.html', 'docs'), ['/omnichannel/email/index.html', '/omnichannel/app/index.html']);
  assert.deepEqual(webPaths(rows, '/index.html', '/omnichannel/app/index.html'), ['/omnichannel/app/index.html']);
  assert.deepEqual(webPaths(rows, '/index.html', '/omnichannel/sms/index.html'), []);
});
