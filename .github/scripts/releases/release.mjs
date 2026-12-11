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
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import semanticRelease from 'semantic-release';
import { targets } from './targets.mjs';
import { createAttributionPlugin } from './attribution.mjs';

export function releaseOptions(target, repository) {
  return {
    branches: ['main'],
    repositoryUrl: `https://github.com/${repository}.git`,
    tagFormat: `release/${target.id}/v${'${version}'}`,
    plugins: [createAttributionPlugin(target), ['@semantic-release/github', {
      successCommentCondition: false,
      failCommentCondition: false,
    }]],
  };
}

export async function githubPages(url, token, fetcher = fetch) {
  const results = [];
  for (let page = 1; ; page += 1) {
    const response = await fetcher(`${url}?per_page=100&page=${page}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
      },
    });
    if (!response.ok) throw new Error(`GitHub API ${response.status}: ${url}`);
    const items = await response.json();
    if (!Array.isArray(items)) throw new Error(`Unexpected GitHub API response: ${url}`);
    results.push(...items);
    if (items.length < 100) return results;
  }
}

export function validateReleaseState(remoteTags, localTags, releases) {
  const relevant = (tag) => targets.some(({ id }) => {
    const prefix = `release/${id}/v`;
    return tag.startsWith(prefix) && /^\d+\.\d+\.\d+$/.test(tag.slice(prefix.length));
  });
  const remote = remoteTags.filter(relevant);
  const local = localTags.filter(relevant);
  const published = new Set(releases.filter((release) => !release.draft).map((release) => release.tag_name));
  const missing = remote.filter((tag) => !published.has(tag));
  if (missing.length) {
    throw new Error(`Tags without published GitHub releases: ${missing.join(', ')}. Recreate each release for its existing tag with accurate notes (for v1.0.0, identify it as the initial source snapshot), then retry. Do not move or delete tags.`);
  }
  const remoteSet = new Set(remote);
  const localSet = new Set(local);
  const mismatch = [...remote.filter((tag) => !localSet.has(tag)), ...local.filter((tag) => !remoteSet.has(tag))];
  if (mismatch.length) throw new Error(`Local and GitHub release tags differ: ${mismatch.join(', ')}. Use a fresh full-history checkout with all tags before retrying.`);
}

export async function verifyMainHead(api, token, head, fetcher = fetch) {
  const response = await fetcher(`${api}/git/ref/heads/main`, {
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub API ${response.status}: main branch`);
  const data = await response.json();
  if (data.object?.sha !== head) {
    throw new Error('Remote main changed during release. Retry from a fresh checkout.');
  }
}

export async function runReleases({ cwd = process.cwd(), env = process.env, fetcher = fetch } = {}) {
  const repository = env.GITHUB_REPOSITORY;
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository) || !token) {
    throw new Error('GITHUB_REPOSITORY and GH_TOKEN or GITHUB_TOKEN are required.');
  }
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  if (git('rev-parse', '--is-shallow-repository') !== 'false') {
    throw new Error('A full-history checkout is required.');
  }
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'refs/remotes/origin/main')) {
    throw new Error('HEAD must match the fetched origin/main before releasing.');
  }
  const api = `${env.GITHUB_API_URL || 'https://api.github.com'}/repos/${repository}`;
  const [tags, releases] = await Promise.all([
    githubPages(`${api}/tags`, token, fetcher),
    githubPages(`${api}/releases`, token, fetcher),
  ]);
  validateReleaseState(tags.map(({ name }) => name), git('tag', '--list').split('\n'), releases);
  const head = git('rev-parse', 'HEAD');
  await verifyMainHead(api, token, head, fetcher);
  for (const target of targets) {
    await semanticRelease(releaseOptions(target, repository), { cwd, env });
    await verifyMainHead(api, token, head, fetcher);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runReleasesGuard();
}

function runReleasesGuard() {
  runReleases().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
