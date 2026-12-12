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
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync, mkdirSync, writeFileSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Writable } from 'node:stream';
import {
  Worker, isMainThread, parentPort, workerData,
} from 'node:worker_threads';
import semanticRelease from 'semantic-release';

Object.keys(process.env).filter((key) => key.startsWith('GIT_')).forEach((key) => { delete process.env[key]; });

const { createAttributionPlugin, commitPaths } = await import(
  new URL('../../.github/scripts/releases/attribution.mjs', import.meta.url)
);
const { targets, shared, classify } = await import(
  new URL('../../.github/scripts/releases/targets.mjs', import.meta.url)
);
const { githubPages, validateReleaseState, verifyMainHead } = await import(
  new URL('../../.github/scripts/releases/release.mjs', import.meta.url)
);

const target = (id) => targets.find((entry) => entry.id === id);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'release-fixture-'));
  const cwd = join(root, 'work');
  const remote = join(root, 'remote.git');
  mkdirSync(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Release Test');
  git('config', 'user.email', 'release-test@example.com');
  git('init', '--bare', remote);
  git('remote', 'add', 'origin', remote);
  function commit(path, contents, message) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), contents);
    git('add', path);
    git('-c', 'core.hooksPath=/dev/null', 'commit', '-m', message);
    return git('rev-parse', 'HEAD');
  }
  return {
    cwd, remote, git, commit,
  };
}

async function releaseInWorker(cwd, remote, id) {
  const sink = new Writable({ write(chunk, encoding, callback) { callback(); } });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GITHUB_')));
  return semanticRelease({
    branches: ['main'],
    repositoryUrl: pathToFileURL(remote).href,
    tagFormat: [`release/${id}/v$`, '{version}'].join(''),
    plugins: [createAttributionPlugin(target(id))],
    dryRun: true,
    ci: false,
  }, {
    cwd, env: { ...env, CI: 'false' }, stdout: sink, stderr: sink,
  });
}

function runRelease(cwd, remote, id) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { cwd, remote, id }, stdout: true, stderr: true,
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => { if (code) reject(new Error(`Release worker exited with code ${code}`)); });
  });
}

if (!isMainThread) {
  const result = await releaseInWorker(workerData.cwd, workerData.remote, workerData.id);
  parentPort.postMessage(result ? { nextRelease: result.nextRelease } : false);
} else {
  test('app and plugin pairs share one target and proxy examples are excluded', () => {
    const groups = {
      'group-msm': ['tools/apps/msm/a.js', 'tools/plugins/msm/a.js'],
      'group-tags': ['tools/apps/tags/a.js', 'tools/plugins/tags/a.js'],
      'group-request-publish': ['tools/apps/publish-requests-inbox/a.js', 'tools/plugins/request-for-publish/a.js'],
      'group-request-publish-v2': ['tools/apps/publish-requests-inbox-v2/a.js', 'tools/plugins/request-for-publish-v2/a.js'],
      'app-publish-requests-setup': ['tools/apps/publish-requests-setup/a.js'],
    };
    assert.equal(targets.length, 14);
    assert.equal(new Set(targets.map(({ id }) => id)).size, 14);
    Object.entries(groups).forEach(([id, paths]) => paths.forEach((path) => {
      const owners = targets.filter((entry) => classify(entry, [path]).owned)
        .map((entry) => entry.id);
      assert.deepEqual(owners, [id]);
    }));
    ['tools/apps/workfront/cors/worker.js', 'tools/apps/workfront/adobeio/actions/proxy/index.js'].forEach((path) => {
      assert.deepEqual(targets.filter((entry) => {
        const { owned, dependency } = classify(entry, [path]);
        return owned || dependency;
      }), []);
    });
  });

  test('shared runtime paths fan out only to mapped consumers', () => {
    const inventory = {
      'tools/shared/hlx6.js': ['group-request-publish', 'group-request-publish-v2', 'app-publish-requests-setup', 'plugin-fragments'],
      'tools/shared/da-folder.js': ['group-request-publish', 'group-request-publish-v2'],
      'tools/deps/lit/dist/index.js': ['group-msm', 'group-request-publish', 'group-request-publish-v2', 'app-publish-requests-setup', 'app-schema-editor', 'app-workfront', 'group-tags', 'plugin-developer', 'plugin-snapshots'],
      'tools/deps/rum.js': ['group-msm', 'group-request-publish', 'group-request-publish-v2', 'app-publish-requests-setup', 'app-schema-editor', 'plugin-snapshots'],
      'tools/deps/da-sc-sdk/dist/index.js': ['app-schema-editor'],
      'tools/apps/tags/taxonomy.js': ['group-tags'],
      'tools/apps/msm/core/': ['group-msm'],
    };
    assert.equal(shared.length, Object.keys(inventory).length);
    Object.entries(inventory).forEach(([path, consumers]) => {
      const example = path.endsWith('/') ? `${path}index.js` : path;
      const actual = targets.filter((entry) => classify(entry, [example]).dependency)
        .map(({ id }) => id).sort();
      assert.deepEqual(actual, consumers.sort());
    });
  });

  test('attribution handles root commits, renames into exclusions, and shared deletions', (t) => {
    const { cwd, git, commit } = fixture(t);
    const root = commit('tools/apps/workfront/app.js', 'initial', 'feat: initial');
    assert.deepEqual(commitPaths(cwd, root), ['tools/apps/workfront/app.js']);
    mkdirSync(join(cwd, 'tools/apps/workfront/cors'), { recursive: true });
    git('mv', 'tools/apps/workfront/app.js', 'tools/apps/workfront/cors/app.js');
    git('-c', 'core.hooksPath=/dev/null', 'commit', '-m', 'fix: move example');
    const moved = commitPaths(cwd, git('rev-parse', 'HEAD'));
    assert.equal(classify(target('app-workfront'), moved).owned, true);
    const sharedHash = commit('tools/shared/hlx6.js', 'shared', 'chore: add runtime');
    assert.equal(classify(target('plugin-fragments'), commitPaths(cwd, sharedHash)).dependency, true);
    git('rm', 'tools/shared/hlx6.js');
    git('-c', 'core.hooksPath=/dev/null', 'commit', '-m', 'chore: remove runtime');
    assert.equal(classify(target('plugin-fragments'), commitPaths(cwd, git('rev-parse', 'HEAD'))).dependency, true);
  });

  test('fixture ignores inherited Git repository paths', () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'));
    const output = execFileSync(process.execPath, [
      '--test', '--test-name-pattern=attribution handles root', fileURLToPath(import.meta.url),
    ], {
      env: { ...env, GIT_DIR: '/dev/null', GIT_INDEX_FILE: '/dev/null' },
      encoding: 'utf8',
    });
    assert.match(output, /attribution handles root/);
  });

  test('merge attribution excludes changes already on the first parent', (t) => {
    const { cwd, git, commit } = fixture(t);
    commit('initial.txt', 'initial', 'chore: initial');
    git('checkout', '-b', 'topic');
    commit('tools/apps/msm/app.js', 'topic', 'feat: update msm');
    git('checkout', 'main');
    commit('tools/shared/hlx6.js', 'main', 'fix: update shared runtime');
    git('-c', 'core.hooksPath=/dev/null', 'merge', '--no-ff', 'topic', '-m', 'Merge topic');
    const paths = commitPaths(cwd, git('rev-parse', 'HEAD'));
    assert.deepEqual(paths, ['tools/apps/msm/app.js']);
  });

  test('semantic-release applies shared patch floor despite skip markers, without unrelated bumps', async (t) => {
    const {
      cwd, remote, git, commit,
    } = fixture(t);
    commit('initial.txt', 'initial', 'chore: initial');
    git('push', 'origin', 'main');
    const baseline = await runRelease(cwd, remote, 'group-msm');
    assert.equal(baseline.nextRelease.version, '1.0.0');
    assert.match(baseline.nextRelease.notes, /Initial 1\.0\.0 baseline/);
    ['group-msm', 'group-tags', 'app-workfront'].forEach((id) => git('tag', `release/${id}/v1.0.0`));
    git('push', 'origin', '--tags');

    const sharedHash = commit('tools/deps/rum.js', 'updated', 'chore: refresh runtime [skip release]');
    commit('tools/apps/workfront/app.js', 'updated', 'feat: skipped own feature [release skip]');
    commit('tools/apps/tags/app.js', 'updated', 'feat: skipped tags feature [skip release]');
    commit('tools/apps/msm/app.js', 'skipped', 'feat: skipped msm feature [release skip]');
    assert.deepEqual(commitPaths(cwd, sharedHash), ['tools/deps/rum.js']);

    const msm = await runRelease(cwd, remote, 'group-msm');
    assert.equal(msm.nextRelease.version, '1.0.1');
    assert.match(msm.nextRelease.notes, /refresh runtime \[skip release\]/);
    assert.doesNotMatch(msm.nextRelease.notes, /skipped own feature|skipped tags feature|skipped msm feature/);
    assert.equal(await runRelease(cwd, remote, 'group-tags'), false);
    assert.equal(await runRelease(cwd, remote, 'app-workfront'), false);

    commit('tools/deps/rum.js', 'feature', 'feat: runtime feature [RELEASE SKIP]');
    const feature = await runRelease(cwd, remote, 'group-msm');
    assert.equal(feature.nextRelease.version, '1.1.0');
    assert.match(feature.nextRelease.notes, /runtime feature/);
    git('tag', 'release/group-msm/v1.1.0');
    git('push', 'origin', '--tags');
    commit('tools/apps/msm/app.js', 'fixed', 'fix: app correction');
    commit('tools/apps/workfront/app.js', 'feature', 'feat: unrelated feature');
    const fix = await runRelease(cwd, remote, 'group-msm');
    assert.equal(fix.nextRelease.version, '1.1.1');
    assert.match(fix.nextRelease.notes, /app correction/);
    assert.doesNotMatch(fix.nextRelease.notes, /unrelated feature/);
    commit('tools/apps/msm/app.js', 'breaking', 'feat!: incompatible app change');
    assert.equal((await runRelease(cwd, remote, 'group-msm')).nextRelease.version, '2.0.0');
  });

  test('GitHub API pagination collects every page and reports failures', async () => {
    const calls = [];
    const fetcher = async (url) => {
      calls.push(url);
      return { ok: true, json: async () => (calls.length === 1 ? Array(100).fill({}) : [{ name: 'last' }]) };
    };
    assert.equal((await githubPages('https://api.example/tags', 'token', fetcher)).length, 101);
    assert.match(calls[1], /page=2/);
    await assert.rejects(githubPages('https://api.example/tags', 'token', async () => ({ ok: false, status: 403 })), /403/);
  });

  test('recovery requires published releases and matching local tags', async () => {
    const tag = 'release/group-msm/v1.0.0';
    assert.throws(() => validateReleaseState([tag], [tag], []), /Recreate each release.*Do not move or delete tags/);
    assert.throws(() => validateReleaseState([tag], [tag], [{ tag_name: tag, draft: true }]), /without published/);
    assert.throws(() => validateReleaseState([tag], [], [{ tag_name: tag }]), /fresh full-history checkout/);
    assert.doesNotThrow(() => validateReleaseState([tag], [tag], [{ tag_name: tag }]));
    const fetcher = async () => ({ ok: true, json: async () => ({ object: { sha: 'new-head' } }) });
    await assert.rejects(verifyMainHead('https://api.example/repos/a/b', 'token', 'old-head', fetcher), /Remote main changed/);
  });
}
