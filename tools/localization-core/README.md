# Localization core

A standalone library for localizing DA content. It plans what a request will do, sends pages to
a translation connector, follows the vendor and writes the results back. The translation tester
uses it now. The MSM app and the agentic MCP worker are meant to use it later. It is built in
small steps and will become its own package, so it imports nothing from outside this folder. It
runs in browsers and Node; all I/O is injected.

## Quick start

```js
import createLocalizationCore, { createGatewayClient } from './index.js';

const gateway = createGatewayClient({ fetch, baseUrl: 'https://da-msm.example/gateway', getToken });
const core = createLocalizationCore({
  org: 'acme',
  fetch: daFetch,         // DA-authenticated fetch for admin.da.live and api.aem.live
  gateway,                // needed for connector work
  merge,                  // { applyCopy }, needed to write HTML
  dom: { DOMParser },     // default globalThis.DOMParser
});

const { ok, job, error } = await core.createJob(intent);  // see Jobs
if (!ok) throw new Error(error.message);
show(job.plan);                                          // optional: let the user confirm
await job.start();
save(job.toJSON());

// later, as often as the caller wants, also after a reload
const { job: running } = await core.getJob(load());
await running.update();
save(running.toJSON());
render(running.getStatus());
```

The async calls return `{ ok: true, ... }` or `{ ok: false, error: { code, message, status? } }`
and never throw. `job.getStatus()`, `job.toJSON()` and `job.plan` are plain values. Only setup
mistakes throw, at construction: no `org`, no `fetch`, or no DOMParser.

### Construction

| Option | Default | |
|---|---|---|
| `org` | required | All calls work in this org. Sites are per call. |
| `fetch` | required | DA-authenticated fetch. |
| `gateway` | none | `createGatewayClient(...)`: connector egress and the allow list. |
| `merge` | none | `{ applyCopy({ source, target, path }) => { html, report } }`, such as `@adobe/da-merge`. |
| `dom` | `{ DOMParser: globalThis.DOMParser }` | Used for DNT. |
| `loadConnector` | allow list | `({ org, site, id }) => { manifest, module }`, for bundled connectors and tests. |
| `dev` | `false` | Allows gateway `url` connector entries and reads the allow list on every load. |
| `publicFetch` | `globalThis.fetch` | Unauthenticated fetch for connector bundles and the backend ping. |
| `importText` | data: URL import | Imports connector.js from its checked source text. |
| `backend` | ping | `'helix5'`, `'helix6'` or `(org, site) => backend`. |
| `log` | none | `{ info, warn, error }`. |
| `clock` | `{ now: Date.now }` | `{ now: () => milliseconds }`, for tests. |
| `sleep` | a `setTimeout` promise | `(ms) => Promise`, used for throttling and retries; for tests. |
| `daOrigin` | `https://admin.da.live` | Helix 5 origin. |
| `callTimeoutMs` | 30000 | Per connector call. |

### Connectors

```js
const { connector } = await core.getConnector({ site: 'de-site', connector: 'smartling', options });
connector.manifest;                                   // options schema, capabilities, auth
const { languages } = await connector.getLanguages(); // [{ source, targets: [...] }] or 'any', as the connector SDK defines
const { choices, incomplete } = await connector.getChoices({ field: 'project', scope: 'submit', submitOptions });
```

`getConnector` loads the connector by id and binds the site and `options` to the handle.
Every connector call gets `site: { org, site }` in its input.

- By default the bundle comes from the gateway allow list (`GET /connectors`). A
  `{ version, integrity }` entry loads
  `https://cdn.jsdelivr.net/npm/@adobe/aem-translation-connector-{id}@{version}/dist/`; the
  manifest `integrity` and the sha384 of connector.js must both equal the entry's, else
  `integrity-mismatch`. The allow list is kept for 5 minutes and checked bundles per id,
  version and integrity.
- A `{ version, url }` entry (a local, unpublished bundle) needs `dev: true`, else `dev-only`.
  It loads from that folder without the browser cache, every time.
- The manifest `id` must equal the requested id, and the module needs `languages`, `submit`,
  `status` and `fetch`, else `invalid-connector`. An id the gateway does not list is
  `not-allowed`; no gateway is `no-gateway`.
- `getChoices` lists the values of an option field marked `x-choices: true`. `scope` is `site`
  for `options` and `submit` for `submitOptions`. A connector without `choices` answers
  `unsupported-message`.

### Jobs

```js
const { job } = await core.createJob({
  action: 'translate',
  source: { site: 'authors', lang: 'en' },
  target: { site: 'de-site' },
  items: [{ source: '/en/news.html', target: '/de/news.html', lang: 'de' }],
  config: {
    connector: 'smartling',
    options,               // connector options for the target site
    locations: ['/de'],    // target folders, sent as the gateway egress scope
    dnt,                   // optional DNT config sheets
    dntRoot: '/en',        // optional, makes DNT /path rules language-independent
  },
  title: 'News', dueDate, submitOptions,
});

job.plan;                  // what will happen, before anything is sent
await job.start();         // submit to the vendor
await job.update();        // poll, fetch what is ready and write it; call again later
job.getStatus();           // { state, progress?, items }, no I/O
await job.cancel({ lang: 'de' });
save(job.toJSON());
const { job: restored } = await core.getJob(saved);
```

`createJob` reads every source and target and builds the plan. Nothing goes to the vendor.
`job.plan` is `{ items, summary }`:

- Each item is `{ key, lang, source: { path, fileType, hash }, target: { path, exists }, op }`.
  `key` is the target path.
- `op` is `create` (the target does not exist), `merge` (existing HTML, merged through
  `merge.applyCopy`) or `replace` (existing JSON).
- `summary` is `{ items, create, merge, replace, languages }`.

The core does not decide what is destructive. The caller reads the plan, asks the user if it
wants to, and calls `start()` to go ahead.

Only `action: 'translate'` and one target site are supported. Paths start with `/` and end in
`.html` or `.json`, and a source and its target have the same type, else `invalid-path`. Two
items with the same target are `invalid-input`.

**start** re-reads the sources. If one changed since the plan, it returns `stale-plan` and
sends nothing; create a new job. Otherwise it applies DNT and submits:

- Sources are grouped by their exact set of target languages, so no page is translated into a
  language it was not asked for. Each group is split into batches of at most
  `capabilities.maxBatchItems` items and `capabilities.maxBatchBytes` bytes (the UTF-8 JSON
  array of the batch, at most 7 MB). An item over the limit is `payload-too-large` before
  anything is sent.
- Each batch is one connector `submit` with its own `submissionKey`, `{job id}-{n}`. Batches
  go in order. When one fails, the rest are not sent: their items become `failed`. When none
  was sent, the job stays `planned` and `start()` can be called again.
- A `submit` that times out may have reached the vendor. The core calls `reconcile`: `{ state }`
  keeps the batch, `{ notFound: true }` submits it once more under the same key. When the
  outcome stays unknown the batch is kept as unknown and reconciled on the next call.

**update** does one finite pass. The caller decides when to call it again. When the gateway
now allows another connector version than the one the job started with, `update` and
`cancel` return `connector-changed` and call nothing: the vendor state belongs to the old
version.

1. Reconciles unknown batches. A batch the vendor does not have makes its items `failed` with
   `not-submitted`.
2. Polls each batch that has open items. Vendor statuses map to item states: `queued`,
   `awaiting-authorization` and `in-progress` are `translating` (the vendor status is kept as
   `vendorStatus`), `ready` is `ready`, `failed` and `cancelled` stay so. `progress` is the
   item-weighted mean of the batch progress, left out when a batch reports none.
3. Fetches the `ready` items of each batch and language, strips DNT and writes each target.
   The op is worked out again from the target as it is now. When it differs from the plan
   (planned `create` but the page now exists, or `merge` but it is gone), nothing is written and
   the item is `plan-changed`. A merge that has nothing to save, or equal JSON, is `unchanged`.
   A DA failure keeps the item `ready` for the next update. Download items are `failed` with
   `unsupported-message`.

A failing connector call on one batch does not stop the other batches. The call returns the
first error.

**cancel** needs `capabilities.cancel: true`, else `unsupported-message`. It cancels every
open item, or those of one language, batch by batch. Written targets stay as they are. Before
`start()` it only marks items `cancelled`; the other items can still be started.

`start`, `update` and `cancel` change the job even when they fail, so save `toJSON()` after
every call. They never run at the same time on one handle; a second call is `busy`.

### States

```mermaid
stateDiagram-v2
  [*] --> planned
  planned --> submitted: start
  submitted --> translating: update
  translating --> ready: vendor ready
  submitted --> ready: vendor ready
  ready --> applied: written
  ready --> unchanged: nothing to save
  ready --> plan_changed: op differs
  submitted --> failed
  translating --> failed
  ready --> failed
  planned --> cancelled: cancel
  translating --> cancelled: cancel
```

Items: `planned`, `submitted`, `translating`, `ready`, then one of `applied`, `unchanged`,
`plan-changed`, `failed` or `cancelled`. The job: `planned` (nothing sent), `running`, `done`,
`done-with-issues` (an item is `failed` or `plan-changed`) or `cancelled` (every item).
`getStatus()` returns `{ state, progress?, items }`. Each item is
`{ key, lang, source, target, op, state, vendorStatus?, error?, report? }`; `report` is the
merge report.

### Saved jobs

`toJSON()` is plain JSON:
`{ version, id, org, createdAt, intent, plan, connector, state, items, submissions, progress? }`.
Treat it as opaque. It holds the connector options and the vendor `state`, but no page
content and no credentials. `getJob` checks the version, the org, the intent, and that the
items, submissions and connector match the plan (`invalid-job`). It is caller-held state, not
an authorization boundary. Writes are not
conditional: an edit between the read and the write in one update can be overwritten.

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
as `Authorization: Bearer` to the gateway. The methods never throw. They return
`{ ok: true, ... }` or `{ ok: false, error }`, except `egress` (below). A gateway error
`{ error, message }` becomes `{ ok: false, error: { code, message, status } }`. An answer
without the expected shape is `gateway-error`. This is the client only; the da-msm gateway
answers as before.

The core's `dev: true` allows gateway `url` entries (bundles outside jsDelivr, without an
integrity check) and reads the allow list on every load. Without it, a `url` entry is
`dev-only`.

- `egress({ connector, scope, request })` → the vendor response `{ status, headers, body,
  bodyEncoding? }` or `{ error }`. The core's connector host calls it, so it has no `ok`. It
  posts to `/egress` without credentials: the gateway adds them from its own store. An
  unreachable gateway is `vendor-error`, because the result goes to the connector.
- `connectors()` → `{ ok, connectors: { [id]: { version, integrity } | { version, url } } }`,
  read with `cache: 'no-store'` (the gateway sends `max-age=300`).
- `storeCredential({ org, site, connector, field, value, replaces? })` → `{ ok, id }`. The
  caller writes `{ connector, field, id }` to the `credentials` sheet of
  `/.da/loc/config/translation.json`.
- `deleteCredential({ org, site, id })` → `{ ok }`.
- `credentialHealth({ org, site })` →
  `{ ok, connectors: { [id]: { [field]: { status } } }, use? }`, where `status` is `set`,
  `not-set` or `invalid`.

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

### Egress and errors

Every egress reaches the gateway as
`{ connector: { id, version }, scope: { org, site, locations }, request }`. `site` is the
target site. Job calls send the intent's `config.locations`; `getLanguages` and `getChoices`
send `[]`, a config call. The da-msm gateway checks that the user can write each location, or
the translation config for a config call.

Source failures are `da-error` (with the HTTP `status` when there is one) or
`backend-unknown`. Connector calls are wrapped: thrown errors and malformed results (including
non-array `items` from `status`, `fetch` and `choices`) become `vendor-error`, state over 64 KB
`payload-too-large`, calls over the timeout `timeout`. Egress to non-https URLs or hosts
outside the manifest `egressHosts` is `egress-denied`, and request bodies over 10 MB (UTF-8
bytes of the string, also for base64) `payload-too-large`. The connector `state` is never
logged.

### Error codes

| Code | When |
|---|---|
| `invalid-input`, `invalid-path` | A bad argument or intent. |
| `unsupported` | An intent `action` other than `translate`. |
| `stale-plan` | A source changed between `createJob` and `start`. |
| `invalid-state` | `start` on a started job, `update` before `start`. |
| `busy` | Another call on the same job handle is running. |
| `invalid-job` | `getJob` got a record of another org or version, or one that does not match its plan. |
| `connector-changed` | The gateway now allows another connector version than the job started with. |
| `not-allowed`, `dev-only`, `no-gateway` | The connector is not on the allow list, needs dev mode, or there is no gateway. |
| `not-found`, `invalid-connector`, `integrity-mismatch` | The connector bundle could not be loaded or checked. |
| `gateway-error`, `gateway-unreachable` | The gateway answered without a result, or could not be reached. Gateway error codes, such as a scope refusal, pass through as they are. |
| `vendor-error`, `timeout`, `payload-too-large`, `egress-denied`, `unsupported-message` | A connector call failed. Connector error codes pass through. |
| `da-error`, `backend-unknown` | A DA read or write failed. |
| `merge-error` | `merge.applyCopy` threw or returned no page (item). |
| `plan-changed` | The target now needs another op than the plan (item). |
| `not-submitted` | The vendor never received the item (item). |
| `internal-error` | A bug in the core. |

## Tests

`node --test 'test/localization-core/**/*.test.js'`. The tests mirror the folders: `jobs/`,
`translate/`, `connectors/`, `source/` and `gateway.test.js`. They run in Node with linkedom as
the DOM, a fake DA, a fake gateway and the connector in `fixtures/`.

## Code layout

| Folder | Holds |
|---|---|
| `index.js` | `createLocalizationCore`: construction, connector handles, `createJob`, `getJob` |
| `gateway.js` | The gateway client |
| `jobs/` | The job handle, plan, apply and the saved record |
| `translate/` | Vendor submit, reconcile and batching, and DNT |
| `connectors/` | Loading and checking bundles, and calling them through the host |
| `source/` | DA reads and writes, backend detection and the request transport |

## Not built yet

- `action: 'copy'` (rollout) and other actions; more than one target site per job.
- Reading site config, so `config` can be left out.
- Job saving (`job.save()`, `getJob({ site, id })`, `listJobs`, leases), time budgets and
  progress events.
- Page status, assets and external items, the sandboxed iframe host, conditional writes.
