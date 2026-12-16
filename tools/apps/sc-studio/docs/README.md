# SC Studio: developer guide

Read this guide before you change SC Studio. The [app README](../README.md)
describes how authors use SC Studio and how to configure a site. These pages
explain how the app works.

| Page | Read it when you |
|---|---|
| [spec.md](spec.md) | change what SC Studio reads, writes, or sends: records, config sheets, URLs, or the bridge |
| [recipes.md](recipes.md) | add a tool panel view, a field annotation, a bridge message, or a bus channel |

## Mental model

SC Studio is an Experience Workspace (EW) app (`sc-studio.html`), framed at
`https://da.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio` and
signed in through the Experience Workspace SDK (`https://da.live/nx/utils/sdk.js`).
It has two modes:

- **Record mode (SC Editor):** opens one record. The form and Outline appear on
  the left, live channel previews appear in the middle, and Info, Versions,
  Locales (when configured), and References appear in the right tool panel.
- **Page mode (Visual editor):** frames an app page in the middle and connects
  through `bridge.js`. Selecting an element opens its record in the Properties
  tab, next to Outline, Files, Page, and Versions.

In both modes, each open record has one `RecordStore` (`core/session/store.js`):

- The store owns the record through the SC SDK engine (`createEngine`). The
  engine handles state, validation, and storage serialization.
- The form mounts Experience Workspace's `<ew-form-fields>` (`ui/form/`). SC
  Studio extends it with `<sc-form-fields>` for references, tags, image URLs,
  and fragments.
- The store autosaves, tracks undo history, previews, and publishes. It
  publishes state on its bus; views subscribe and call store methods.

![SC Studio architecture](diagrams/architecture.svg)

## Rules

1. **`core/` is pure.** Do not use the DOM, the network, or Lit in `core/`.
   ESLint blocks imports outside `core/` and `tools/deps/da-sc-sdk/dist`.
2. **The store is the gateway to the open record.** Views call `setField`,
   `setMetadata`, `undo`, `redo`, `publish`, `createVersion`, and `close`.
   Views never save or publish directly. (Translation writes another location's
   copy through `adapters/translate.js`.)
3. **State flows through the bus** (`core/session/bus.js`). `*State` channels
   replay their latest value to late subscribers; `*Event` channels notify only
   active listeners.
4. **Inject I/O.** `RecordStore` receives `repository`
   (`adapters/record-repository.js`) and `createEngine`, so unit tests pass
   fakes. Only `adapters/` talks to DA, AEM admin APIs, or the Structured
   Content API.
5. **Reuse Experience Workspace elements.** Load form fields and `nx2`
   components from `da.live` at runtime (`ui/form/ew.js`, `ui/shared/nx.js`,
   always through `getNx2()`). Build missing views as Lit elements in
   `ui/<view>/` using Spectrum 2 (`--s2-*`) tokens.
6. **Keep contracts stable.** Other apps and framed channels depend on record
   paths, config sheets, URLs, and the `bridge.js` protocol. See
   [spec.md](spec.md).
7. **Let the SC SDK define records.** Validation, defaults, HTML codecs, and
   shared schemas (Image, File) belong to `@adobe/da-sc-sdk`. Model annotations
   (`x-reference`, `x-taxonomy`, `x-unique`, `x-translatable`,
   `"format": "fragment"`) only control editing and translation.

## One edit, one save

**Edit.** When a field changes in the form or in page mode:

1. The engine applies the change and validates the record.
2. The store records an undo step and queues a save.
3. The bus emits `draftEvent`, and SC Studio posts the draft to the channel or
   app before the save finishes.

**Save.** Saves run one at a time. A change during an active save waits and
writes again after the current save finishes.

**Send.** Preview and Publish wait for the latest save and require a valid
record. Publish saves a version first, then calls AEM's admin API.

## Working on it

```sh
npm test
npm run lint
npm run license:check
```

- **Tests** mirror the app layout under `test/tools/apps/sc-studio/`:
  `core/`, `adapters/` (with `helpers/fake-fetch.js`), `ui/`, `scripts/`, and
  `templates/`.
- **Branch preview:** push a branch, then open
  `https://da.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio?ref=<branch>`
  (replace `/` with `-` in `<branch>`).
- **Shared SDK bundle:** `tools/deps/da-sc-sdk`. After updating
  `@adobe/da-sc-sdk`, run `npm run build:da-sc-sdk`, commit `dist/index.js`,
  and run the tests.
- **Diagram:** keep `diagrams/architecture.svg` updated when architecture
  boundaries change.
