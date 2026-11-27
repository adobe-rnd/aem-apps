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
  isTestPath, isTestJob, toJobRefs, sourcePagePath, targetPagePath,
} from '../../../../tools/apps/loc-test/fixtures.js';
import { cleanup } from '../../../../tools/apps/loc-test/steps.js';

function fakeContext(files, { settings = DEFAULT_SETTINGS } = {}) {
  const removed = [];
  const source = {
    async get({ path }) {
      return files.has(path)
        ? { ok: true, status: 200, text: files.get(path) }
        : { ok: false, status: 404, text: null };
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
        const isFolder = rest.includes('/');
        names.set(head, { path: `${prefix}${head}`, name: head, isFolder });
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
    const tables = translationTables({ kid: 'k', iv: 'i', ct: 'c' });
    assert.deepEqual(tables.routing, [{ language: '*', connector: 'sample' }]);
    assert.deepEqual(JSON.parse(tables.credentials[0].sealed), { kid: 'k', iv: 'i', ct: 'c' });
  });

  it('round-trips the marker through the sheet format', () => {
    const sheet = parseSheet(serializeSheet(markerTabs('2026-01-01T00:00:00Z')));
    assert.equal(hasMarker(sheet), true);
    assert.equal(hasMarker(parseSheet('{"data":[]}')), false);
  });

  it('only treats jobs with every item under the test root as test jobs', () => {
    assert.equal(isTestJob({ items: [{ path: '/msm-next-checks/en/a.html' }] }), true);
    assert.equal(isTestJob({ items: [{ path: '/msm-next-checks/en/a.html' }, { path: '/en/b.html' }] }), false);
    assert.equal(isTestJob({ items: [] }), false);
    assert.equal(isTestJob(null), false);
  });

  it('reads job refs from an execute result', () => {
    assert.deepEqual(toJobRefs({ ok: true, jobs: [{ site: 's', jobId: 'j1', state: 'paused' }] }), [{ site: 's', jobId: 'j1' }]);
    assert.deepEqual(toJobRefs({ ok: true }), []);
  });
});

describe('loc-test cleanup', () => {
  const marked = serializeSheet(markerTabs('2026-01-01T00:00:00Z'));
  const job = (path) => JSON.stringify({ items: [{ path }] });

  it('deletes only marked and test-root content, and keeps foreign jobs', async () => {
    const files = new Map([
      [MARKER_PATH, marked],
      [LOCATIONS_PATH, '{}'],
      [TRANSLATION_PATH, '{}'],
      [sourcePagePath(DEFAULT_SETTINGS), '<body></body>'],
      [targetPagePath(DEFAULT_SETTINGS), '<body></body>'],
      ['/msm-next-checks/en/sub/other.html', '<body></body>'],
      ['/.da/loc/index/msm-next-checks/de/test-page.html/index.json', '{}'],
      ['/.da/loc/index/other/index.json', '{}'],
      ['/.da/loc/jobs/mine.json', job('/msm-next-checks/en/test-page.html')],
      ['/.da/loc/jobs/theirs.json', job('/en/real.html')],
      ['/en/real.html', '<body></body>'],
    ]);
    const { ctx } = fakeContext(files);
    const result = await cleanup(ctx);
    assert.equal(result.ok, true);
    assert.deepEqual([...files.keys()].sort(), [
      '/.da/loc/index/other/index.json',
      '/.da/loc/jobs/theirs.json',
      '/en/real.html',
    ]);
    assert.equal(result.deleted.at(-1), MARKER_PATH);
  });

  it('keeps config files and the folder sweep without the marker', async () => {
    const files = new Map([
      [LOCATIONS_PATH, '{}'],
      [TRANSLATION_PATH, '{}'],
      [sourcePagePath(DEFAULT_SETTINGS), '<body></body>'],
      ['/msm-next-checks/en/unrelated.html', '<body></body>'],
    ]);
    const { ctx } = fakeContext(files);
    const result = await cleanup(ctx);
    assert.equal(result.ok, true);
    assert.deepEqual([...files.keys()].sort(), [
      LOCATIONS_PATH, TRANSLATION_PATH, '/msm-next-checks/en/unrelated.html',
    ]);
    assert.ok(result.skipped.some((entry) => entry.path === LOCATIONS_PATH));
  });
});
