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
import { createRum } from './rum.js';
import { jsonFormat } from './schema-json.js';
import { createSchemaRepository } from './schemas.js';
import { createSourceBus } from './source-bus.js';
import { createDaAdmin } from './legacy/da-admin.js';
import { createMigrationCheck } from './legacy/migration-check.js';
import { htmlFormat } from './legacy/schema-html.js';

const RUM_SOURCE = 'schema-editor';

// When the AEM admin ping fails (other than 404), nothing is read or written for the site.
export const STORAGE_UNKNOWN = Object.freeze({
  error: 'The storage of this site is not known. Try again later. Your changes are not saved.',
  storageUnknown: true,
});

/**
 * `rum` is `send(checkpoint, target)` (adapters/rum.js); one per page load. It tells when a
 * site uses the legacy backend, and when a Helix 6 site still has `.html` schemas.
 */
export function createStorage(sdk, api, { rum = createRum(RUM_SOURCE) } = {}) {
  const backend = (location, format, check) => {
    const source = createDaSource(api.request, location);
    return { location, schemas: createSchemaRepository(source, format, check?.(source)) };
  };
  const helix6 = backend(createSourceBus(), jsonFormat, (source) => createMigrationCheck({
    source, rum,
  }));
  const legacy = backend(createDaAdmin(sdk), htmlFormat);

  // Rejects when the site's backend is unknown (see `isHlx6`).
  const backendOf = async ({ org, site }) => {
    if (await api.isHlx6({ org, site })) return helix6;
    rum('sc-legacy-backend', `/${org}/${site}`);
    return legacy;
  };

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
