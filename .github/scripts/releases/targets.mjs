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
const apps = ['findreplace-pro', 'publish-requests-setup', 'schema-editor'];
const plugins = [
  'anchor-links', 'cug', 'developer', 'fragments', 'media-library', 'snapshots',
];

export const targets = [
  ...apps.map((name) => ({ id: `app-${name}`, paths: [`tools/apps/${name}/`] })),
  ...plugins.map((name) => ({ id: `plugin-${name}`, paths: [`tools/plugins/${name}/`] })),
  {
    id: 'app-workfront',
    paths: ['tools/apps/workfront/'],
    exclude: ['tools/apps/workfront/cors/', 'tools/apps/workfront/adobeio/'],
  },
  { id: 'group-msm', paths: ['tools/apps/msm/', 'tools/plugins/msm/'] },
  { id: 'group-tags', paths: ['tools/apps/tags/', 'tools/plugins/tags/'] },
  {
    id: 'group-request-publish',
    paths: ['tools/apps/publish-requests-inbox/', 'tools/plugins/request-for-publish/'],
  },
  {
    id: 'group-request-publish-v2',
    paths: ['tools/apps/publish-requests-inbox-v2/', 'tools/plugins/request-for-publish-v2/'],
  },
];

const requests = ['group-request-publish', 'group-request-publish-v2'];

export const shared = [
  { path: 'tools/shared/hlx6.js', consumers: [...requests, 'app-publish-requests-setup', 'plugin-fragments'] },
  { path: 'tools/shared/da-folder.js', consumers: requests },
  {
    path: 'tools/deps/lit/dist/index.js',
    consumers: ['group-msm', ...requests, 'app-publish-requests-setup', 'app-schema-editor', 'app-workfront',
      'group-tags', 'plugin-developer', 'plugin-snapshots'],
  },
  {
    path: 'tools/deps/rum.js',
    consumers: ['group-msm', ...requests, 'app-publish-requests-setup', 'app-schema-editor',
      'plugin-snapshots'],
  },
  { path: 'tools/deps/da-sc-sdk/dist/index.js', consumers: ['app-schema-editor'] },
  { path: 'tools/apps/tags/taxonomy.js', consumers: ['group-tags'] },
  { path: 'tools/apps/msm/core/', consumers: ['group-msm'] },
];

export function matchesPath(path, pattern) {
  return pattern.endsWith('/') ? path.startsWith(pattern) : path === pattern;
}

export function classify(target, paths) {
  const owned = paths.some((path) => target.paths.some((pattern) => matchesPath(path, pattern))
    && !(target.exclude || []).some((pattern) => matchesPath(path, pattern)));
  const dependency = paths.some((path) => shared.some((entry) => entry.consumers.includes(target.id)
    && matchesPath(path, entry.path)));
  return { owned, dependency };
}
