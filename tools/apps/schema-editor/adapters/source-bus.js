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
// The Helix 6 backend: the source bus and the editor config of api.aem.live.
import { AEM_API } from './hosts.js';

// The source bus lists `{ name, content-type, last-modified }`, with folders as `name/`.
function toItem({ name: fileName, 'content-type': type, 'last-modified': modified }, folder) {
  const isFolder = fileName.endsWith('/') || type === 'application/folder';
  const name = fileName.replace(/\/$/, '');
  const path = `${folder}/${name}`;
  const dot = name.lastIndexOf('.');
  const item = isFolder || dot <= 0
    ? { name, path }
    : { name: name.slice(0, dot), ext: name.slice(dot + 1), path };
  const lastModified = Date.parse(modified);
  return Number.isNaN(lastModified) ? item : { ...item, lastModified };
}

// eslint-disable-next-line import/prefer-default-export
export function createSourceBus() {
  // The URLs that read, write and list an absolute path, `/{org}/{site}/...`.
  function locate(path) {
    const [, org, site, ...parts] = path.split('/').map(encodeURIComponent);
    const sitePath = parts.length ? `/${parts.join('/')}` : '';
    const base = `${AEM_API}/${org}/sites/${site}`;
    return { source: `${base}/source${sitePath}`, list: `${base}/source${sitePath}/` };
  }

  // Hidden entries are not content.
  const items = (page, folder) => page
    .filter(({ name }) => name && !name.startsWith('.'))
    .map((item) => toItem(item, folder));

  // The source bus takes the document itself.
  const upload = (text, type) => ({ method: 'POST', headers: { 'Content-Type': type }, body: text });

  // A Helix 6 site keeps its DA config in the editor config.
  const configUrls = ({ org, site }) => [
    `${AEM_API}/${encodeURIComponent(org)}/sites/${encodeURIComponent(site)}/config/editor/da.json`,
  ];

  return {
    locate, items, upload, configUrls,
  };
}
