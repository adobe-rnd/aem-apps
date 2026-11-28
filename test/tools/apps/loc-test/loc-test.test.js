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
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseLocations, parseSheet, serializeSheet } from '../../../../tools/deps/da-translation-core/core.js';
import {
  DEFAULT_SETTINGS, MARKER_PATH, LOCATIONS_PATH, TRANSLATION_PATH, normalizeSettings,
  settingsProblems, resolveDevBase, locationRows, translationTables, markerTabs, hasMarker,
  isTestPath, isTestJob, toJobRefs, sourcePagePath, targetPagePath, gatewayProblem,
  isFixtureLocations, isFixtureTranslation, connectorSettings, sealRequests, persistableSettings,
  blankCredentials, needsConfirmation, allowlistFor, retryDelay, itemSummary, TERMINAL_JOB_STATES,
} from '../../../../tools/apps/loc-test/fixtures.js';
import {
  cleanup, setupConfig, status, planTranslate, executePlan, advanceOnce, showJob,
} from '../../../../tools/apps/loc-test/steps.js';

const etagOf = (text) => `"${text.length}"`;

function fakeContext(files, { settings = DEFAULT_SETTINGS } = {}) {
  const removed = [];
  const source = {
    async get({ path }) {
      return files.has(path)
        ? {
          ok: true, status: 200, text: files.get(path), etag: etagOf(files.get(path)),
        }
        : { ok: false, status: 404, text: null };
    },
    async stat({ path }) {
      return files.has(path)
        ? {
          ok: true, exists: true, status: 200, etag: etagOf(files.get(path)),
        }
        : { ok: false, exists: false, status: 404 };
    },
    async put({ path, body }) {
      files.set(path, body);
      return { ok: true, status: 201, etag: etagOf(body) };
    },
    async delete({ path }) {
      removed.push(path);
      files.delete(path);
      return { ok: true, status: 204 };
    },
    async list({ path }) {
      const prefix = `${path}/`;
      const names = new Map();
      [...files.keys()].filter((file) => file.startsWith(prefix)).forEach((file) => {
        const rest = file.slice(prefix.length);
        const [head] = rest.split('/');
        names.set(head, { path: `${prefix}${head}`, name: head, isFolder: rest.includes('/') });
      });
      return { ok: true, status: 200, items: [...names.values()] };
    },
  };
  return {
    removed,
    ctx: {
      settings: normalizeSettings(settings),
      api: { backend: async () => ({ source }) },
      core: { clearCache() {} },
    },
  };
}

const locationsFile = (paths = locationRows(DEFAULT_SETTINGS)) => serializeSheet({
  names: ['locations', 'meta'],
  tabs: { locations: paths, meta: [{ key: 'version', value: '1' }] },
});
const translationFile = (rows = [{ id: 'sample' }]) => serializeSheet({
  names: ['connectors'], tabs: { connectors: rows },
});

describe('loc-test fixtures', () => {
  it('defaults to the da-playground test site', () => {
    const settings = normalizeSettings({ gateway: ' http://localhost:8787/ ', org: '' });
    assert.equal(settings.org, 'shsteimer');
    assert.equal(settings.site, 'da-playground');
    assert.equal(settings.gateway, 'http://localhost:8787');
    assert.equal(resolveDevBase(settings), 'http://localhost:8787/dev/connectors');
  });

  it('refuses locations outside the test root', () => {
    assert.deepEqual(settingsProblems(DEFAULT_SETTINGS), []);
    assert.equal(settingsProblems({ ...DEFAULT_SETTINGS, target: '/de' }).length, 1);
    assert.equal(isTestPath('/msm-next-checks/../etc/x'), false);
    assert.equal(isTestPath('/msm-next-checks/en/a.html'), true);
  });

  it('builds location rows that core parses as a valid translate relationship', () => {
    const { locations, issues } = parseLocations(locationRows(DEFAULT_SETTINGS), { site: 'da-playground' });
    assert.deepEqual(issues, []);
    const target = locations.get('da-playground:/msm-next-checks/de');
    assert.equal(target.source, 'da-playground:/msm-next-checks/en');
    assert.deepEqual(target.modes, ['translate']);
    assert.deepEqual(target.conflictBehaviors, ['overwrite']);
    assert.equal(locations.get('da-playground:/msm-next-checks/en').source, null);
  });

  it('builds translation tables with a sealed credential as JSON text', () => {
    const tables = translationTables(DEFAULT_SETTINGS, [{ field: 'apiKey', sealed: { kid: 'k', iv: 'i', ct: 'c' } }]);
    assert.deepEqual(tables.routing, [{ language: '*', connector: 'sample' }]);
    assert.deepEqual(tables.options, [{ connector: 'sample', key: 'project', value: 'demo' }]);
    assert.deepEqual(JSON.parse(tables.credentials[0].sealed), { kid: 'k', iv: 'i', ct: 'c' });
    assert.equal(tables.credentials[0].field, 'apiKey');
  });

  it('round-trips the marker through the sheet format', () => {
    const sheet = parseSheet(serializeSheet(markerTabs('2026-01-01T00:00:00Z')));
    assert.equal(hasMarker(sheet), true);
    assert.equal(hasMarker(parseSheet('{"data":[]}')), false);
  });

  it('only treats jobs with every item under the test root as test jobs', () => {
    assert.equal(isTestJob({ jobId: 'j', items: [{ path: '/msm-next-checks/en/a.html' }] }), true);
    assert.equal(isTestJob({ jobId: 'j', items: [{ path: '/msm-next-checks/en/a.html' }, { path: '/en/b.html' }] }), false);
    assert.equal(isTestJob({ items: [{ path: '/msm-next-checks/en/a.html' }] }), false);
    assert.equal(isTestJob({ items: [] }), false);
    assert.equal(isTestJob(null), false);
  });

  it('reads job refs from an execute result', () => {
    assert.deepEqual(toJobRefs({ ok: true, jobs: [{ site: 's', jobId: 'j1', state: 'paused' }] }), [{ site: 's', jobId: 'j1' }]);
    assert.deepEqual(toJobRefs({ ok: true }), []);
  });
});

describe('loc-test settings checks', () => {
  it('accepts only local or allowlisted gateways', () => {
    assert.equal(gatewayProblem('http://localhost:8787'), null);
    assert.equal(gatewayProblem('http://127.0.0.1:9000'), null);
    assert.ok(gatewayProblem('https://evil.example.com'));
    assert.ok(gatewayProblem('http://evil.example.com'));
    assert.ok(gatewayProblem('http://localhost.evil.com'));
    assert.ok(gatewayProblem('http://localhost@evil.com'));
    assert.ok(gatewayProblem('not a url'));
  });

  it('validates org and site names', () => {
    assert.ok(settingsProblems({ ...DEFAULT_SETTINGS, org: 'a/b' }).length);
    assert.ok(settingsProblems({ ...DEFAULT_SETTINGS, site: 'a b' }).length);
    assert.ok(settingsProblems({ ...DEFAULT_SETTINGS, gateway: 'https://evil.example.com' }).length);
  });

  it('recognizes the fixture config shapes', () => {
    assert.equal(isFixtureLocations(parseSheet(locationsFile())), true);
    assert.equal(isFixtureLocations(parseSheet(locationsFile([{ path: '/en', language: 'en' }]))), false);
    assert.equal(isFixtureLocations(parseSheet(locationsFile([]))), false);
    assert.equal(isFixtureTranslation(parseSheet(translationFile()), 'sample'), true);
    assert.equal(isFixtureTranslation(parseSheet(translationFile([{ id: 'sample' }, { id: 'other' }])), 'sample'), false);
    assert.equal(isFixtureTranslation(parseSheet(translationFile([{ id: 'mine' }])), 'mine'), true);
    assert.equal(isFixtureTranslation(parseSheet(translationFile([{ id: 'mine' }])), 'sample'), false);
  });

  it('refuses every step when the gateway is not allowed', async () => {
    const { ctx } = fakeContext(new Map(), { settings: { ...DEFAULT_SETTINGS, gateway: 'https://evil.example.com' } });
    assert.equal((await setupConfig(ctx)).ok, false);
    assert.equal((await cleanup(ctx)).ok, false);
    assert.equal((await status(ctx)).ok, false);
    assert.equal((await planTranslate(ctx)).ok, false);
  });
});

describe('loc-test connector settings', () => {
  const custom = {
    ...DEFAULT_SETTINGS,
    connector: 'my-vendor',
    options: '{"region":"eu","retries":3}',
    credentials: '[{"field":"token","value":"s3cret"},{"field":"user","value":"u"}]',
  };

  it('parses connector, options and credentials', () => {
    const parsed = connectorSettings(custom);
    assert.equal(parsed.connector, 'my-vendor');
    assert.deepEqual(parsed.options, { region: 'eu', retries: '3' });
    assert.equal(parsed.credentials.length, 2);
    assert.deepEqual(settingsProblems(custom), []);
  });

  it('rejects a bad connector id, options and credentials', () => {
    assert.ok(settingsProblems({ ...custom, connector: 'My Vendor' }).length);
    assert.ok(settingsProblems({ ...custom, options: '[1]' }).length);
    assert.ok(settingsProblems({ ...custom, options: 'nope' }).length);
    assert.ok(settingsProblems({ ...custom, credentials: '{"a":1}' }).length);
    assert.ok(settingsProblems({ ...custom, credentials: '[{"field":"","value":"x"}]' }).length);
  });

  it('does not put credential values in the problems text', () => {
    const text = settingsProblems({ ...custom, credentials: '[{"field":"","value":"s3cret"}]' }).join(' ');
    assert.equal(text.includes('s3cret'), false);
  });

  it('builds one seal request per credential for the configured connector', () => {
    const requests = sealRequests(custom);
    assert.deepEqual(requests.map((entry) => entry.field), ['token', 'user']);
    assert.equal(requests[0].body.connector, 'my-vendor');
    assert.equal(requests[0].body.value, 's3cret');
    assert.deepEqual(requests[0].body.target, { site: 'da-playground' });
  });
});

describe('loc-test credential persistence', () => {
  it('keeps field names but no values in saved settings', () => {
    const saved = persistableSettings({
      ...DEFAULT_SETTINGS,
      credentials: '[{"field":"token","value":"s3cret"},{"field":"user","value":"u-secret"}]',
    });
    assert.equal(saved.credentials.includes('s3cret'), false);
    assert.equal(saved.credentials.includes('u-secret'), false);
    assert.deepEqual(JSON.parse(saved.credentials), [
      { field: 'token', value: '' }, { field: 'user', value: '' },
    ]);
    assert.equal(JSON.stringify(saved).includes('fake-api-key'), false);
    assert.equal(blankCredentials(DEFAULT_SETTINGS).includes('fake-api-key'), false);
  });

  it('refuses setup with an empty credential value but still allows cleanup checks', async () => {
    const blank = { ...DEFAULT_SETTINGS, credentials: blankCredentials(DEFAULT_SETTINGS) };
    assert.deepEqual(settingsProblems(blank), []);
    const { ctx } = fakeContext(new Map(), { settings: blank });
    const result = await setupConfig(ctx);
    assert.equal(result.error.code, 'credentials-missing');
    assert.deepEqual(result.error.details.fields, ['apiKey']);
  });
});

describe('loc-test setup', () => {
  const marked = (etags = {}) => serializeSheet(markerTabs('2026-01-01T00:00:00Z', etags));

  it('refuses to overwrite config that is marked but not shaped like the fixture', async () => {
    const files = new Map([
      [MARKER_PATH, marked()],
      [LOCATIONS_PATH, locationsFile([{ path: '/en', language: 'en' }])],
    ]);
    const { ctx } = fakeContext(files);
    const result = await setupConfig(ctx);
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'refused');
    assert.equal(files.get(LOCATIONS_PATH), locationsFile([{ path: '/en', language: 'en' }]));
  });

  it('deletes the marker when setup fails before anything else is written', async () => {
    const files = new Map();
    const { ctx } = fakeContext(files);
    const original = global.fetch;
    global.fetch = async () => new Response('no', { status: 500 });
    const result = await setupConfig(ctx).finally(() => { global.fetch = original; });
    assert.equal(result.ok, false);
    assert.equal(files.has(MARKER_PATH), false);
  });
});

describe('loc-test cleanup', () => {
  const locations = locationsFile();
  const translation = translationFile();
  const marker = (etags) => serializeSheet(markerTabs('2026-01-01T00:00:00Z', etags));
  const goodMarker = () => marker({
    locations: etagOf(locations), translation: etagOf(translation),
  });
  const job = (path) => JSON.stringify({
    version: 1, jobId: 'j1', site: 'da-playground', items: [{ path }],
  });

  it('deletes only the test subtrees, matching config, and foreign-free jobs', async () => {
    const files = new Map([
      [MARKER_PATH, goodMarker()],
      [LOCATIONS_PATH, locations],
      [TRANSLATION_PATH, translation],
      [sourcePagePath(DEFAULT_SETTINGS), '<body></body>'],
      [targetPagePath(DEFAULT_SETTINGS), '<body></body>'],
      ['/msm-next-checks/en/sub/other.html', '<body></body>'],
      ['/msm-next-checks/keep/me.html', '<body></body>'],
      ['/.da/loc/index/msm-next-checks/de/test-page.html/index.json', '{}'],
      ['/.da/loc/index/msm-next-checks/keep/index.json', '{}'],
      ['/.da/loc/index/other/index.json', '{}'],
      ['/.da/loc/jobs/mine.json', job('/msm-next-checks/en/test-page.html')],
      ['/.da/loc/jobs/theirs.json', job('/en/real.html')],
      ['/en/real.html', '<body></body>'],
    ]);
    const { ctx } = fakeContext(files);
    const result = await cleanup(ctx);
    assert.equal(result.ok, true);
    assert.deepEqual([...files.keys()].sort(), [
      '/.da/loc/index/msm-next-checks/keep/index.json',
      '/.da/loc/index/other/index.json',
      '/.da/loc/jobs/theirs.json',
      '/en/real.html',
      '/msm-next-checks/keep/me.html',
    ]);
    assert.equal(result.deleted.at(-1), MARKER_PATH);
  });

  it('keeps config that changed since setup, and keeps the marker', async () => {
    const files = new Map([
      [MARKER_PATH, marker({ locations: '"1"', translation: etagOf(translation) })],
      [LOCATIONS_PATH, locations],
      [TRANSLATION_PATH, translation],
    ]);
    const { ctx } = fakeContext(files);
    const result = await cleanup(ctx);
    assert.equal(files.has(LOCATIONS_PATH), true);
    assert.equal(files.has(TRANSLATION_PATH), false);
    assert.equal(files.has(MARKER_PATH), true);
    assert.ok(result.skipped.some((entry) => entry.path === LOCATIONS_PATH));
  });

  it('keeps config that does not look like the fixture even with the marker', async () => {
    const foreign = locationsFile([{ path: '/en', language: 'en' }]);
    const files = new Map([
      [MARKER_PATH, marker({ locations: etagOf(foreign) })],
      [LOCATIONS_PATH, foreign],
    ]);
    const { ctx } = fakeContext(files);
    await cleanup(ctx);
    assert.equal(files.has(LOCATIONS_PATH), true);
  });

  it('keeps config files and folder content without the marker', async () => {
    const files = new Map([
      [LOCATIONS_PATH, locations],
      [TRANSLATION_PATH, translation],
      [sourcePagePath(DEFAULT_SETTINGS), '<body></body>'],
      ['/msm-next-checks/en/unrelated.html', '<body></body>'],
    ]);
    const { ctx } = fakeContext(files);
    const result = await cleanup(ctx);
    assert.equal(result.ok, true);
    assert.deepEqual([...files.keys()].sort(), [
      LOCATIONS_PATH, TRANSLATION_PATH, '/msm-next-checks/en/unrelated.html',
    ]);
  });
});

describe('loc-test core options', () => {
  it('defaults the allowlist to the org and accepts a list or *', () => {
    assert.deepEqual(allowlistFor(normalizeSettings({ org: 'acme' })), ['acme']);
    assert.deepEqual(allowlistFor({ org: 'acme', allowlist: 'a, b' }), ['a', 'b']);
    assert.equal(allowlistFor({ org: 'acme', allowlist: '*' }), '*');
  });

  it('waits for the earliest retryAt, capped, and falls back to the delay', () => {
    const now = 1000;
    const job = { items: [{ retryAt: 6000 }, { retryAt: 3000 }, { state: 'done' }] };
    assert.equal(retryDelay(job, now, 200), 2000);
    assert.equal(retryDelay({ items: [{ retryAt: 999999 }] }, now, 200, 5000), 5000);
    assert.equal(retryDelay({ items: [{ retryAt: 500 }] }, now, 200), 200);
    assert.equal(retryDelay({ items: [] }, now, 200), 200);
  });

  it('summarizes items with reasons, retryAt, and confirmations', () => {
    const job = {
      confirmed: [{ key: 'a', targetEtag: 't' }],
      items: [{
        key: 'a', state: 'blocked', reasons: ['target-suspended'], retryAt: 5,
      }],
    };
    assert.deepEqual(itemSummary(job), {
      confirmed: [{ key: 'a', targetEtag: 't' }],
      items: [{
        key: 'a', state: 'blocked', reasons: ['target-suspended'], retryAt: 5,
      }],
    });
  });
});

describe('loc-test job steps', () => {
  const ref = { site: 'da-playground', jobId: 'j1' };
  const record = (state, items = []) => ({
    version: 1, jobId: 'j1', site: 'da-playground', state, items,
  });
  const make = (advances, extra = {}) => {
    const calls = [];
    const queue = [...advances];
    const { ctx } = fakeContext(new Map());
    ctx.core = {
      plan: async () => ({ ok: true, plan: { id: 'p1' } }),
      execute: async (plan, options) => {
        calls.push(['execute', options]);
        return extra.execute ?? {
          ok: true, groupId: 'g', jobs: [record('running')], notStarted: [],
        };
      },
      jobs: {
        advance: async (r, options) => {
          calls.push(['advance', options]);
          return queue.shift();
        },
        get: async () => ({ ok: true, job: record('done'), etag: 'e' }),
        list: async () => ({ ok: true, jobs: [] }),
      },
    };
    return { ctx, calls };
  };
  const adv = (state, items) => ({ ok: true, job: record(state, items), etag: 'e' });

  it('lists the terminal states', () => {
    assert.deepEqual(TERMINAL_JOB_STATES, ['done', 'done-with-issues', 'cancelled']);
  });

  it('unwraps the plan from the plan envelope', async () => {
    const { ctx } = make([]);
    const result = await planTranslate(ctx);
    assert.equal(result.ok, true);
    assert.deepEqual(result.plan, { id: 'p1' });
  });

  it('derives refs from job records and advances until a terminal state', async () => {
    const { ctx, calls } = make([adv('waiting'), adv('paused'), adv('done')]);
    const result = await executePlan(ctx, { id: 'p1' }, { delayMs: 0 });
    assert.deepEqual(result.refs, [ref]);
    assert.equal(result.advances.length, 3);
    assert.equal(result.ok, true);
    assert.equal(calls.filter((entry) => entry[0] === 'advance').length, 3);
  });

  it('keeps advancing a waiting job that has a retryAt', async () => {
    const waiting = [{ key: 'k', state: 'translating', retryAt: 0 }];
    const { ctx } = make([adv('waiting', waiting), adv('waiting', waiting), adv('done')]);
    const result = await executePlan(ctx, {}, { delayMs: 0 });
    assert.equal(result.advances.length, 3);
    assert.equal(result.ok, true);
  });

  it('reports not ok when an advance fails or the job ends with issues', async () => {
    const failing = make([{ ok: false, error: { code: 'no-loc-write', message: 'x' } }]);
    assert.equal((await executePlan(failing.ctx, {}, { delayMs: 0 })).ok, false);
    const issues = make([adv('done-with-issues')]);
    assert.equal((await executePlan(issues.ctx, {}, { delayMs: 0 })).ok, false);
  });

  it('stops on needs-confirmation and confirms with the item ETags', async () => {
    const waiting = [{ key: 'da-playground:/msm-next-checks/de/test-page.html', reasons: ['needs-confirmation'], target: { etag: 't1' } }];
    const first = make([adv('paused', waiting)]);
    const stopped = await executePlan(first.ctx, {}, { delayMs: 0 });
    assert.deepEqual(stopped.pending, [{ ref, items: [{ key: waiting[0].key, targetEtag: 't1' }] }]);
    assert.equal(stopped.advances.length, 1);
    assert.deepEqual(needsConfirmation(record('paused', waiting)), [{ key: waiting[0].key, targetEtag: 't1' }]);

    const second = make([adv('done')]);
    await advanceOnce(second.ctx, ref, { confirmDestructive: stopped.pending[0].items });
    assert.deepEqual(second.calls[0][1].confirmDestructive, [{ key: waiting[0].key, targetEtag: 't1' }]);
  });

  it('confirms with the live target ETag when the page changed after the plan', async () => {
    const path = '/msm-next-checks/de/test-page.html';
    const item = {
      key: `da-playground:${path}`, site: 'da-playground', path, target: { etag: 'planned' },
    };
    const { ctx, calls } = make([adv('done')]);
    ctx.core.jobs.get = async () => ({ ok: true, job: record('paused', [item]), etag: 'e' });
    ctx.api = { backend: async () => ({ source: { stat: async () => ({ exists: true, etag: 'live' }) } }) };
    await advanceOnce(ctx, ref, { confirmDestructive: [{ key: item.key, targetEtag: 'planned' }] });
    assert.deepEqual(calls[0][1].confirmDestructive, [{ key: item.key, targetEtag: 'live' }]);
  });

  it('passes confirm to execute and surfaces needs-confirmation', async () => {
    const refused = make([], { execute: { ok: false, error: { code: 'needs-confirmation', message: 'x' } } });
    const result = await executePlan(refused.ctx, {}, { delayMs: 0 });
    assert.equal(result.ok, false);
    assert.equal(result.needsConfirmation, true);
    const confirmed = make([adv('done')]);
    await executePlan(confirmed.ctx, {}, { delayMs: 0, confirm: true });
    assert.equal(confirmed.calls[0][1].confirm, true);
  });

  it('reads job records from the get and list envelopes', async () => {
    const { ctx } = make([]);
    ctx.api = { backend: async () => ({ source: { get: async () => ({ ok: true, status: 200, text: '<body></body>' }) } }) };
    const result = await showJob(ctx, [ref]);
    assert.equal(result.ok, true);
    assert.equal(result.jobs[0].job.job.state, 'done');
  });
});
