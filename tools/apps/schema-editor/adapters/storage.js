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
import { memoRetry } from './memo.js';
import { createRum } from './rum.js';
import { jsonFormat } from './schema-json.js';
import { createSchemaRepository } from './schemas.js';
import { createSourceBus } from './source-bus.js';

const RUM_SOURCE = 'schema-editor';

// When the AEM admin ping fails (other than 404), nothing is read or written for the site.
export const STORAGE_UNKNOWN = Object.freeze({
  error: 'The storage of this site is not known. Try again later. Your changes are not saved.',
  storageUnknown: true,
});

// The legacy adapter and the Helix 6 migration check. A dynamic import, so that the switch still
// loads when the legacy folders are deleted (`npm run test:no-legacy`). Until the retirement, a
// failed load means the storage is not known: without the check, an `.html` schema isn't blocked.
async function importLegacy() {
  const [{ createDaAdmin }, { htmlFormat }, { createMigrationCheck }] = await Promise.all([
    import('./legacy/da-admin.js'),
    import('./legacy/schema-html.js'),
    import('./legacy/migration-check.js'),
  ]);
  return { createDaAdmin, htmlFormat, createMigrationCheck };
}

/**
 * `rum` is `send(checkpoint, target)` (adapters/rum.js); one per page load. It tells when a
 * site uses the legacy backend, and when a Helix 6 site still has `.html` schemas.
 * `loadLegacy` gives the legacy modules (tests only).
 */
export function createStorage(sdk, api, {
  rum = createRum(RUM_SOURCE), loadLegacy = importLegacy,
} = {}) {
  const backend = (location, format, check) => {
    const source = createDaSource(api.request, location);
    return { location, schemas: createSchemaRepository(source, format, check?.(source)) };
  };

  // Both backends, made one time, so that the migration check keeps its marks.
  const backends = memoRetry(async () => {
    const { createDaAdmin, htmlFormat, createMigrationCheck } = await loadLegacy();
    return {
      helix6: backend(createSourceBus(), jsonFormat, createMigrationCheck && ((source) => (
        createMigrationCheck({ source, rum })
      ))),
      legacy: createDaAdmin && backend(createDaAdmin(sdk), htmlFormat),
    };
  }, () => 'backends');

  // Rejects when the site's backend is unknown (see `isHlx6`) or the legacy modules don't load.
  const backendOf = async ({ org, site }) => {
    const hlx6 = await api.isHlx6({ org, site });
    const { helix6, legacy } = await backends();
    if (hlx6) return helix6;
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
    layout: routed('layout'),
    configUrls,
  };
}
