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
import {
  createConfig, isValidEndpointName, parseConfig, serializeEndpoint, serializeEndpointJson,
  validateConfig,
} from './endpoint.js';
import { annotateSchemas, parseSchemaDocument, SCHEMA_FORMATS } from './schemas.js';
import { unwrapCodeblock, wrapCodeblocks } from './codeblock.js';

const sitePath = ({ org, site }) => `/${org}/${site}`;
const schemasPath = (args) => `${sitePath(args)}/.da/forms/schemas`;
const endpointsPath = (args) => `${sitePath(args)}/.da/graphql/endpoints`;
const endpointFolder = (args) => `${endpointsPath(args)}/${args.name}`;
const endpointPath = ({ format, ...args }) => `${endpointFolder(args)}/endpoint.${format}`;

// How each site format stores an endpoint: a codeblock document, or one JSON file.
const ENDPOINT_FILES = {
  html: {
    serialize: (endpoint) => wrapCodeblocks(serializeEndpoint(endpoint)),
    configText: (text) => unwrapCodeblock(text) ?? '',
  },
  json: { serialize: serializeEndpointJson, configText: (text) => text },
};

// Loaded on demand so listing endpoints never loads graphql-js.
const loadSdl = () => import('./sdl.js');

const endpointNames = (items) => items
  .filter((item) => !item.ext && isValidEndpointName(item.name))
  .map((item) => item.name)
  .sort();

// The core workflows over a store port; `loadValidator` and `now` are optional.
// eslint-disable-next-line import/prefer-default-export
export function createGraphqlCore({ store, loadValidator, now = () => new Date() }) {
  // A folder that doesn't exist yet has no items.
  async function listFolder(path) {
    const result = await store.list({ path });
    return result.status === 404 ? { items: [] } : result;
  }

  // The site's file format, of its schemas and endpoints. Stores without `siteFormat` keep
  // them as codeblock documents.
  async function siteFormat({ org, site }) {
    const format = await store.siteFormat?.({ org, site });
    return SCHEMA_FORMATS.includes(format) ? format : 'html';
  }

  // Only the site's format is listed, as the schema editor does.
  async function listSchemaFiles(args) {
    const [result, format] = await Promise.all([listFolder(schemasPath(args)), siteFormat(args)]);
    if (result.error) return result;
    return { items: result.items.filter((item) => item.ext === format), format };
  }

  async function loadEndpoint({ org, site, name }) {
    const format = await siteFormat({ org, site });
    const path = endpointPath({
      org, site, name, format,
    });
    const result = await store.read({ path });
    if (result.status === 404) {
      return { code: 'not-found', error: `Endpoint "${name}" was not found.`, status: 404 };
    }
    if (result.error) {
      return { code: 'load-failed', error: `Could not load endpoint "${name}".`, status: result.status };
    }
    const parsed = parseConfig({ text: ENDPOINT_FILES[format].configText(result.text), name });
    return parsed.error ? { code: 'invalid-config', ...parsed } : parsed;
  }

  // Only endpoints whose file opens are listed: a folder without a readable, valid endpoint
  // file of the site's format (e.g. one saved in an older format) can't be opened, so it isn't
  // shown.
  async function openableEndpoints({ org, site, names }) {
    const loaded = await Promise.all(names.map((name) => loadEndpoint({ org, site, name })));
    return names.filter((name, i) => !loaded[i].code);
  }

  // DA lists a missing site as empty and hlx6 lists no dot folders, so any content means found.
  // Without `permissions` the site is writable.
  async function listEndpoints({ org, site }) {
    const listed = await Promise.all([
      store.list({ path: sitePath({ org, site }) }),
      listFolder(endpointsPath({ org, site })),
      listSchemaFiles({ org, site }),
    ]);
    const failed = listed.find(({ error }) => error);
    if (failed) return { code: 'load-failed', error: `Could not load ${org}/${site}.`, status: failed.status };
    const [siteList, endpointList, schemaList] = listed;
    const names = endpointNames(endpointList.items);
    const found = [siteList.items, names, schemaList.items].some((items) => items.length > 0);
    const { permissions } = siteList;
    const endpoints = await openableEndpoints({ org, site, names });
    return { endpoints, found, canWrite: found && (!permissions || permissions.includes('write')) };
  }

  // Without a validator, every schema that parses counts as valid.
  async function loadValidate() {
    try {
      return { validate: await loadValidator?.() };
    } catch {
      return { code: 'load-failed', error: 'Could not load the schema validator.' };
    }
  }

  async function loadSchemas({ org, site }) {
    const [files, validator] = await Promise.all([listSchemaFiles({ org, site }), loadValidate()]);
    if (files.error) {
      return {
        code: 'load-failed', error: `Could not load the schemas of ${org}/${site}.`, status: files.status,
      };
    }
    if (validator.error) return validator;
    const schemas = await Promise.all(files.items.map(async ({ name: id, path }) => {
      const result = await store.read({ path });
      if (result.error) return { id, status: 'load-failed' };
      return parseSchemaDocument({ id, text: result.text, format: files.format });
    }));
    schemas.sort((a, b) => a.id.localeCompare(b.id));
    return { schemas: annotateSchemas({ schemas, validate: validator.validate }) };
  }

  async function generateEndpointSdl({ org, site, config }) {
    const invalid = validateConfig(config);
    if (invalid) return { code: 'invalid-config', error: invalid };
    const [loaded, { buildSdl }] = await Promise.all([loadSchemas({ org, site }), loadSdl()]);
    if (loaded.error) return loaded;
    const { schemas } = loaded;
    const { sdl, warnings, errors } = buildSdl({ schemaIds: config.schemas, schemas });
    if (errors.length) {
      return {
        code: 'generation-failed',
        error: 'The GraphQL schema could not be generated.',
        errors,
        warnings,
        schemas,
      };
    }
    return { sdl, warnings, schemas };
  }

  // The only way an endpoint is written: its config and SDL are one file, code blocks of a
  // document on DA sites or one JSON file on Helix 6 sites, published so the engine serves
  // it. Missing or invalid schemas are skipped with warnings.
  // If a schema can't be read or none is usable, nothing is written. Once they are loaded, the
  // result has the `schemas` the SDL was generated from, saved or not.
  async function saveEndpoint({ org, site, config: draft }) {
    const config = createConfig(draft);
    const generated = await generateEndpointSdl({ org, site, config });
    if (generated.error) return generated;
    const { sdl, warnings, schemas } = generated;
    const format = await siteFormat({ org, site });
    const generatedAt = now().toISOString();
    const text = ENDPOINT_FILES[format].serialize({ config, generatedAt, sdl });
    const path = endpointPath({
      org, site, name: config.name, format,
    });
    const result = await store.write({ path, text });
    if (result.error) {
      return {
        code: 'save-failed', error: 'Could not save the endpoint.', status: result.status, schemas,
      };
    }
    const published = await store.publish({ path });
    if (published.error) {
      return {
        code: 'publish-failed',
        error: 'The endpoint was saved but could not be published. Save again to retry.',
        status: published.status,
        schemas,
      };
    }
    return {
      config, sdl, warnings, schemas,
    };
  }

  // A missing endpoint counts as deleted.
  async function deleteEndpoint({ org, site, name }) {
    const path = endpointPath({
      org, site, name, format: await siteFormat({ org, site }),
    });
    // Unpublish first, so a failure keeps the document and a retry can still find it.
    const unpublished = await store.unpublish({ path });
    if (unpublished.error && unpublished.status !== 404) {
      return { code: 'unpublish-failed', error: `Could not unpublish endpoint "${name}". It was not deleted.`, status: unpublished.status };
    }
    const result = await store.remove({ path });
    if (result.error && result.status !== 404) {
      return { code: 'delete-failed', error: `Could not delete endpoint "${name}".`, status: result.status };
    }
    // Best effort: drop the now empty endpoint folder.
    await store.remove({ path: endpointFolder({ org, site, name }) });
    return { ok: true };
  }

  return {
    listEndpoints,
    loadSchemas,
    loadEndpoint,
    saveEndpoint,
    deleteEndpoint,
  };
}
