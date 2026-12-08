# GraphQL core

The business logic of the [GraphQL endpoints app](../README.md): endpoint
rules, schema loading, SDL generation, and saving and deleting endpoints. It
has no app, DOM or DA imports, so other code can reuse it. For example, the
schema editor could save the affected endpoints after schemas change, and the
GraphQL engine or a script could do the same.

## Contents

| Module | Use it for | Needs |
| --- | --- | --- |
| `operations.js` | `createGraphqlCore`: list, load, save and delete endpoints | a store |
| `sdl.js` | `buildSdl`, `generateSdl`: JSON Schemas → Content AI SDL | graphql-js |
| `naming.js` | GraphQL type and field names for schema ids and keys | nothing |
| `limits.js` | checking an SDL against Content AI's limits (used by `sdl.js`) | graphql-js |
| `endpoint.js` | endpoint names and URLs, the endpoint file formats | nothing |
| `schemas.js` | parsing schema documents and document schemas, validity and readable issues | nothing |
| `codeblock.js` | reading and writing the code blocks of DA documents | nothing |

Everything except `createGraphqlCore` is a pure function. `sdl.js` and
`limits.js` import graphql-js from `tools/deps/graphql/`; `operations.js`
loads it only when it generates SDL.

## Quick start

```js
import { createGraphqlCore } from './core/operations.js';

const core = createGraphqlCore({ store, loadValidator });

// Create or replace the "shop" endpoint, its SDL built from both schemas:
const result = await core.saveEndpoint({
  org, site, config: { name: 'shop', schemas: ['product', 'category'] },
});
if (result.error) {
  console.warn(result.code, result.error);
} else {
  result.warnings.forEach(({ schemaId, message }) => console.warn(schemaId, message));
}
```

`createGraphqlCore({ store, loadValidator?, now? })` takes:

- `store`: how the core reads and writes DA content; see [Store](#store).
- `loadValidator`: resolves to `validate(schema)`, which returns
  `{ valid, schemaIssues }`, such as da-sc-sdk's `validateSchema`. Without
  one, every schema that parses as JSON is valid. If it fails to load,
  `loadSchemas` and `saveEndpoint` fail with `load-failed`.
- `now`: returns the `Date` written as `generatedAt`. It defaults to the
  current time; tests pass a fixed one.

The core keeps no state between calls: each call reads what it needs through
the store, so it always works on what is stored.

## Store

A store is the one thing a new caller has to write. It has six methods,
which take an absolute DA `path` such as `/{org}/{site}/.da/forms/schemas`,
and an optional seventh:

| Method | Success |
| --- | --- |
| `list({ path })` | `{ items: [{ name, ext?, path }], permissions? }` |
| `read({ path })` | `{ text }` |
| `write({ path, text })` | `{ ok: true }` |
| `remove({ path })` | `{ ok: true }` |
| `publish({ path })` | `{ ok: true }` |
| `unpublish({ path })` | `{ ok: true }` |
| `siteFormat({ org, site })` (optional) | `'json'` or `'html'` |

- Methods resolve and never throw. A failure is `{ error, status }`, with the
  HTTP status when there is one.
- `list` returns every item, across all pages. `name` has no extension,
  folders have no `ext`, and `path` is what `read` accepts. A missing folder
  lists as empty or fails with `404`.
- `read` of a missing document fails with status `404`; that is how the core
  tells a missing endpoint from an unreadable one.
- `write` creates or replaces the document, HTML or, for a `.json` path,
  JSON, creating its folders.
  `remove` of a missing document may fail with `404`; the core ignores it.
- `publish` previews, then publishes, the document on the site's AEM
  delivery. A missing document fails with `404`.
- `unpublish` removes the document from live, then from preview. A document
  in neither fails with `404`.
- `permissions` are the actions allowed on the site folder, such as `read`
  and `write`. Without them the site counts as writable.
- `siteFormat` tells how the site stores its schemas and endpoints, as the
  schema editor does: `'json'` on Helix 6 sites, whose schemas are
  `{id}.json` document schemas and whose endpoints are `endpoint.json`
  files, else `'html'`, codeblock documents. Without it, or for any other
  value, the format is `'html'`. Only schemas of the site's format are
  listed, and only endpoints of its format are read and written.

Existing stores:

| Store | Backed by | Runs in |
| --- | --- | --- |
| [`adapters/da-source.js`](../adapters/da-source.js) | DA's admin API and the AEM source bus, through the DA SDK's fetch | a signed-in browser in the da.live shell |
| [`memory-store.js`](../../../../test/tools/apps/graphql/core/helpers/memory-store.js) | a `Map`, with injectable failures | tests |

For a script, a store over DA's admin API takes a few lines. This sketch
covers DA sites only, so it has no `siteFormat`; hlx6 sites use a
different API.

```js
const ADMIN = 'https://admin.da.live';
const HLX = 'https://admin.hlx.page';

export function createDaAdminStore({ token }) {
  const request = (url, { headers, ...opts } = {}) => fetch(url, {
    ...opts, headers: { ...headers, authorization: `Bearer ${token}` },
  }).catch(() => undefined);
  const failure = (resp) => ({ error: 'Request failed.', status: resp?.status });
  const done = (resp) => (resp?.ok ? { ok: true } : failure(resp));

  async function listAll({ path, continuationToken, items = [] }) {
    const headers = continuationToken ? { 'da-continuation-token': continuationToken } : {};
    const resp = await request(`${ADMIN}/list${path}`, { headers });
    const page = resp?.ok ? await resp.json().catch(() => undefined) : undefined;
    if (!Array.isArray(page)) return failure(resp);
    const next = resp.headers.get('da-continuation-token');
    const all = [...items, ...page];
    return next ? listAll({ path, continuationToken: next, items: all }) : { items: all };
  }

  async function read({ path }) {
    const resp = await request(`${ADMIN}/source${path}`);
    const text = resp?.ok ? await resp.text().catch(() => undefined) : undefined;
    return text === undefined ? failure(resp) : { text };
  }

  function write({ path, text }) {
    const body = new FormData();
    body.append('data', new Blob([text], { type: 'text/html' }));
    return request(`${ADMIN}/source${path}`, { method: 'POST', body }).then(done);
  }

  const remove = ({ path }) => request(`${ADMIN}/source${path}`, { method: 'DELETE' }).then(done);

  const aem = (api, path, method) => {
    const [, org, site, ...rest] = path.replace(/\.html$/, '').split('/');
    return request(`${HLX}/${api}/${org}/${site}/main/${rest.join('/')}`, { method }).then(done);
  };

  async function publish({ path }) {
    const previewed = await aem('preview', path, 'POST');
    return previewed.error ? previewed : aem('live', path, 'POST');
  }

  async function unpublish({ path }) {
    const unpublished = await aem('live', path, 'DELETE');
    if (unpublished.error && unpublished.status !== 404) return unpublished;
    return aem('preview', path, 'DELETE');
  }

  const list = ({ path }) => listAll({ path });

  return { list, read, write, remove, publish, unpublish };
}
```

## Operations

| Operation | Result |
| --- | --- |
| `listEndpoints({ org, site })` | `{ endpoints, found, canWrite }` |
| `loadSchemas({ org, site })` | `{ schemas: [{ id, status, schema?, valid, issues }] }` |
| `loadEndpoint({ org, site, name })` | `{ config }` |
| `saveEndpoint({ org, site, config })` | `{ config, sdl, warnings, schemas }` |
| `deleteEndpoint({ org, site, name })` | `{ ok: true }` |

- The verb says what reaches the store: `save*` and `delete*` write, while
  `list*` and `load*` only read. No operation changes something in
  memory only; for an SDL that isn't saved, call `buildSdl` from `sdl.js`.
- Failures return `{ code, error, status? }`; see [Failures](#failures).
- `listEndpoints` returns the sorted endpoint names. `found` is false for a
  site with no content, since DA lists a missing site as empty; `canWrite`
  comes from the store's `permissions`.
- `saveEndpoint` is the only writer, so an endpoint's config and SDL always
  match. It creates or replaces the endpoint: it validates the config,
  generates the SDL, writes both as one file in the site's format (code
  blocks of `endpoint.html`, or `endpoint.json` on Helix 6), then publishes
  it so the engine serves it. Nothing is written if generation
  fails. If publishing fails, the document stays written and `saveEndpoint`
  returns `publish-failed`; saving again retries. To avoid replacing an
  endpoint, check `listEndpoints` first. Once the schemas are loaded, the
  result, failed or not, has them as `schemas` (as `loadSchemas` returns
  them), so a caller needn't load them again.
- `deleteEndpoint` unpublishes the endpoint so the engine stops serving it,
  then removes its document; a missing or unpublished endpoint counts as
  deleted. If unpublishing fails, nothing is removed and it returns
  `unpublish-failed`; deleting again retries. It then removes the endpoint
  folder, ignoring any failure.
- A missing endpoints or schemas folder counts as empty; any other listing
  failure returns `load-failed`.

The documents the core reads and writes are described in the app's
[storage contract](../README.md#storage-contract).

## Failures

`code` is stable, so callers can branch on it. `error` is a user-facing
English sentence that callers can show, but its wording may change. `status`
is the store's HTTP status, when there is one.

| `code` | Meaning |
| --- | --- |
| `not-found` | The endpoint doesn't exist (`status` 404). |
| `invalid-config` | The config's name or schema selection is invalid, or the stored config isn't valid JSON. |
| `generation-failed` | The SDL couldn't be generated; nothing was written. |
| `load-failed` | The store couldn't list or read a document. |
| `save-failed` | The store couldn't write a document. |
| `delete-failed` | The store couldn't remove a document. |
| `publish-failed` | The endpoint was written, but the store couldn't publish it. |
| `unpublish-failed` | The store couldn't unpublish the endpoint; nothing was removed. |

`generation-failed` adds `errors` and `warnings`, each
`{ schemaId, pointer, message }`.

## Keeping the SDL up to date

An endpoint's SDL is generated from all of its `config.schemas` at once,
and changes only when the endpoint is saved:

| When | Call |
| --- | --- |
| An endpoint's schema selection changed | `saveEndpoint({ org, site, config })` |
| Schemas were created, changed or deleted | `loadEndpoint`, then `saveEndpoint` with its `config`, for each endpoint that selects one of them |
| An endpoint needs a fresh SDL, e.g. after a core update | `loadEndpoint`, then `saveEndpoint` with its `config` |

For example, after the `product` schema changed:

```js
const { endpoints } = await core.listEndpoints({ org, site });
const loaded = await Promise.all(endpoints.map((name) => core.loadEndpoint({ org, site, name })));
const affected = loaded.filter(({ config }) => config?.schemas.includes('product'));
const results = await Promise.all(affected.map(({ config }) => core.saveEndpoint({ org, site, config })));
```

- Missing (deleted) or invalid schemas are skipped with a warning; the other
  selected schemas still generate. They stay in the config until the
  endpoint is saved without them, so a restored schema is picked up again.
- The stored endpoint is kept, and `saveEndpoint` fails, when a selected
  schema can't be read, no selected schema is usable, or the SDL is invalid,
  for example because two schemas produce the same type.
- Each `saveEndpoint` loads the site's schemas, so the SDL is built from what
  is stored at that moment.
- A new schema affects an endpoint only after the endpoint selects it.

## Importing the core

Where the importing code runs decides how it can reach the core:

- **This repository**: import by path, as `adapters/index.js` does. Pages on
  aem.live load it from the same origin.
- **Node**: import from a checkout, as the tests do. Node 18+ has the `fetch`,
  `FormData` and `Blob` the store sketch uses.
- **Other origins**, such as da-nx's schema editor on da.live: not yet.
  aem.live sends no CORS headers for this repository, so a cross-origin
  `import()` fails. This needs CORS headers for `/tools/apps/graphql/core/`
  and `/tools/deps/graphql/`, or a shared home for the core.

A copy must keep `core/` and `tools/deps/graphql/` at the same relative
positions, because `sdl.js` and `limits.js` import
`../../../deps/graphql/dist/index.js`.

## Changing the core

- Import only core modules and `tools/deps/graphql/`, and use no browser- or
  Node-only APIs. ESLint enforces this for `core/**/*.js`.
- Report expected failures as `{ code, error, status? }` instead of throwing,
  reusing a [code](#failures) when one fits.
- Take one destructured object argument, so arguments can be added later.
- Other code relies on the operation names, arguments, results and failure
  codes; add to them rather than changing them.
- Cover changes in `test/tools/apps/graphql/core/` with the memory store.

## Limitations

- `unwrapCodeblocks` uses regular expressions rather than a DOM. It decodes
  numeric entities and `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;` and
  `&nbsp;` only.
- There is no locking: when two callers save the same endpoint, the last
  write wins.
- Schema renames aren't tracked. Endpoints keep the old id and skip it as
  missing until they are saved with the new one.
