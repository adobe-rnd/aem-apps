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
// The storage switch: the only module that knows the backend of a site (`isHlx6`). It gives the
// core the schema repository of that backend.
import { createDaSource } from './da-source.js';
import { createSchemaRepository } from './schemas.js';
import { createSourceBus } from './source-bus.js';
import { createDaAdmin } from './legacy/da-admin.js';
import { htmlFormat } from './legacy/schema-html.js';

// When the AEM admin ping fails (other than 404), nothing is read or written for the site.
export const STORAGE_UNKNOWN = Object.freeze({
  error: 'The storage of this site is not known. Try again later. Your changes are not saved.',
  storageUnknown: true,
});

export function createStorage(sdk, api) {
  const backend = (location, format) => ({
    location, schemas: createSchemaRepository(createDaSource(api.request, location), format),
  });
  // The Helix 6 backend keeps the `.html` schema documents until it stores JSON.
  const helix6 = backend(createSourceBus(), htmlFormat);
  const legacy = backend(createDaAdmin(sdk), htmlFormat);

  // Rejects when the site's backend is unknown (see `isHlx6`).
  const backendOf = async ({ org, site }) => (await api.isHlx6({ org, site }) ? helix6 : legacy);

  // Runs `operation` of the site's repository; nothing runs where the backend is unknown.
  const routed = (operation, failed = {}) => async (args) => {
    let site;
    try {
      site = await backendOf(args);
    } catch {
      return { ...failed, ...STORAGE_UNKNOWN };
    }
    return site.schemas[operation](args);
  };

  // The DA config docs of a site, org first. Rejects when the site's backend is unknown.
  const configUrls = async (site) => (await backendOf(site)).location.configUrls(site);

  return {
    list: routed('list'),
    read: routed('read'),
    save: routed('save', { ok: false }),
    remove: routed('remove', { ok: false }),
    configUrls,
  };
}
