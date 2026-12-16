# Localization core

A standalone library that drives an AEM translation connector: load a connector bundle, list
languages, submit DA pages, poll status, fetch translations and write them back to DA. It is
built incrementally and will become its own package, so it imports nothing from outside this
folder and uses no DOM globals. It runs in browsers and Node.

The core is stateless. Every function takes and returns a plain `job` object and the caller
persists it. All I/O is injected.

## API

```js
import createLocalizationCore from './index.js';

const core = createLocalizationCore({
  fetch: daFetch,       // DA-authenticated fetch, admin.da.live and api.aem.live
  publicFetch,          // optional, default globalThis.fetch (connector.json, backend ping)
  importModule,         // optional, default (url) => import(url) (connector.js)
  importText,           // optional, (text) => module; default a data: URL import (checked or uncached connector.js)
  gateway,              // { egress({ connector, scope, request }) }
  DOMParser,            // passed to DNT
  merge,                // { applyCopy({ source, target, path }) => { html } }
  log,                  // optional { info, warn, error }
  daOrigin,             // optional, Helix 5 origin, default https://admin.da.live
  backend,              // optional 'helix5' | 'helix6' | (org, site) => backend; skips the ping
  sleep,                // optional (ms) => Promise, used for throttling and retries
  clock,                // optional { now() }, default Date.now
  callTimeoutMs,        // optional, default 30000
});

const { connector } = await core.loadConnector('https://example.com/connectors/vendor');
const { job } = await core.submit({
  connector, options, org, site, paths: ['/en/a.html'], sourceLang: 'en', targets: ['de'], title: 'T',
});
const { job: next, progress } = await core.status({ connector, options, job });
const { job: done, items } = await core.fetch({
  connector, options, job: next, lang: 'de',
});
await Promise.all(items.filter((i) => i.content).map((i) => core.write({
  org, site, path: i.path.replace('/en/', '/de/'), content: i.content, fileType: i.fileType,
})));
```

- `loadConnector(baseUrl)` → `{ connector }` or `{ error }`. `connector` is
  `{ id, version, manifest, baseUrl, module }`. With `importText`, connector.js is fetched
  through `publicFetch` and imported from its text instead of by URL.
- `loadGatewayConnector({ id, entry })` → `{ connector }` or `{ error }`. `entry` is one value
  of the gateway's `GET /connectors` list:
  - `{ version, integrity }` loads `https://cdn.jsdelivr.net/npm/@adobe/aem-translation-connector-{id}@{version}/dist/`.
    The manifest `integrity` and the sha384 of connector.js must both equal `integrity`, else
    `integrity-mismatch`. The checked bytes are imported through `importText`.
  - `{ version, url }` (da-msm dev mode) loads `{url}connector.json` and `{url}connector.js`
    with `cache: 'no-store'`, so a rebuild applies on the next load.
  - The manifest `id` must equal `id`, else `invalid-connector`. So must the entry shape.
- `languages({ connector, options, org, site })` → connector result or `{ error }`.
- `choices({ connector, options, submitOptions, scope, field, org, site })` →
  `{ items: [{ value, label }], incomplete? }` or `{ error }`. Lists the values of an option
  field marked `x-choices: true`; `scope` is `site` for `options` and `submit` for
  `submitOptions`. A connector without `choices` answers `unsupported-message`.
- `submit({ connector, options, org, site, paths, sourceLang, targets, title, dntConfig, submitOptions, dueDate, locations })`
  → `{ job }` or `{ error }`. Paths start with `/` and end in `.html` or `.json`. The items
  are split into batches of at most `capabilities.maxBatchItems` items and
  `capabilities.maxBatchBytes` bytes (the UTF-8 JSON array of the batch items, at most
  7 MB). Each batch is one connector
  `submit` call with its own `submissionKey` (`{job submissionKey}-{n}`) and no `state`.
  Batches are submitted in order. If one fails, the call returns `{ error, job }` with only
  the batches already submitted, or `{ error }` when none was. An item over the byte limit is
  `payload-too-large` before anything is sent.
  A batch `submit` that ends in `timeout` may still have reached the vendor. The core then
  calls the connector's `reconcile` with the batch `submissionKey`, `items` as `{ id, path }`,
  `targets`, and `submitOptions`. `{ state }` keeps the batch. `{ notFound: true }` submits
  it once more under the same key. If reconcile fails, is missing, or the second submit also
  times out, the batch is kept as `{ submissionKey, ids, unknown: true }` and submit stops
  with `{ error, job }`. Other submit errors are not reconciled.
- `job` is `{ connector, org, site, sourceLang, targets, submitOptions, locations,
  submissionKey, items, batches }`, and each batch is `{ submissionKey, ids, state, jobs }` or an unknown batch.
- `reconcile({ connector, options, job })` → `{ job, dropped? }` or `{ error, job }`.
  Reconciles every unknown batch: `{ state }` makes it a normal batch, and `notFound` removes
  it and its items from the job and lists its ids in `dropped`, so the caller can submit them
  again. On an error the batch stays unknown.
- `status({ connector, options, job })` → `{ job, items, progress, dropped? }` or
  `{ error, job }`. Reconciles unknown batches first, then polls every batch in order.
  `progress` is the item-weighted mean of the batch progress, and
  is left out when a batch reports none. On an error, `job` keeps the states of the batches
  polled before it.
- `cancel({ connector, options, job, lang })` → `{ job, dropped? }` or `{ error, job }`.
  Needs `capabilities.cancel: true`, else `unsupported-message`. Reconciles unknown batches
  first, then calls `cancel` on every batch in order, with `lang` to cancel one language.
  It stops at the first error; `job` keeps the states of the batches cancelled before it.
- `fetch({ connector, options, job, lang, ids })` →
  `{ job, items: [{ id, lang, path, fileType, content }] }` or `{ error, job }`. Only known batches
  that hold a requested id are called, each with its own ids. Download items
  (`{ url, contentType }`) are returned with `error` instead of `content`, and so are items
  whose `id` was not requested from that batch or whose `lang` differs from `lang`.
- `write({ org, site, path, content, fileType })` → `{ ok, written, status?, report? }` or
  `{ error }`. HTML is merged into the existing page through `merge.applyCopy`, and `report`
  is the merge report; when the merge has nothing to save (`html: null`, for example an
  unchanged page), nothing is written and `written` is `false`. JSON overwrites.

- `source` is the backend-aware DA client the core uses itself, so apps can read and write
  files through the same routing:
  - `source.read(org, site, path)` → `{ text }`, `{ text: null }` when the file is missing
    (404), or `{ error }`.
  - `source.write(org, site, path, content, fileType)` → `{ ok, status }` or `{ error }`.
    `fileType` is `html` or `json`.
  - `source.backend(org, site)` → `{ backend: 'helix5' | 'helix6' }` or `{ error }`.

### Gateway client

```js
import createLocalizationCore, { createGatewayClient } from './index.js';

const gateway = createGatewayClient({ fetch, baseUrl: 'https://da-msm.example/gateway', getToken });
const core = createLocalizationCore({ gateway, /* … */ });

// local gateway and unpublished connectors
const devGateway = createGatewayClient({
  fetch, baseUrl: 'http://localhost:8787/gateway', getToken, dev: true,
});
const devCore = createLocalizationCore({ gateway: devGateway, dev: true, /* … */ });
```

The client talks to the da-msm translation gateway. `baseUrl` includes `/gateway` and must be
https. With `dev: true` it may also be http on `localhost`, `127.0.0.1` or `[::1]`. Any other
URL throws at construction; `isGatewayUrl(url, { dev })` checks one first. The DA token goes
as `Authorization: Bearer` to the gateway. Every method returns a result and never
throws. A gateway error `{ error, message }` becomes `{ error: { code, message, status } }`.
An answer without the expected shape is `gateway-error`.

The core's `dev: true` allows gateway `url` entries (bundles outside jsDelivr, without an
integrity check) and reads the allow list on every load. Without it, a `url` entry is
`dev-only`.

- `egress({ connector, scope, request })` → the vendor response `{ status, headers, body,
  bodyEncoding? }`. It posts to `/egress` without credentials: the gateway adds them from its
  own store. An unreachable gateway is `vendor-error`, because the result goes to the connector.
- `connectors()` → `{ connectors: { [id]: { version, integrity } | { version, url } } }`, read
  with `cache: 'no-store'` (the gateway sends `max-age=300`).
- `storeCredential({ org, site, connector, field, value, replaces? })` → `{ id }`. The caller
  writes `{ connector, field, id }` to the `credentials` sheet of
  `/.da/loc/config/translation.json`.
- `deleteCredential({ org, site, id })` → `{ ok: true }`.
- `credentialHealth({ org, site })` → `{ connectors: { [id]: { [field]: { status } } }, use? }`,
  where `status` is `set`, `not-set` or `invalid`.

The other methods report an unreachable gateway as `gateway-unreachable`. Credential ids belong
to one gateway's store: an id stored through dev reads as `invalid` through preview or prod.

### Backends

Helix 5 (legacy) sites use `{daOrigin}/source/{org}/{site}{path}`: GET reads, PUT writes a
multipart form with the file in the `data` field. Helix 6 sites use the Source Bus at
`https://api.aem.live/{org}/sites/{site}/source{path}`: GET reads, POST writes the raw body
with `Content-Type: text/html` or `application/json`. The same bearer token works for both,
through the injected `fetch`.

The backend is detected with an unauthenticated `GET https://admin.hlx.page/ping/{org}/{site}`
through `publicFetch`: Helix 6 sites answer with an `x-api-upgrade-available` header. The
answer is cached per org/site for the life of the core; failures are not cached. If the ping
fails (network error, or an HTTP error without that header) the call returns
`{ error: { code: 'backend-unknown' } }` instead of guessing. Pass `backend` to skip the ping.

### Requests

Every request to DA and AEM goes through one transport per core: Helix 5 and Helix 6 reads
and writes, and the backend ping. It is throttled per org/site (one request start every
125 ms, at most 4 in flight; sites do not block each other) and retried up to 3 times on a 429
or a network error (in browsers a 429 can look like one), waiting `Retry-After` seconds (at
most 60) or 1 s, 2 s, 4 s. A 429 pauses that site's whole queue. Writes overwrite the whole
file, so retrying is safe. After the last retry the call returns `da-error` (with
`status: 429` for a 429). Other statuses are not retried. Connector egress is not affected.

Every connector call gets `site: { org, site }` in its input, set by the core.

Every egress reaches the gateway as `{ connector: { id, version }, scope: { org, site, locations },
request }`. `locations` are the target folders the job writes to, such as `/de`, passed to
`submit` and kept on the job; `submit`, `status`, `fetch`, `cancel`, and `reconcile` send them.
`languages` and `choices` send `[]`, a config call. Locations must start with `/`, else
`invalid-path`. The da-msm gateway checks that the user can write each location, or the
translation config for a config call.

Errors are `{ error: { code, message } }`. Source failures are `da-error` (with the HTTP
`status` when there is one) or `backend-unknown`. Connector calls are wrapped: thrown errors and
malformed results (including non-array `items` from `status` and `fetch`) become `vendor-error`, state over 64 KB `payload-too-large`, calls over
the timeout `timeout`. Egress to non-https URLs or hosts outside the manifest `egressHosts`
is answered with `egress-denied`, and request bodies over 10 MB (measured as UTF-8 bytes of
the string, also for base64) with `payload-too-large`. The connector `state` is never logged.

## Not built yet

- Job engine: persistence, leases, scheduled retries.
- Config parsing beyond DNT.
- Assets and external items.
- Sandboxed iframe host.
- Conditional writes.
