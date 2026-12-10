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
//
// TODO: retire the legacy backend in two steps, then remove this note.
// Step 1, when every site is on Helix 6:
// - here: `STORAGE_UNKNOWN`, `importLegacy`, `loadLegacy`, `UPGRADE_OPT_OUT_FLAG`,
//   `withUpgradeOptOut`, the `legacy` backend, the ping in `backendOf`, and the imports of
//   `schemaKind` and `readFlags`;
// - da-api.js: `HLX_ADMIN`, `ping` and `isHlx6`;
// - da-source.js: the `html` media type;
// - ui/browse/browse.js: `storageUnknown`;
// - the ping tests in test/.../adapters/da-api.test.js and storage.test.js;
// - the files in `legacy/` folders whose header says `LEGACY(step 1)`.
// Step 2, when RUM shows no legacy use:
// - here: the `rum` option and the `sc-legacy-backend` checkpoint in `backendOf`;
// - rum.js: the two legacy checkpoints in its list;
// - the `legacy/` folders and test/no-legacy.js.
import { schemaKind } from '../core/model/document.js';
import { createDaSource } from './da-source.js';
import { readFlags } from './flags.js';
import { memoRetry } from './memo.js';
import { createRum } from './rum.js';
import { jsonFormat } from './schema-json.js';
import { createSchemaRepository } from './schemas.js';
import { createSourceBus } from './source-bus.js';

// When the AEM admin ping fails (other than 404), nothing is read or written for the site.
export const STORAGE_UNKNOWN = Object.freeze({
  error: 'The storage of this site is not known. Try again later. Your changes are not saved.',
  storageUnknown: true,
});

// A dynamic import, so that the switch still loads when the legacy code is deleted
// (`npm run test:no-legacy`, `npm run test:no-legacy-step1`). A failed load means the storage of a
// legacy site is not known.
async function importLegacy() {
  const [{ createDaAdmin }, { htmlFormat }] = await Promise.all([
    import('./legacy/da-admin.js'),
    import('./legacy/schema-html.js'),
  ]);
  return { createDaAdmin, htmlFormat };
}

// The upgrade opt-out of a legacy site; a Helix 6 site has only document schemas.
const UPGRADE_OPT_OUT_FLAG = 'sc.disableSchemaUpgrade';

/**
 * A legacy site's schemas, upgraded unless the `flags` sheet of its DA config sets
 * `sc.disableSchemaUpgrade` to `true`. Then its data schemas open, and new schemas and imports
 * are created, as data schemas; its document schemas stay document schemas. Where the config
 * can't be read (other than 404), nothing is upgraded, and it's read again next time. An opt-out
 * sends `sc-upgrade-disabled` (adapters/rum.js).
 */
function withUpgradeOptOut({ location, schemas }, request, rum) {
  const optedOut = async ({ org, site }) => {
    const flags = await readFlags(request, await location.configUrls({ org, site }));
    const out = flags[UPGRADE_OPT_OUT_FLAG]?.trim().toLowerCase() === 'true';
    if (out) rum('sc-upgrade-disabled', `/${org}/${site}`);
    return out;
  };
  const upgrades = ({ org, site }) => optedOut({ org, site }).then((out) => !out, () => false);

  async function read(args) {
    const [result, upgrade] = await Promise.all([schemas.read(args), upgrades(args)]);
    return upgrade ? result : { ...result, document: schemaKind(result.json) === 'document' };
  }

  async function layout(args) {
    const [result, upgrade] = await Promise.all([schemas.layout(args), upgrades(args)]);
    return upgrade ? result : { ...result, document: false };
  }

  return { location, schemas: { ...schemas, read, layout } };
}

/**
 * `rum` is `send(checkpoint, target)` (adapters/rum.js); one per page load. It tells when a
 * site uses the legacy backend or turns upgrades off. `loadLegacy` gives the legacy backend
 * modules (tests only).
 */
export function createStorage(sdk, api, {
  rum = createRum(),
  loadLegacy = importLegacy,
} = {}) {
  const createBackend = (location, format) => {
    const source = createDaSource(api.request, location);
    return { location, schemas: createSchemaRepository(source, format) };
  };

  // A Helix 6 site has only `.json` schemas; other files in the schemas folder are not schemas.
  const helix6 = createBackend(createSourceBus(), jsonFormat);

  const legacy = memoRetry(async () => {
    const { createDaAdmin, htmlFormat } = await loadLegacy();
    return withUpgradeOptOut(createBackend(createDaAdmin(sdk), htmlFormat), api.request, rum);
  }, () => 'legacy');

  // Rejects when the site's backend is unknown (see `isHlx6`) or its modules don't load.
  const backendOf = async ({ org, site }) => {
    const hlx6 = await api.isHlx6({ org, site });
    if (hlx6) return helix6;
    const backend = await legacy();
    rum('sc-legacy-backend', `/${org}/${site}`);
    return backend;
  };

  // Runs `operation` of the site's repository; nothing runs where the backend is unknown.
  const routed = (operation, failed = {}) => async (args) => {
    let backend;
    try {
      backend = await backendOf(args);
    } catch {
      return { ...failed, ...STORAGE_UNKNOWN };
    }
    return backend.schemas[operation](args);
  };

  // The DA config docs of a site, org first. Rejects when the site's backend is unknown.
  const configUrls = async (site) => (await backendOf(site)).location.configUrls(site);

  return {
    list: routed('list'),
    read: routed('read'),
    save: routed('save', { ok: false }),
    remove: routed('remove', { ok: false }),
    exists: routed('exists'),
    layout: routed('layout'),
    configUrls,
  };
}
