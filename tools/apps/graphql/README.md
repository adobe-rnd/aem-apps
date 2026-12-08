# GraphQL Endpoints

Manage GraphQL endpoints for Structured Content. Authors create named
endpoints and pick which Structured Content schemas each one exposes. For
every endpoint, the app generates a GraphQL schema (SDL) from the picked JSON
Schemas and stores it in DA. The GraphQL engine that serves the delivery API
is built and hosted separately; it only reads what this app stores.

## Usage

Open the app in the da.live app shell:

```
https://da.live/app/adobe-rnd/aem-apps/tools/apps/graphql/graphql#/{org}/{site}/graphql/endpoints
```

| URL hash | Opens |
| --- | --- |
| _(none)_ or `#/{org}` | The site dialog; cancelling shows a "No site selected" message |
| `#/{org}/{site}/graphql/endpoints` | Endpoint list |
| `#/{org}/{site}/graphql/endpoints/{endpoint}` | The `{endpoint}` screen |

`#/{org}/{site}`, unknown sections (`#/{org}/{site}/{other}`) and the earlier
`#/{org}/{site}/endpoints[/{endpoint}]` links are replaced with the routes
above. The `graphql/endpoints` segments leave room for other per-site sections
later.

- The hash is the source of truth. Selecting an endpoint changes it, and
  back/forward moves between endpoints.
- An invalid endpoint name in the hash opens the list. An endpoint, or site
  schemas, that cannot be loaded shows an error toast and returns to the list.
- Each screen is a da.live canvas: a 48px top bar and scrolling content, as
  da.live browse: the title, the search centered, then the controls. Without a
  site, the site picker opens on load.
- The list's bar has the "GraphQL Endpoints" title, the endpoint search, the
  site's name (opens the site picker) and New; the column headings sort. Each row shows the
  endpoint's path (`/{org}/{site}/endpoints/{name}/graphql`) and a menu that
  copies its full URL on the [`sc.graphql.url` worker](#configuration), opens
  it in [GraphiQL](../graphiql/README.md) (from `?ref=graphiql` until it is on
  main), or deletes it.
- An endpoint's bar, as the schema editor's, has a link back to the list, the
  endpoint name, the unsaved status, then the schemas' search in the middle,
  an Included only switch beside it (off by default) and, as the list's, the site
  and Discard and Save, with dividers between them.
- Under it, one list holds all of the site's schemas. A schema's check box says
  whether the endpoint has it; outside Included, the head's check box does so
  for every schema shown. Checked or unchecked
  schemas stay until the search or filter changes. The Status column shows
  what is wrong with a schema, and Will be added or Will be removed until saved.
  Sorting by Status lists schemas that can't be used first, then unsaved
  changes. Invalid schemas can't be added, only removed.
- Under 800px, the site shows only its icon. Under 640px, the list's bar
  takes two rows: the title and controls over the search. List rows show only
  the name and the menu.
- New opens a dialog for the name, then an unsaved endpoint screen
  at `#/{org}/{site}/graphql/endpoints/{name}`. Cancel replaces the hash with
  `#/{org}/{site}/graphql/endpoints`, and so does deleting an endpoint.
- Saving writes the config and a new SDL from the current schemas as one
  file, publishes it so the engine serves it, then stays on the endpoint.
  While it saves, the screen, its bar included, is locked (inert), navigation
  is held and leaving the page asks first; Save stays focusable in Spectrum's
  pending state, a progress circle after 1s.
  If publishing fails, the document stays saved and the changes stay unsaved;
  save again to retry.
- A saved endpoint without unsaved changes has a disabled Save; holding Shift
  enables it to resave the endpoint: it regenerates the SDL from the current schemas,
  then saves and publishes the document again, and notifies the reindex
  service, as Save does.
- Deleting unpublishes the endpoint, so the engine stops serving it, then
  removes its document. While it deletes, the list is locked (inert) and
  navigation is held, as while saving. If unpublishing fails, the endpoint is
  kept; delete again to retry.
- While the site loads, each screen shows its own bar and placeholder rows, so
  the page keeps its layout; an endpoint loads alongside the site.
- As in the Schema Editor list, the Status column flags a schema that is
  invalid or not found with a red triangle and its error count, or Schema not
  found; an invalid schema also links to the Schema Editor. The search
  matches titles, IDs and the status as shown (as "errors" or "not found"); with several
  space-separated keywords, it lists schemas matching any of them.
- Users without write permission on the site see the app as view only.
- The app asks for confirmation before it discards unsaved changes, whether on
  a hash change or on page unload.

### Running in the app shell

The app is `graphql.html`, loaded in an iframe by the da.live app shell
(`nx/blocks/shell`).

- The shell passes the da.live URL's search and hash to the iframe once, on
  load. The app mirrors each route back into the da.live URL
  (`adapters/shell-url.js`), so the address bar shows the list or endpoint,
  and a reload or a shared link reopens it. The shell ignores the SDK's
  `setHash`, so the app replaces the top URL itself; browsers allow that only
  after a user interaction, so without one the address bar catches up on the
  next navigation.
- `graphql.html` only works inside the shell. Opened on its own (for example
  an endpoint link opened in a new tab), it stays blank, because the app waits
  for the shell's DA SDK handshake before it mounts.
- The adapters reach DA through the DA SDK's `actions.daFetch`, which adds
  the signed-in user's token and keeps it current as the shell refreshes it.
  `graphql.js` therefore awaits `DA_SDK` before mounting `graphql-app`.

### DA environment

The app uses the DA admin of the da.live page that opens it, which the
shell passes as `context.daOrigin` in the DA SDK: `admin.da.live`, unless
da.live is switched with its own `da-admin` parameter (for example
`?da-admin=stage`). Since the SDK's fetch sends the user's token to any URL,
an origin that isn't a known DA admin falls back to `admin.da.live`.

The AEM admin's ping (`admin.hlx.page/ping/{org}/{site}`) tells whether a
site runs on Helix 6:

| Site | Content | Preview and publish |
| --- | --- | --- |
| DA | DA admin `source` and `list` | `admin.hlx.page` |
| Helix 6 | AEM source bus, `api.aem.live/{org}/sites/{site}/source` | `api.aem.live` |

## Configuration

The `sc.graphql.url` key of the DA site config, else of the org config, is the
base URL of the da-sc-graphql worker (https only), as in GraphiQL:

| key | value |
| --- | --- |
| `sc.graphql.url` | `https://graphql-worker.example.com` |

An endpoint's URL is `{sc.graphql.url}/{org}/{site}/endpoints/{name}/graphql`.
Without the key, the endpoint URL can't be copied.

## Storage contract

All paths are relative to `/{org}/{site}`.

| Path | Content |
| --- | --- |
| `/.da/forms/schemas/{id}.html` | Source JSON Schemas on DA sites (read only here) |
| `/.da/forms/schemas/{id}.json` | Source JSON Schemas on Helix 6 sites (read only here) |
| `/.da/graphql/endpoints/{name}/endpoint.html` | Endpoint config and generated SDL on DA sites |
| `/.da/graphql/endpoints/{name}/endpoint.json` | Endpoint config and generated SDL on Helix 6 sites |

As in the schema editor, a DA site's schemas are codeblock documents and a
Helix 6 site's are JSON files; only the site's format is read. A Helix 6
schema must be a document schema, `{ metadata, data }` with the SDK's shared
metadata schema, else it is shown as invalid. For a document schema, on
either site, the SDL's `data` is generated from its `data`, and `$ref`s
resolve against the whole file, so its root `$defs` are found.

Each endpoint has its own folder, with one file in the site's format, like
its schemas. On a DA site, `endpoint.html` uses the schema editor's
codeblock document with two code blocks: the config as JSON, then the
generated SDL as is, so the SDL needs no JSON escaping:

```html
<main><div>
<pre><code>{
  "name": "marketing",
  "schemas": ["article", "product"],
  "generatedAt": "2026-01-01T00:00:00.000Z"
}</code></pre>
<pre><code>type Article @contentType(id: "article") { … }
…</code></pre>
</div></main>
```

On a Helix 6 site, `endpoint.json` is one JSON file with the same config
and the SDL as a string, as the da-sc-graphql worker reads it:

```json
{
  "name": "marketing",
  "schemas": ["article", "product"],
  "generatedAt": "2026-01-01T00:00:00.000Z",
  "sdl": "type Article @contentType(id: \"article\") { … }\n…"
}
```

- Endpoint names are 3–32 characters matching `^[a-z][a-z0-9-]*$`
  (`validateEndpointName`) and cannot be changed after creation. Folders
  with other names, and other files in `endpoints/`, are not listed.
- `schemas` are schema ids, i.e. the file names without `.html` or `.json`.
- The SDL, the second code block or `sdl`, is generated from `schemas` and
  is the SDL the engine serves; `generatedAt` is when it was generated. Both
  code blocks are HTML-escaped (`&`, `<`, `>`) like any codeblock document.
- Only the site's format is read and written, as for schemas: an endpoint
  saved in the other format isn't listed.
- The engine reads the published file, `/.da/graphql/endpoints/{name}/endpoint`
  on a DA site or `/.da/graphql/endpoints/{name}/endpoint.json` on a Helix 6
  site, from the site's delivery. Saving publishes it and deleting
  unpublishes it.
- After publishing, the app notifies the reindex service set by the
  `sc.graphql.url` key of the DA site config, else of the org config (https
  only): `POST {sc.graphql.url}/{org}/{site}/reindex`, body
  `{ "tiers": ["live"], "paths": ["/.da/graphql/endpoints/{name}/endpoint"] }`,
  with `endpoint.json` as the path on a Helix 6 site.
  Without the key nothing is sent. The call is fire and forget: it never
  fails or delays a save (`adapters/reindex.js`).
- Only core's `saveEndpoint` writes the endpoint file, so the config and its SDL
  are always saved in one write (see
  [core/README.md](core/README.md#operations)).
- The app reads only `name` and `schemas`; unknown keys are ignored.
- A newly added schema is only included in the SDL after saving.
- The app does not detect when source schemas change after a save; Resave
  refreshes the SDL
  (see [core/README.md](core/README.md#keeping-the-sdl-up-to-date)).

## SDL generation

`core/sdl.js` converts the JSON Schema subset that Structured Content
supports ([da-sc-sdk schema spec](https://github.com/adobe/da-sc-sdk/blob/main/docs/schema-spec.md))
into the SDL that Content AI registers, following "Step 2: writing the SDL"
of the [Content AI GraphQL user guide](https://wiki.corp.adobe.com/spaces/ContentAI/pages/4116182384/Draft+Content+AI+GraphQL+%E2%80%94+User+Guide).

```graphql
type Project @contentType(id: "project") {
  path: String!
  title: String
  data: ProjectData
}

type ProjectData { … }
```

- Each schema becomes one document type marked `@contentType(id: …)` with
  the schema id, and a `{Type}Data` type for its content. A schema whose root
  is an array gets `data: [{Type}Entry]` instead. Nested objects become
  `{Type}{Property}` types.
- The SDL declares only object types and scalars (`JSON`, `Date`, `Time`,
  `DateTime`, only those used). Content AI generates the queries
  (`{type}List` returning `{Type}Page`), `PageInfo`, filters and ordering,
  and provides the `@contentType` and `@source` directives, so the SDL
  declares none of them and has no field arguments. A key that isn't a valid
  field name is renamed, with `@source(key: …)` naming the original.
- The SDL has no descriptions: schema titles, descriptions and enum values
  are left out, and enum strings become `String`.
- Type names that GraphQL, the scalars or Content AI reserve (`Query`,
  `PageInfo`, `SortDirection`, the `*Condition` inputs) get a `Type` suffix.
  A nested type named like a generated type of another (`{Type}Page`,
  `{Type}Filter…`, `{Type}OrderBy…`) gets an `_` after the owner, as in
  `Product_Filter`, and other duplicates a number. Schemas whose type names
  clash that way can't share an endpoint.
- Content AI can't read schema ids or keys that are blank or contain a dot,
  so those schemas and properties are skipped with a warning.
- GraphQL `Int` is 32-bit, so an integer whose `minimum` or `maximum` lies
  outside that range becomes `Float`, with a warning.
- The generated SDL must fit Content AI's limits: 64 KiB, 1,000 indexed
  fields, counting scalar fields down to 10 levels below the document, and
  1,000 generated filter and sort types: a filter type for each object with
  indexed fields, and a sort type for each object with sortable ones (not
  Booleans, lists or keys with whitespace). Text sorts only if its index key
  enables filtering, which the app can't see, so it reports an error when the
  number and date fields alone exceed the limit, and a warning when text
  fields could.
- The SDL is built as a graphql-js syntax tree and printed with `print`, so
  escaping and formatting come from graphql-js. `printSchema` is not used
  because it drops applied directives.
- The document is checked with `buildASTSchema` and `validateSchema`, with
  the directives and a placeholder `Query` that Content AI provides; any
  failure or exceeded limit becomes a generation error, which blocks saving.
- Problems are reported per schema and JSON pointer.

## Core

`core/` holds the endpoint business logic. It has no app, DOM or DA imports
(enforced by ESLint) and reaches DA through a store it is given, so other code
can reuse it; the app's store and validator live in `adapters/`. See
[core/README.md](core/README.md).

## Architecture

A thin router entry lazily mounts one screen per route. The app has three
layers: `core/` holds the business logic, `adapters/` binds it to DA, and
`ui/` holds everything the browser renders. Each custom element in `ui/` has
its own folder named after its tag without the `gql-` prefix
(`ui/endpoint-list/` defines `gql-endpoint-list`), with code only it uses in
`helpers/`. `ui/shared/` holds generic components with no GraphQL knowledge,
and `ui/utils/` holds helper modules.

```
graphql.html                iframe page: import map, nx2 styles, DA SDK
graphql.js                  graphql-app: hash router, site loading, screens, site picker
core/                       portable business logic, see core/README.md
  operations.js             createGraphqlCore: the workflows over a store
  sdl.js                    JSON Schema → SDL with graphql-js
  naming.js                 GraphQL type and field names, Content AI's reserved names
  limits.js                 Content AI's SDL size and index limits
  endpoint.js               endpoint config, SDL and URL formats, name rules
  schemas.js                schema documents, validity and readable issues
  codeblock.js              codeblock document format
adapters/                   the app's core instance and DA config
  index.js                  core and config bound to the DA SDK
  da-api.js                 SDK fetch, DA admin, Helix 6 detection, API URLs
  da-source.js              store port over DA and the AEM source bus
  da-config.js              `sc.graphql.url` from the DA config
  sc-validator.js           da-sc-sdk validator, lazy
  shell-url.js              mirrors the route into the da.live URL
ui/                         custom elements, UI helpers and icons
  endpoints-screen/         endpoint list, new endpoint dialog, delete, read-only notice
    helpers/endpoints.js    endpoint rows: filter, sort
  endpoint-screen/          one endpoint: save actions in the bar
    helpers/draft.js        schema selection, dirty check, save state
  new-endpoint-dialog/      asks for a new endpoint's name
  header/                   the list's and an endpoint's bar templates
  endpoint-list/            list rows, endpoint URLs, row menu
  schemas-panel/            all schemas: search, filter, include, status
    helpers/options.js      schema rows: filter, sort, schema status
  shared/                   generic components with no GraphQL knowledge
    canvas/                 canvas layout and bar chrome (groups, divider)
    list/                   list styles and sort headings, as in the schema editor
    site-picker/            choose / change the org and site
    confirm/                promise-based confirmation dialog
    inline-alert/ status-light/ message/
  utils/
    route.js                hash ⇄ route, schema editor link
    list.js                 sort toggling, text comparison, keyword matching
    messages.js             user-facing wording: change labels, toasts
    icons.js                S2 icons from ui/img/icons/ as <svg><use>
  img/icons/                S2 icons, also nx2's `codeBase` icons (nx-search's
                            search and close, nx-menu's item icons)
```

- Buttons, icon buttons and the loading spinner use nx2's `buttons.css`;
  toasts and dialogs use nx2's `toast` and `nx-dialog`; form fields use
  nx2's `form.css`.
- The site picker, `gql-confirm` and `nx-dialog` are imported when first
  needed.
- Only the endpoint screen imports `core/sdl.js`, dynamically and in parallel
  with the endpoint and schema requests, and `core/operations.js` imports it
  only when generating, so the list screen never loads graphql-js. No other
  module may import `sdl.js` statically.
- `adapters/` is the only code that talks to DA; screens use its `core`. The
  site root listing's `permissions` decide view only.
- The endpoint screen previews the SDL with `buildSdl` and blocks saving on
  generation errors; `saveEndpoint` applies the same rule.
- The entry turns the hash into a route, loads the site once from folder
  listings and the DA config (`{ org, site, endpoints, found, canWrite,
  serviceUrl }`, or `{ error }`) and
  passes it to the screen for the route. Before leaving a screen with unsaved
  changes it asks `gql-endpoint-screen.confirmLeave()`; while a screen is
  `busy` (saving or deleting) it holds routes and the browser asks before
  unloading.
- Schema documents are read and validated only by the endpoint screen.
- Screens render their own bar with `renderHeader` and emit `route-change`
  (`{ route, replace, isNew }`), `endpoints-change` (`{ endpoints }`) and
  `change-site` (the gear). Components below the screens never call the
  store. `schemas-select` bubbles and is composed, so it reaches the endpoint
  screen without being re-dispatched; other events don't bubble.

## Dependencies

| Dependency | Source |
| --- | --- |
| Lit | `tools/deps/lit` via the `da-lit` import map entry |
| graphql-js | `tools/deps/graphql`, vendored (about 31 KB gzipped) |
| DA SDK, `actions.daFetch` | `https://da.live/nx/utils/` |
| `hashChange`, `loadStyle`, styles, toast, dialog, `sl` components | `https://da.live/nx2/` |
| da-sc-sdk validator | `tools/deps/da-sc-sdk`, shared with the Schema Editor |
| CodeMirror | `https://da.live/nx/deps/` |

The nx2 modules are not part of nx2's public SDK, so changes in da-nx can
break the app.

To update graphql-js, install the new `graphql` version and rebuild the
bundle:

```sh
npx esbuild --format=esm --minify --bundle tools/deps/graphql/src/index.js \
  --outfile=tools/deps/graphql/dist/index.js
```

## Local development

Run `aem up` and open the app with `ref=local`:

```
https://da.live/app/adobe-rnd/aem-apps/tools/apps/graphql/graphql?ref=local#/{org}/{site}
```

## Tests

```sh
node --test "test/tools/apps/graphql/**/*.test.js"
```

`test/tools/apps/graphql/core/` covers the core: the converter, naming,
endpoint formats, schema issues, the codeblock format and the operations
against an in-memory store (`core/helpers/memory-store.js`).
`schema-spec.test.js` checks the SDL for every construct of the
[schema spec](https://github.com/adobe/da-sc-sdk/blob/main/docs/schema-spec.md).
The golden SDL fixtures live in `core/fixtures/`. `ui/` covers routes,
messages, the draft and the schema options. `adapters/` covers the DA and
Helix 6 requests against a fake DA SDK (`adapters/helpers/fake-sdk.js`).
