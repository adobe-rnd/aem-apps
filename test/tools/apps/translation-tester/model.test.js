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
import {
  hintFor, describeError, HINTS, DA_ACCESS_HINT,
} from '../../../../tools/apps/translation-tester/hints.js';
import {
  buildEntry, filterEntries, truncateText, truncateBodies, hasLongBody, scrubSecrets,
  formatLogText, formatDetail, BODY_LIMIT,
} from '../../../../tools/apps/translation-tester/log-model.js';
import {
  enablement, siteStatusModel, connectorSummaryLine, STEPS, authHelp, requiredOptions,
  manifestWarnings, buildJobTable,
  collectWarnings, summarizeManifest, isPlaceholder, stubSuppresses, stubDefault, headersPrefill,
  optionsPrefill, optionDescriptions, prefillText, nextPrefill, placeholderWarnings, headerHelpText,
} from '../../../../tools/apps/translation-tester/flow.js';

const CODES = [
  'invalid-connector', 'missing-files', 'not-found', 'egress-denied', 'vendor-error',
  'payload-too-large', 'timeout', 'unsupported-message', 'da-error', 'auth-failed', 'rate-limited', 'setup-required',
  'no-folder', 'backend-unknown', 'unsupported-language', 'connector-mismatch', 'item-failed', 'stub-job-lost',
];

test('hintFor has a hint for every known code and none for unknown codes', () => {
  CODES.forEach((c) => assert.ok(hintFor(c).length > 0, c));
  assert.equal(Object.keys(HINTS).length, CODES.length);
  assert.equal(hintFor('my-own-code'), '');
  assert.match(hintFor('invalid-connector'), /dist, not src/);
  assert.match(hintFor('vendor-error'), /connectorError/);
});

test('describeError combines code, message and hint', () => {
  assert.deepEqual(describeError({ code: 'timeout', message: 'slow' }), {
    code: 'timeout', message: 'slow', hint: HINTS.timeout,
  });
  assert.deepEqual(describeError({ code: 'x', message: 'm' }), { code: 'x', message: 'm', hint: '' });
  assert.equal(describeError().code, 'unknown');
});

test('buildEntry classifies core calls and results', () => {
  const call = buildEntry({ kind: 'call:status', data: { a: 1 }, id: 1 });
  assert.equal(call.type, 'core-call');
  assert.deepEqual(call.detail, { input: { a: 1 } });
  const ok = buildEntry({
    kind: 'result:status', data: { items: [] }, id: 2, durationMs: 12,
  });
  assert.equal(ok.severity, 'info');
  assert.equal(ok.detail.durationMs, 12);
  const bad = buildEntry({ kind: 'result:submit', data: { error: { code: 'timeout', message: 'slow' } } });
  assert.equal(bad.severity, 'error');
  assert.match(bad.summary, /timeout: slow/);
});

test('buildEntry summarises page content in core results', () => {
  const e = buildEntry({ kind: 'result:fetch', data: { items: [{ content: 'abcdef' }] } });
  assert.equal(e.detail.result.items[0].content, '[6 chars]');
});

test('buildEntry redacts egress headers, keeps bodies and marks failures', () => {
  const req = buildEntry({
    kind: 'egress',
    data: {
      method: 'POST', url: 'https://v.test/x', headers: { 'x-api-key': 'secret' }, body: '{"a":1}',
    },
  });
  assert.equal(req.type, 'egress-request');
  assert.deepEqual(req.detail.headers, { 'x-api-key': '[redacted]' });
  assert.equal(req.detail.body, '{"a":1}');
  assert.equal(JSON.stringify(req).includes('secret'), false);
  const res = buildEntry({
    kind: 'egress-response', data: { method: 'GET', url: 'https://v.test/x', status: 500 },
  });
  assert.equal(res.severity, 'warn');
  const failed = buildEntry({
    kind: 'egress-failed', data: { method: 'GET', url: 'https://v.test/x', message: 'cors' },
  });
  assert.equal(failed.severity, 'error');
  assert.equal(failed.type, 'egress-response');
});

test('buildEntry maps connector, DA and app logs', () => {
  assert.equal(buildEntry({ kind: 'core-warn', data: { message: 'm' } }).severity, 'warn');
  assert.equal(buildEntry({ kind: 'core-info', data: { message: 'm' } }).type, 'connector-log');
  assert.equal(buildEntry({ kind: 'copy', data: { to: '/a', status: 201 } }).type, 'da');
  assert.equal(buildEntry({ kind: 'app-error', data: { message: 'boom' } }).severity, 'error');
  assert.equal(buildEntry({ kind: 'stale-response', data: { call: 'status' } }).severity, 'warn');
});

test('filterEntries applies the log filters', () => {
  const entries = [
    buildEntry({ kind: 'call:x', data: {} }),
    buildEntry({ kind: 'result:x', data: { error: { code: 'c', message: 'm' } } }),
    buildEntry({ kind: 'egress', data: { method: 'GET', url: 'u' } }),
    buildEntry({ kind: 'egress-response', data: { method: 'GET', url: 'u', status: 404 } }),
    buildEntry({ kind: 'core-info', data: { message: 'hi' } }),
    buildEntry({ kind: 'copy', data: {} }),
  ];
  assert.equal(filterEntries(entries, 'all').length, 6);
  assert.deepEqual(filterEntries(entries, 'errors').map((e) => e.kind), ['result:x', 'egress-response']);
  assert.deepEqual(filterEntries(entries, 'egress').map((e) => e.kind), ['egress', 'egress-response']);
  assert.deepEqual(filterEntries(entries, 'connector').map((e) => e.kind), ['core-info']);
  assert.deepEqual(filterEntries(entries, 'core').map((e) => e.kind), ['call:x', 'result:x']);
});

test('truncation applies to body fields only', () => {
  const long = 'x'.repeat(BODY_LIMIT + 50);
  assert.equal(truncateText('short'), 'short');
  assert.match(truncateText(long), /\[50 more chars\]$/);
  const detail = { body: long, other: long, nested: { body: long } };
  const cut = truncateBodies(detail);
  assert.equal(cut.other, long);
  assert.match(cut.body, /more chars/);
  assert.match(cut.nested.body, /more chars/);
  assert.equal(hasLongBody(detail), true);
  assert.equal(hasLongBody({ body: 'a' }), false);
  assert.equal(formatDetail(detail, { full: true }).includes(long), true);
  assert.equal(formatDetail(detail).includes(`${long}"`), true);
  assert.equal(formatDetail({ body: long }).includes(long), false);
});

test('scrubSecrets removes secret values and ignores short ones', () => {
  assert.equal(scrubSecrets('a Bearer abc123 b', ['Bearer abc123', '', 'ab']), 'a [redacted] b');
});

test('formatLogText includes version info and scrubs secrets', () => {
  const entries = [buildEntry({ kind: 'core-info', data: { message: 'token tok-12345' }, id: 1 })];
  const text = formatLogText(entries, {
    connectorId: 'sample', connectorVersion: '1.0.0', org: 'o', site: 's', userAgent: 'UA', time: 'T',
  }, ['tok-12345']);
  assert.match(text, /connector: sample 1\.0\.0/);
  assert.match(text, /org\/site: o\/s/);
  assert.match(text, /user agent: UA/);
  assert.equal(text.includes('tok-12345'), false);
});

test('enablement follows prerequisites with reasons', () => {
  const none = enablement();
  assert.equal(none.languages.enabled, false);
  assert.equal(none.status.reason, 'Choose a connector folder first.');
  assert.equal(none.write.enabled, false);
  const loaded = enablement({ connector: {}, setupStatus: 'warning' });
  assert.equal(loaded.submit.enabled, true);
  const unset = enablement({ connector: {} });
  assert.equal(unset.submit.enabled, false);
  assert.match(unset.submit.reason, /site check/);
  assert.equal(enablement({ connector: {}, setupStatus: 'error' }).submit.enabled, false);
  assert.equal(enablement({ setupStatus: 'ok' }).submit.reason, 'Choose a connector folder first.');
  assert.equal(loaded.status.enabled, false);
  assert.equal(loaded.status.reason, 'Submit a job first.');
  const job = enablement({ connector: {}, job: {}, fetchedCount: 2 });
  assert.equal(job.status.enabled && job.fetch.enabled && job.write.enabled, true);
  assert.equal('setup' in none || 'load' in none, false);
});

test('submit is blocked while sample pages are missing', () => {
  const blocked = enablement({ connector: {}, setupStatus: 'warning', setupMissingSources: 1 });
  assert.equal(blocked.submit.enabled, false);
  assert.match(blocked.submit.reason, /press Run/);
  assert.equal(enablement({ connector: {}, setupStatus: 'warning', setupMissingSources: 0 }).submit.enabled, true);
});

test('authHelp describes each auth profile', () => {
  const header = authHelp({ auth: { profile: 'api-key-header', header: 'X-Key' } });
  assert.equal(header.needsHeaders, true);
  assert.match(header.text, /\{"X-Key": "<your key>"\}/);
  assert.match(authHelp({ auth: { profile: 'bearer-static' } }).text, /Bearer <token>/);
  assert.match(authHelp({ auth: { profile: 'basic' } }).text, /Basic <base64 user:password>/);
  ['token-exchange', 'oauth-client', 'oauth-code'].forEach((profile) => {
    const h = authHelp({ auth: { profile } });
    assert.equal(h.supported, false);
    assert.match(h.text, /bearer-static/);
  });
  ['platform-credential', 'user-session'].forEach((profile) => {
    const h = authHelp({ auth: { profile } });
    assert.equal(h.needsHeaders, false);
    assert.match(h.text, /No egress headers needed/);
  });
});

test('requiredOptions reads flat and JSON schema shapes', () => {
  assert.deepEqual(requiredOptions({}), []);
  assert.deepEqual(requiredOptions({ options: { project: { required: true }, x: {} } }), ['project']);
  assert.deepEqual(requiredOptions({ options: { type: 'object', required: ['a'], properties: {} } }), ['a']);
  assert.deepEqual(requiredOptions({ options: { properties: { b: { required: true } } } }), ['b']);
});

test('manifestWarnings flags missing options, missing headers and unsupported auth', () => {
  const manifest = { auth: { profile: 'bearer-static' }, options: { project: { required: true } } };
  const warnings = manifestWarnings({ manifest, options: {}, headers: {} });
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /project/);
  assert.match(warnings[1], /needs egress headers/);
  assert.deepEqual(manifestWarnings({
    manifest, options: { project: 'p' }, headers: { Authorization: 'Bearer x' },
  }), []);
  const oauth = manifestWarnings({ manifest: { auth: { profile: 'oauth-client' } }, options: {} });
  assert.match(oauth[0], /not supported in direct mode/);
  assert.deepEqual(manifestWarnings({ manifest: { auth: { profile: 'user-session' } }, options: {} }), []);
});

test('summarizeManifest lists the key fields', () => {
  const s = summarizeManifest({
    id: 'v', version: '1', sdkContractVersion: 1, egressHosts: ['a'], auth: { profile: 'basic' }, capabilities: { cancel: true },
  });
  assert.deepEqual(s, {
    id: 'v',
    version: '1',
    sdkContractVersion: 1,
    egressHosts: ['a'],
    authProfile: 'basic',
    capabilities: { cancel: true },
    requiredOptions: [],
  });
});

test('buildJobTable crosses items with targets using status, fetch and write state', () => {
  const job = {
    org: 'o', site: 's', targets: ['de', 'fr'], items: [{ id: '/drafts/translation-tester/v/en/page.html', path: '/drafts/translation-tester/v/en/page.html', fileType: 'html' }],
  };
  const { id } = job.items[0];
  const rows = buildJobTable({
    job,
    statusItems: [{ id, lang: 'de', status: 'ready' }, { id, lang: 'fr', status: 'in-progress' }],
    fetched: { de: [{ id, content: '<p>x</p>' }], fr: [{ id, error: { code: 'unsupported-message', message: 'm' } }] },
    written: { [`de:${id}`]: { written: true, path: '/drafts/translation-tester/v/de/page.html' } },
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.lang, r.status, r.fetched, r.written]), [
    ['de', 'ready', 'yes', 'yes'],
    ['fr', 'in-progress', 'error', 'no'],
  ]);
  assert.equal(rows[0].sourceUrl, 'https://da.live/edit#/o/s/drafts/translation-tester/v/en/page');
  assert.equal(rows[0].targetUrl, 'https://da.live/edit#/o/s/drafts/translation-tester/v/de/page');
  assert.equal(rows[1].targetUrl, null);
  assert.deepEqual(buildJobTable({ job: null }), []);
  const unchanged = buildJobTable({ job, written: { [`fr:${id}`]: { written: false } } });
  assert.equal(unchanged[1].written, 'unchanged');
  const errored = buildJobTable({ job, written: { [`fr:${id}`]: { error: { code: 'da-error' } } } });
  assert.equal(errored[1].written, 'error');
  assert.equal(buildJobTable({ job })[0].status, '-');
});

test('collectWarnings gathers item errors from status and fetch', () => {
  const out = collectWarnings({
    statusItems: [{ id: 'a', lang: 'de', error: { code: 'x' } }, { id: 'b' }],
    fetched: { fr: [{ id: 'c', error: { code: 'unsupported-message' } }, { id: 'd', content: 'x' }] },
  });
  assert.deepEqual(out.map((w) => [w.step, w.id, w.lang]), [['status', 'a', 'de'], ['fetch', 'c', 'fr']]);
});

const SAMPLE = {
  id: 'sample',
  egressHosts: ['api.sample.example.com'],
  auth: { profile: 'api-key-header', header: 'x-api-key' },
  options: {
    type: 'object',
    properties: { project: { type: 'string', description: 'Vendor project.' } },
    required: ['project'],
  },
};
const matches = (url) => new URL(url).hostname === 'api.sample.example.com';

test('headersPrefill builds headers per auth profile', () => {
  assert.deepEqual(headersPrefill(SAMPLE), { 'x-api-key': '<your API key>' });
  assert.deepEqual(headersPrefill({ auth: { profile: 'bearer-static' } }), {
    Authorization: 'Bearer <your token>',
  });
  assert.deepEqual(headersPrefill({ auth: { profile: 'basic' } }), { Authorization: 'Basic <base64 of user:password>' });
  assert.equal(headersPrefill({ auth: { profile: 'user-session' } }), null);
  assert.equal(headersPrefill({}), null);
});

test('optionsPrefill uses schema properties, sample demo value, or null', () => {
  assert.deepEqual(optionsPrefill(SAMPLE), { project: 'demo' });
  const schema = { properties: { a: {}, b: {} }, required: ['a'] };
  assert.deepEqual(optionsPrefill({ id: 'x', options: schema }), { a: '<a>', b: '<b>' });
  assert.deepEqual(optionsPrefill({ id: 'x', options: { required: ['z'] } }), { z: '<z>' });
  assert.equal(optionsPrefill({ id: 'x' }), null);
  assert.equal(optionsPrefill({ id: 'x', options: { type: 'object' } }), null);
});

test('optionDescriptions lists described properties', () => {
  assert.deepEqual(optionDescriptions(SAMPLE), [{ name: 'project', description: 'Vendor project.' }]);
  assert.deepEqual(optionDescriptions({ options: { properties: { a: {} } } }), []);
  assert.deepEqual(optionDescriptions({}), []);
});

test('prefillText and nextPrefill only replace empty or previously prefilled values', () => {
  assert.equal(prefillText(null), '');
  assert.equal(prefillText({ a: 1 }), '{"a":1}');
  assert.equal(nextPrefill({ current: '', previous: '', next: 'n' }), 'n');
  assert.equal(nextPrefill({ current: ' ', previous: 'p', next: 'n' }), 'n');
  assert.equal(nextPrefill({ current: 'p', previous: 'p', next: 'n' }), 'n');
  assert.equal(nextPrefill({ current: 'typed', previous: 'p', next: 'n' }), 'typed');
  assert.equal(nextPrefill({ current: 'p', previous: 'p', next: '' }), '');
});

test('placeholder detection and warnings', () => {
  assert.equal(isPlaceholder('Bearer <your token>'), true);
  assert.equal(isPlaceholder('plain'), false);
  assert.equal(isPlaceholder(5), false);
  assert.deepEqual(
    placeholderWarnings({ headers: { k: '<your API key>' }, options: { project: '<project>', ok: 'x' } }),
    ['Replace <your API key> in Egress headers', 'Replace <project> in Connector options'],
  );
});

test('stubSuppresses needs stub on and every egress host answered by the stub', () => {
  assert.equal(stubSuppresses({ stubOn: true, manifest: SAMPLE, matches }), true);
  assert.equal(stubSuppresses({ stubOn: false, manifest: SAMPLE, matches }), false);
  assert.equal(stubSuppresses({ stubOn: true, manifest: { egressHosts: ['api.sample.example.com', 'other.example.com'] }, matches }), false);
  assert.equal(stubSuppresses({ stubOn: true, manifest: {}, matches }), false);
  assert.equal(stubDefault(SAMPLE), true);
  assert.equal(stubDefault({ id: 'other' }), false);
});

test('manifestWarnings warns on placeholders and is quiet for the stub case', () => {
  const headers = { 'x-api-key': '<your API key>' };
  const options = { project: '<project>' };
  assert.deepEqual(manifestWarnings({ manifest: SAMPLE, options, headers }), [
    'Replace <your API key> in Egress headers',
    'Replace <project> in Connector options',
  ]);
  assert.deepEqual(
    manifestWarnings({
      manifest: SAMPLE, options, headers, stubSuppressed: true,
    }),
    [],
  );
  assert.match(manifestWarnings({ manifest: SAMPLE, options: { project: 'demo' } })[0], /needs egress headers/);
  assert.equal(headerHelpText(SAMPLE, true), 'Stub vendor is on: no headers or real options needed.');
  assert.match(headerHelpText(SAMPLE, false), /Egress headers needed/);
});

const file = (name, state, extra = {}) => ({
  file: name, path: `/drafts/translation-tester/source/${name}`, state, ...extra,
});
const dnt = (scope, state, sheets = []) => ({
  scope, path: '/.da/translate.json', state, sheets,
});
const present = [file('page.html', 'found'), file('data.json', 'found')];
const model = (files, dntEntries, backend = 'helix5') => siteStatusModel({
  check: { backend, files, dnt: dntEntries },
});

test('step order starts with setup and has no dnt step', () => {
  assert.deepEqual(STEPS.map((s) => s.id), ['setup', 'load', 'languages', 'submit', 'status', 'fetch', 'write']);
});

test('siteStatusModel shows backend, samples and DNT rules without buttons', () => {
  const m = model(present, [dnt('site', 'found', [{ name: 'dnt-content-rules', rows: 1 }]), dnt('org', 'missing')]);
  assert.equal(m.status, 'ok');
  assert.equal(m.error, null);
  assert.deepEqual(m.rows.map((r) => r.level), ['ok', 'ok', 'ok']);
  assert.equal(m.rows[0].text, 'Helix 5 (admin.da.live)');
  assert.equal(m.rows[1].text, 'Sample pages in /drafts/translation-tester/source/ (page.html, data.json)');
  assert.equal(m.rows[2].text, 'DNT config found for site: dnt-content-rules (1 row)');
  assert.equal(m.rows.some((r) => r.action), false);
});

test('siteStatusModel names Helix 6 and falls back to the org DNT config', () => {
  const m = model(present, [dnt('site', 'missing'), dnt('org', 'found', [{ name: 'dnt-content-rules', rows: 3 }])], 'helix6');
  assert.equal(m.rows[0].text, 'Helix 6 (api.aem.live)');
  assert.equal(m.rows[2].text, 'DNT config found for org: dnt-content-rules (3 rows)');
  assert.equal(m.status, 'ok');
});

test('siteStatusModel offers Create DNT config only when no config exists', () => {
  const none = model(present, [dnt('site', 'missing'), dnt('org', 'missing')]);
  assert.equal(none.status, 'warning');
  assert.deepEqual(none.rows[2], { level: 'warning', text: 'No DNT config. Only built-in rules apply.', action: 'create-dnt' });
  const h6 = model(present, [dnt('site', 'missing'), dnt('org', 'unavailable')], 'helix6');
  assert.equal(h6.rows[2].action, 'create-dnt');
  const unreadable = model(present, [dnt('site', 'missing'), dnt('org', 'error')]);
  assert.equal(unreadable.rows[2].level, 'error');
  assert.equal(unreadable.rows[2].action, undefined);
});

test('siteStatusModel says missing samples will be created on Run', () => {
  const m = model([file('page.html', 'missing'), file('data.json', 'found')], [dnt('site', 'found')]);
  assert.equal(m.rows[1].level, 'info');
  assert.equal(m.rows[1].text, 'Sample pages in /drafts/translation-tester/source/: will be created on Run');
  assert.equal(m.status, 'ok');
  assert.equal(m.missingSources, 1);
  assert.equal(m.error, null);
});

test('siteStatusModel turns DA read errors into error rows with a hint', () => {
  const denied = model([file('page.html', 'error', { status: 403 })], [dnt('site', 'found')]);
  assert.equal(denied.status, 'error');
  assert.equal(denied.error.code, 'da-error');
  assert.equal(denied.rows[1].hint, DA_ACCESS_HINT);
  const broken = model(present, [dnt('site', 'error', []), dnt('org', 'missing')]);
  assert.equal(broken.error.code, 'da-error');
});

test('siteStatusModel reports a failed backend check with its hint', () => {
  const unknown = siteStatusModel({ check: { error: { code: 'backend-unknown', message: 'ping failed' } } });
  assert.equal(unknown.status, 'error');
  assert.equal(unknown.rows.length, 1);
  assert.equal(unknown.rows[0].text, 'backend-unknown: ping failed');
  assert.equal(unknown.rows[0].hint, HINTS['backend-unknown']);
  const denied = siteStatusModel({ check: { error: { code: 'da-error', message: 'no', status: 401 } } });
  assert.equal(denied.rows[0].hint, DA_ACCESS_HINT);
});

test('connectorSummaryLine is one line with id, version, egress and auth', () => {
  assert.equal(
    connectorSummaryLine({
      id: 'sample', version: '1.0.0', egressHosts: ['a.example.com'], auth: { profile: 'api-key-header', header: 'x-api-key' },
    }),
    'sample 1.0.0 · egress: a.example.com · auth: api-key-header (x-api-key)',
  );
  assert.equal(connectorSummaryLine({ id: 'x' }), 'x · egress: none · auth: none');
});
