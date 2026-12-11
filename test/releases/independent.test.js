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
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import {
  mkdtempSync, mkdirSync, writeFileSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { commitPaths, createAttributionPlugin } = await import(
  new URL('../../scripts/releases/attribution.mjs', import.meta.url)
);
const { targets, shared, classify } = await import(
  new URL('../../scripts/releases/targets.mjs', import.meta.url)
);
const {
  githubPages, releaseOptions, validateReleaseState, verifyMainHead,
} = await import(
  new URL('../../scripts/releases/release.mjs', import.meta.url)
);

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'release-fixture-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, '.git', 'objects'), { recursive: true });
  mkdirSync(join(cwd, '.git', 'refs', 'heads'), { recursive: true });
  writeFileSync(join(cwd, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(cwd, '.git', 'config'), '[core]\nrepositoryformatversion = 0\nbare = false\n');
  function object(type, content) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const raw = Buffer.concat([Buffer.from(`${type} ${data.length}\0`), data]);
    const hash = createHash('sha1').update(raw).digest('hex');
    const dir = join(cwd, '.git', 'objects', hash.slice(0, 2));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, hash.slice(2)), deflateSync(raw));
    return hash;
  }
  function tree(files) {
    const groups = new Map();
    Object.entries(files).forEach(([path, value]) => {
      const [name, ...rest] = path.split('/');
      if (!groups.has(name)) groups.set(name, {});
      groups.get(name)[rest.join('/')] = value;
    });
    const entries = [...groups].map(([name, group]) => {
      const directory = !Object.hasOwn(group, '');
      const hash = directory ? tree(group) : object('blob', group['']);
      return { name, directory, hash };
    }).sort((a, b) => Buffer.compare(Buffer.from(a.name + (a.directory ? '/' : '')), Buffer.from(b.name + (b.directory ? '/' : ''))));
    return object('tree', Buffer.concat(entries.map(({ name, directory, hash }) => Buffer.concat([
      Buffer.from(`${directory ? '40000' : '100644'} ${name}\0`), Buffer.from(hash, 'hex'),
    ]))));
  }
  function commit(files, message, parent) {
    const content = `tree ${tree(files)}\n${parent ? `parent ${parent}\n` : ''}author Test <test@example.com> 1700000000 +0000\ncommitter Test <test@example.com> 1700000000 +0000\n\n${message}\n`;
    return { hash: object('commit', content), message };
  }
  return { cwd, commit };
}

const target = (id) => targets.find((entry) => entry.id === id);
const logger = { log() {} };
function context(cwd, commits, lastRelease = { version: '1.0.0', gitTag: 'release/group-msm/v1.0.0' }) {
  return {
    cwd,
    commits,
    lastRelease,
    logger,
    nextRelease: { version: '1.1.0', gitTag: 'release/group-msm/v1.1.0' },
    options: { repositoryUrl: 'https://github.com/example/repo.git' },
  };
}

test('manifest includes 14 unique targets and exact dependency consumers', () => {
  assert.equal(targets.length, 14);
  assert.equal(new Set(targets.map(({ id }) => id)).size, 14);
  const inventory = {
    'tools/shared/hlx6.js': ['group-request-publish', 'group-request-publish-v2',
      'app-publish-requests-setup', 'plugin-fragments'],
    'tools/shared/da-folder.js': ['group-request-publish', 'group-request-publish-v2'],
    'tools/deps/lit/dist/index.js': ['group-msm', 'group-request-publish', 'group-request-publish-v2',
      'app-publish-requests-setup', 'app-schema-editor', 'group-tags', 'plugin-developer', 'plugin-snapshots'],
    'tools/deps/rum.js': ['group-msm', 'group-request-publish', 'group-request-publish-v2',
      'app-publish-requests-setup', 'app-schema-editor', 'plugin-snapshots'],
    'tools/deps/da-sc-sdk/dist/index.js': ['app-schema-editor'],
    'tools/apps/tags/taxonomy.js': ['group-tags'],
    'tools/apps/msm/core/': ['group-msm'],
  };
  assert.equal(shared.length, Object.keys(inventory).length);
  shared.forEach(({ path, consumers }) => {
    assert.deepEqual([...consumers].sort(), inventory[path].sort());
    const actual = targets.filter((entry) => classify(entry, [path]).dependency)
      .map(({ id }) => id).sort();
    assert.deepEqual(actual, [...consumers].sort());
    consumers.forEach((id) => assert.ok(target(id), id));
    assert.equal(new Set(consumers).size, consumers.length);
  });
  assert.equal(classify(target('group-msm'), ['tools/apps/msm-other/a.js']).owned, false);
  assert.equal(classify(target('group-tags'), ['tools/apps/tags/taxonomy.js.bak']).dependency, false);
});

test('each paired app and plugin belongs only to its group; setup remains separate', () => {
  const groups = {
    'group-msm': ['tools/apps/msm/a.js', 'tools/plugins/msm/a.js'],
    'group-tags': ['tools/apps/tags/a.js', 'tools/plugins/tags/a.js'],
    'group-request-publish': ['tools/apps/publish-requests-inbox/a.js', 'tools/plugins/request-for-publish/a.js'],
    'group-request-publish-v2': ['tools/apps/publish-requests-inbox-v2/a.js', 'tools/plugins/request-for-publish-v2/a.js'],
    'app-publish-requests-setup': ['tools/apps/publish-requests-setup/a.js'],
  };
  Object.entries(groups).forEach(([id, paths]) => {
    paths.forEach((path) => {
      const owners = targets.filter((entry) => classify(entry, [path]).owned)
        .map((entry) => entry.id);
      assert.deepEqual(owners, [id]);
    });
    const owners = targets.filter((entry) => classify(entry, paths).owned).map((entry) => entry.id);
    assert.deepEqual(owners, [id]);
  });
  ['tools/apps/msm/core/index.js', 'tools/apps/tags/taxonomy.js'].forEach((path) => {
    const classified = targets.filter((entry) => {
      const { owned, dependency } = classify(entry, [path]);
      return owned || dependency;
    });
    assert.equal(classified.length, 1);
    assert.deepEqual(classify(classified[0], [path]), { owned: true, dependency: true });
  });
});

test('Workfront proxy examples are not release targets or owned dependencies', () => {
  ['tools/apps/workfront/cors/worker.js', 'tools/apps/workfront/adobeio/actions/proxy/index.js']
    .forEach((path) => {
      assert.deepEqual(targets.filter((entry) => {
        const { owned, dependency } = classify(entry, [path]);
        return owned || dependency;
      }), []);
    });
  assert.deepEqual(
    classify(target('app-workfront'), ['tools/apps/workfront/workfront.js']),
    { owned: true, dependency: false },
  );
});

test('git attribution covers root, rename, delete, exclusions and shared fanout', (t) => {
  const { cwd, commit } = fixture(t);
  const initial = commit({ 'tools/apps/workfront/a.js': 'a', 'tools/shared/hlx6.js': 'x' }, 'feat: initial');
  assert.deepEqual(commitPaths(cwd, initial.hash).sort(), ['tools/apps/workfront/a.js', 'tools/shared/hlx6.js']);
  const rename = commit({ 'tools/apps/workfront/cors/a.js': 'a', 'tools/shared/hlx6.js': 'x' }, 'fix: relocate', initial.hash);
  const paths = commitPaths(cwd, rename.hash);
  assert.deepEqual(paths.sort(), ['tools/apps/workfront/a.js', 'tools/apps/workfront/cors/a.js']);
  assert.equal(classify(target('app-workfront'), paths).owned, true);
  assert.equal(classify(target('app-workfront'), ['tools/apps/workfront/cors/a.js']).owned, false);
  const removed = commit({ 'tools/apps/workfront/cors/a.js': 'a' }, 'chore: remove runtime', rename.hash);
  const removedPaths = commitPaths(cwd, removed.hash);
  assert.deepEqual(removedPaths, ['tools/shared/hlx6.js']);
  assert.equal(classify(target('plugin-fragments'), removedPaths).dependency, true);
  assert.equal(classify(target('group-msm'), removedPaths).dependency, false);
});

test('analyzer filters other targets and honors conventional versions and shared patch floor', async (t) => {
  const { cwd, commit } = fixture(t);
  const first = commit({ 'tools/apps/msm/a.js': 'a' }, 'chore: initial');
  const ownFix = commit({ 'tools/apps/msm/a.js': 'b' }, 'fix: app correction', first.hash);
  const otherFeat = commit({ 'tools/apps/msm/a.js': 'b', 'tools/apps/tags/a.js': 'x' }, 'feat: other feature', ownFix.hash);
  const sharedChore = commit({ 'tools/apps/msm/a.js': 'b', 'tools/apps/tags/a.js': 'x', 'tools/deps/rum.js': 'a' }, 'chore: shared runtime', otherFeat.hash);
  const breaking = commit({ 'tools/apps/msm/a.js': 'c', 'tools/apps/tags/a.js': 'x', 'tools/deps/rum.js': 'a' }, 'feat!: incompatible change', sharedChore.hash);
  const plugin = createAttributionPlugin(target('group-msm'));
  assert.equal(await plugin.analyzeCommits({}, context(cwd, [first])), null);
  assert.equal(await plugin.analyzeCommits({}, context(cwd, [otherFeat])), null);
  assert.equal(await plugin.analyzeCommits({}, context(cwd, [ownFix, otherFeat])), 'patch');
  assert.equal(await plugin.analyzeCommits({}, context(cwd, [sharedChore])), 'patch');
  assert.equal(await plugin.analyzeCommits({}, context(cwd, [breaking])), 'major');
  assert.equal(await createAttributionPlugin(target('group-tags')).analyzeCommits({}, context(cwd, [otherFeat])), 'minor');
  const notes = await plugin.generateNotes({}, context(cwd, [ownFix, otherFeat, sharedChore]));
  assert.match(notes, /app correction/);
  assert.match(notes, /shared runtime/);
  assert.doesNotMatch(notes, /other feature/);
});

test('each group releases once for either or both sides and retains the shared runtime floor', async (t) => {
  const { cwd, commit } = fixture(t);
  const groups = [
    ['group-msm', 'tools/apps/msm/a.js', 'tools/plugins/msm/a.js'],
    ['group-tags', 'tools/apps/tags/a.js', 'tools/plugins/tags/a.js'],
    ['group-request-publish', 'tools/apps/publish-requests-inbox/a.js', 'tools/plugins/request-for-publish/a.js'],
    ['group-request-publish-v2', 'tools/apps/publish-requests-inbox-v2/a.js', 'tools/plugins/request-for-publish-v2/a.js'],
  ];
  await Promise.all(groups.map(async ([id, app, pluginPath]) => {
    const initial = commit({ [app]: 'a', [pluginPath]: 'a' }, 'chore: initial');
    const appFix = commit({ [app]: 'b', [pluginPath]: 'a' }, 'fix: app fix', initial.hash);
    const pluginFeat = commit({ [app]: 'b', [pluginPath]: 'b' }, 'feat: plugin feature', appFix.hash);
    const both = commit({ [app]: 'c', [pluginPath]: 'c' }, 'fix: both sides', pluginFeat.hash);
    const attribution = createAttributionPlugin(target(id));
    assert.equal(await attribution.analyzeCommits({}, context(cwd, [appFix])), 'patch', id);
    assert.equal(await attribution.analyzeCommits({}, context(cwd, [pluginFeat])), 'minor', id);
    assert.equal(await attribution.analyzeCommits({}, context(cwd, [both])), 'patch', id);
    assert.equal(targets.filter((entry) => classify(entry, [app, pluginPath]).owned).length, 1);
    const notes = await attribution.generateNotes({}, context(cwd, [appFix, pluginFeat, both]));
    assert.match(notes, /app fix/);
    assert.match(notes, /plugin feature/);
    assert.equal((notes.match(/both sides/g) || []).length, 1);
  }));
  await Promise.all([['group-msm', 'tools/apps/msm/core/index.js'],
    ['group-tags', 'tools/apps/tags/taxonomy.js']].map(async ([id, path]) => {
    const sharedChore = commit({ [path]: 'a' }, 'chore: group runtime');
    assert.equal(await createAttributionPlugin(target(id)).analyzeCommits({}, context(cwd, [sharedChore])), 'patch');
  }));
  const proxy = commit({
    'tools/apps/workfront/cors/worker.js': 'a',
    'tools/apps/workfront/adobeio/actions/proxy/index.js': 'a',
  }, 'feat: proxy examples');
  assert.equal(await createAttributionPlugin(target('app-workfront')).analyzeCommits({}, context(cwd, [proxy])), null);
});

test('first release is 1.0.0 baseline even without qualifying commits', async (t) => {
  const { cwd, commit } = fixture(t);
  const unrelated = commit({ 'other.txt': 'x' }, 'chore: unrelated');
  const plugin = createAttributionPlugin(target('group-msm'));
  const ctx = context(cwd, [unrelated], {});
  assert.equal(await plugin.analyzeCommits({}, ctx), 'patch');
  const notes = await plugin.generateNotes({}, ctx);
  assert.match(notes, /Initial 1\.0\.0 baseline/);
  assert.match(notes, /source snapshot/);
  assert.doesNotMatch(notes, /unrelated/);
});

test('release engine uses only GitHub and detects incomplete or inconsistent releases', () => {
  const opts = releaseOptions(target('group-msm'), 'owner/repo');
  assert.equal(opts.tagFormat, ['release/group-msm/v$', '{version}'].join(''));
  assert.deepEqual(opts.branches, ['main']);
  assert.equal(opts.plugins[1][0], '@semantic-release/github');
  assert.equal(opts.plugins[1][1].successCommentCondition, false);
  assert.equal(opts.plugins[1][1].failCommentCondition, false);
  const tag = 'release/group-msm/v1.0.0';
  assert.throws(() => validateReleaseState([tag], [tag], []), /Recreate each release.*Do not move or delete tags/);
  assert.throws(() => validateReleaseState([tag], [tag], [{ tag_name: tag, draft: true }]), /without published/);
  assert.throws(() => validateReleaseState([tag], [], [{ tag_name: tag }]), /fresh full-history checkout/);
  assert.doesNotThrow(() => validateReleaseState([tag], [tag], [{ tag_name: tag }]));
});

test('release detects remote main advancing during a run', async () => {
  const fetcher = async () => ({ ok: true, json: async () => ({ object: { sha: 'new-head' } }) });
  await verifyMainHead('https://api.example/repos/a/b', 'token', 'new-head', fetcher);
  await assert.rejects(verifyMainHead('https://api.example/repos/a/b', 'token', 'old-head', fetcher), /Remote main changed/);
});

test('GitHub API pagination and failures are explicit', async () => {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    return { ok: true, json: async () => (calls.length === 1 ? Array(100).fill({}) : [{ name: 'last' }]) };
  };
  assert.equal((await githubPages('https://api.example/tags', 'token', fetcher)).length, 101);
  assert.match(calls[1], /page=2/);
  await assert.rejects(githubPages('https://api.example/tags', 'token', async () => ({ ok: false, status: 403 })), /403/);
});
