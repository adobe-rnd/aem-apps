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
const apps = [
  'findreplace-pro', 'msm', 'publish-requests-inbox', 'publish-requests-inbox-v2',
  'publish-requests-setup', 'schema-editor', 'tags', 'workfront',
];

const plugins = [
  'anchor-links', 'cug', 'developer', 'fragments', 'media-library', 'msm',
  'request-for-publish', 'request-for-publish-v2', 'snapshots', 'tags',
];

export const targets = [
  ...apps.map((name) => ({ id: `app-${name}`, path: `tools/apps/${name}/` })),
  ...plugins.map((name) => ({ id: `plugin-${name}`, path: `tools/plugins/${name}/` })),
  { id: 'proxy-workfront-cors', path: 'tools/apps/workfront/cors/' },
  { id: 'proxy-workfront-adobeio', path: 'tools/apps/workfront/adobeio/' },
];

const inboxes = ['app-publish-requests-inbox', 'app-publish-requests-inbox-v2'];
const requests = ['plugin-request-for-publish', 'plugin-request-for-publish-v2'];

export const shared = [
  { path: 'tools/shared/hlx6.js', consumers: [...inboxes, 'app-publish-requests-setup', 'plugin-fragments', ...requests] },
  { path: 'tools/shared/da-folder.js', consumers: [...inboxes, ...requests] },
  {
    path: 'tools/deps/lit/dist/index.js',
    consumers: ['app-msm', ...inboxes, 'app-publish-requests-setup', 'app-schema-editor', 'app-tags',
      'plugin-developer', 'plugin-msm', ...requests, 'plugin-snapshots'],
  },
  {
    path: 'tools/deps/rum.js',
    consumers: ['app-msm', ...inboxes, 'app-publish-requests-setup', 'app-schema-editor',
      ...requests, 'plugin-snapshots'],
  },
  { path: 'tools/deps/da-sc-sdk/dist/index.js', consumers: ['app-schema-editor'] },
  { path: 'tools/apps/tags/taxonomy.js', consumers: ['plugin-tags'] },
  { path: 'tools/apps/msm/core/', consumers: ['plugin-msm'] },
];

export function matchesPath(path, pattern) {
  return pattern.endsWith('/') ? path.startsWith(pattern) : path === pattern;
}

export function classify(target, paths) {
  const nested = targets.filter((other) => other.id !== target.id && other.path.startsWith(target.path));
  const owned = paths.some((path) => matchesPath(path, target.path)
    && !nested.some((other) => matchesPath(path, other.path)));
  const dependency = paths.some((path) => shared.some((entry) => entry.consumers.includes(target.id)
    && matchesPath(path, entry.path)));
  return { owned, dependency };
}
