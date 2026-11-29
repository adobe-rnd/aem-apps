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
import { createRum } from './rum.js'; // LEGACY(step 2): RUM of legacy use — see compatibility-and-retirement.md
import { jsonFormat } from './schema-json.js';
import { createSchemaRepository } from './schemas.js';
import { createSourceBus } from './source-bus.js';

const RUM_SOURCE = 'schema-editor'; // LEGACY(step 2): RUM of legacy use — see compatibility-and-retirement.md

// When the AEM admin ping fails (other than 404), nothing is read or written for the site.
// LEGACY(step 2): with no ping (step 1) and no migration check to load (step 2), no storage
// is unknown — see compatibility-and-retirement.md
export const STORAGE_UNKNOWN = Object.freeze({
  error: 'The storage of this site is not known. Try again later. Your changes are not saved.',
  storageUnknown: true,
});

// Dynamic imports, so that the switch still loads when the legacy code of a retirement step is
// deleted (`npm run test:no-legacy`, `npm run test:no-legacy-step1`).
// LEGACY(step 1): the adapter of the legacy backend. Until step 1, a failed load means the
// storage of a legacy site is not known — see compatibility-and-retirement.md
async function importLegacy() {
  const [{ createDaAdmin }, { htmlFormat }] = await Promise.all([
    import('./legacy/da-admin.js'),
    import('./legacy/schema-html.js'),
  ]);
  return { createDaAdmin, htmlFormat };
}

// LEGACY(step 2): the migration check of the Helix 6 backend. A deleted module means no check;
// any other failed load means the storage is not known, because without the check an `.html`
// schema isn't blocked — see compatibility-and-retirement.md
async function importMigrationCheck() {
  try {
    return await import('./legacy/migration-check.js');
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND') return {};
    throw error;
  }
}

/**
 * `rum` is `send(checkpoint, target)` (adapters/rum.js); one per page load. It tells when a
 * site uses the legacy backend, and when a Helix 6 site still has `.html` schemas.
 * `loadLegacy` gives the legacy backend modules and `loadMigrationCheck` the migration check
 * module (tests only).
 */
export function createStorage(sdk, api, {
  // LEGACY(step 2): RUM of legacy use — see compatibility-and-retirement.md
  rum = createRum(RUM_SOURCE),
  loadLegacy = importLegacy, // LEGACY(step 1): see compatibility-and-retirement.md
  loadMigrationCheck = importMigrationCheck, // LEGACY(step 2): see compatibility-and-retirement.md
} = {}) {
  const backend = (location, format, check) => {
    const source = createDaSource(api.request, location);
    return { location, schemas: createSchemaRepository(source, format, check?.(source)) };
  };

  // Each backend is made one time, so that the migration check keeps its marks.
  const helix6 = memoRetry(async () => {
    const { createMigrationCheck } = await loadMigrationCheck();
    return backend(createSourceBus(), jsonFormat, createMigrationCheck && ((source) => (
      createMigrationCheck({ source, rum })
    )));
  }, () => 'helix6');

  // LEGACY(step 1): the legacy backend — see compatibility-and-retirement.md
  const legacy = memoRetry(async () => {
    const { createDaAdmin, htmlFormat } = await loadLegacy();
    return backend(createDaAdmin(sdk), htmlFormat);
  }, () => 'legacy');

  // Rejects when the site's backend is unknown (see `isHlx6`) or its modules don't load.
  const backendOf = async ({ org, site }) => {
    // LEGACY(step 1): the ping; after step 1 every site is Helix 6 — see
    // compatibility-and-retirement.md
    const hlx6 = await api.isHlx6({ org, site });
    if (hlx6) return helix6();
    // LEGACY(step 1): the legacy branch and its RUM event — see compatibility-and-retirement.md
    const repository = await legacy();
    rum('sc-legacy-backend', `/${org}/${site}`);
    return repository;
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
