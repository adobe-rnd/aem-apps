# Schema Editor

A visual editor for Document Authoring **Structured Content** schemas. Authors
build a schema by dragging elements (text, choice, number, date, group, list,
reusable components…) onto a canvas and setting their options in a tool panel.
The editor writes plain JSON Schema, limited to the subset Structured Content
supports (see the `da-sc-sdk` schema spec).

```
https://da.live/app/adobe-rnd/aem-apps/tools/apps/schema-editor/schema-editor#/{org}/{site}/schemas
```

`#/{org}/{site}` and the earlier `#/{org}/{site}/{name}` links still open, then the app
replaces them with the routes below.

## How to use

### Browse (`#/{org}/{site}/schemas`)

Lists the site's schemas in columns: title, name and last modified.
Search and **New** sit in the top bar (the same 48px bar as the editor, as on
the da.live browse page); click a row to open it; its menu duplicates or deletes it.
The site's name, with a globe, opens the site dialog to switch to another site. On a phone-width canvas search moves to a second row of the bar; in the editor, the Build/Components switch does the same.
Clicking the Title, Name or Modified heading sorts by it, newest/Z-A first, and again reverses it.
A row with errors or warnings shows an alert icon. Clicking it shows the count ("3 errors") with an **Open issues** button that opens the schema on its Issues tab. An older schema shows "Upgrade available" with **Open to upgrade**, and a file that can't be read "Can't read this schema" with **See details**.
**New** starts a schema from blank or from pasted JSON.
Where schemas are upgraded (Helix 6, or a legacy site without `sc.disableSchemaUpgrade`), a pasted older schema is upgraded on **Create**: the dialog says so and shows the same outline of the change as opening an older schema (the shared "Metadata" next to a "Data" group with its fields; an inline "metadata" is replaced by the shared one), and a toast confirms it afterwards. There, the fields must be inside a Group or a List at the schema's top. Where upgrades are turned off, a pasted schema is created as it is; one with "metadata" and "data" at its top gets a warning first. A pasted data schema can't have a `metadata` field at its top, because that makes it look like a document schema; nested `metadata` fields are fine.

### Author (`#/{org}/{site}/schemas/{name}`)

- **Build**: the schema as nested cards, each led by its type icon, with
  its element and constraints at a glance. Drag cards to reorder or move
  them between groups; a blue hint on the insertion line, the highlighted
  item or the edge of an empty area tells what the drop does (Insert here,
  Move here, Replace). Select a
  card to edit it; its ⋯ menu adds an element below it (**Add below**, a
  searchable picker), duplicates, moves or deletes it. The arrow keys move
  between cards, skipping locked ones. A component used as a field
  wears the component colour, indigo, on its icon and the line along its
  fields; its type reads `Component: Address · used in 2 cases` (a narrow canvas
  drops the part after the dot). Its own settings (label, key, required…)
  are edited here, but its fields are only a preview: folded at first,
  greyed out and locked (with a lock icon), without menus or dragging.
  The Expand all switch above the tree opens them
  too. A component is edited only on the Components
  page: **Edit component** in the use's menu, double-clicking the use, or
  double-clicking (or Enter on) one of its fields opens it there, with that
  field selected. Fields move only within their own tree, never into or out
  of a component: a drag over a use's fields outlines them in orange, with
  "Address is a component. Edit it on the Components page." A component can't contain itself, directly or through
  others: forms can't render recursive schemas. On a narrow canvas (beside the chat), a card keeps
  only its Required and Read-only flags and counts the rest ("+2"); hover the
  count for the full list.
- **Components**: one component (`$defs`) at a time, as an editable tree in
  the same cards, so a component can use other components. The Components
  panel, the first tab on this page and brought forward on arriving here,
  switches component and starts a new one with **New**. With none
  yet, the page explains what a component is and offers **New
  component**. Opening a component from anywhere (the panel, an issue in an unused
  component) shows it here; switching here with a use selected in Build
  shows its component, otherwise the last one shown.
- **Tool panel** (right): 320–400px wide, following the window; below 720px it
  overlays the canvas, under the header so Save and Undo stay in reach. A schema
  opens on Elements.
  - **Elements**: drag an element onto the schema to add it; clicking one
    adds nothing (with the keyboard, Enter adds it at the selection). **Assets**
    holds Image and File, which use the SC SDK's shared schemas (see
    [spec](docs/spec.md#assets-shared-schemas)); an Image can require its alt text.
  - **Properties**: the selected element, as settings or as code (the view
    switch in the header's corner). **Settings**: label, key, description,
    required, and its options (length, pattern, range, choices, list
    limits…). A key another field in the same group uses isn't applied: the
    field says so until you pick another (Escape reverts); a field of a component says which component it belongs to,
    and a component lists where it is used, each a link back to that use.
    **Code**: its JSON as saved, with a copy button. A component use is
    saved as a reference (`$ref`), so it shows the reference and then the
    component's JSON.
    Clicking or editing an element on the canvas, or adding one, brings Properties
    forward (a new element is also selected and scrolled into view, and Properties
    opens with its label focused and selected, ready to type over).
  - **Components**: reusable definitions (`$defs`) and in how many cases each
    is used; opening one shows it on the Components page, where the one shown
    is highlighted. Use one as a field from Elements. The first tab on the
    Components page; not offered in Build, which has the Components page.
  - **Issues**: everything the editor or the SC SDK flags, grouped by element
    and named by its labels (`Card › Title`).
- **Build / Components**: the header's pages. The whole file's JSON, read-only, is the
  schema's own Properties › Preview (click the title to select it).
- Undo / redo (⌘Z / ⇧⌘Z) and Save (⌘S). Saving is blocked while there are issues
  (warnings and notes don't block it).
- The header and the tool panel use the da.live canvas chrome: a fixed 48px bar
  (`ui/shared/bar.css`, shared with browse) that never wraps, the panel's close
  button and the header's reopen toggle in the same spot, so opening or closing
  the chat or the panel moves nothing.

### AI chat

The editor has no chat UI of its own: the da.live shell provides the AI chat
for every app. Where the site has the chat (`ew.enabled` is `true` and
`ew.disableChat` is not, in the `flags` sheet of the org or site DA config, the
site overriding the org), **New → Use AI chat** opens it, for the author to
describe the schema.

The chat takes its context from the shell URL's `#/org/site/path`, so the app
mirrors its route there (`adapters/shell-url.js`): with a schema open, the chat's
path is `schemas/{name}`. The chat reads it when the panel opens, so an
already-open chat sees a new schema only after it's reopened.

## Storage

Schemas are stored one file per schema. A Helix 6 site keeps JSON files:
the SDK's document schema, which describes the whole content file,
`{ metadata, data }` (`adapters/schema-json.js`). A legacy site keeps DA
documents, compatible with the previous schema editor, with the JSON Schema in
a code block (`adapters/legacy/schema-html.js`):

```
/{org}/{site}/.da/forms/schemas/{name}.json   (Helix 6)
/{org}/{site}/.da/forms/schemas/{name}.html   (legacy)
```

The storage switch, `adapters/storage.js`, is the only module that knows the
backend of a site. It pings the AEM admin (`isHlx6` in `adapters/da-api.js`):
a Helix 6 site uses the source bus of api.aem.live (`adapters/source-bus.js`);
a site the AEM admin doesn't know (`404`) is a legacy site on the DA admin
(`adapters/legacy/da-admin.js`). Any other ping failure leaves the backend
unknown: nothing is read or written, the app shows "The storage of this site is
not known. Try again later. Your changes are not saved." and disables New
until a retry succeeds; the editor doesn't open the schema, so it can't save.

Helix 6 requests use the repository's shared per-site pacer
(`tools/shared/hlx6.js`): 5 counted requests per second, counting new URLs twice
for their preflights. When the reported site usage reaches 70% of its limit,
the next request waits at least a second, leaving room for other callers.
Pacing is per browser tab; the near-limit slowdown is what keeps several tabs
of one site apart. Pauses get a random spread of up to 10% (at most a second)
so paused tabs don't come back at the same moment.
The list appears before schema details are loaded in the background, three at a
time. Rows on or near the screen load first; the rest still load so search and
title sorting cover every schema. Titles are remembered in the browser's local
storage per schema version (`lastModified`), so a return visit shows them at
once; issue counts and upgrade notices are always read fresh. A row whose
details fail to load keeps its remembered title, and titles of schemas the site
no longer lists are forgotten when the list loads.
Configuration reads use the default fetch cache mode so the browser can reuse
preflights. The pacer also recovers from rate-limited preflights that
the SDK reports as synthetic network errors. Reads retry after a pause;
writes retry explicit 429s but not ambiguous network failures. A notification
explains when a busy site delays a request, and exhausted retries show a busy
error. A read that fails without an answer while the browser is offline says
the site couldn't be reached; a write that fails without an answer says the
change may or may not have been saved and to reload before trying again.
Legacy DA requests and backend-detection pings are not paced.

On a Helix 6 site, the editor shows the stored file as it is: the canvas has
the two fixed top fields `metadata` and `data` (`core/model/document.js`).
`metadata` is defined by the specification and read-only: a reference to the SDK's shared
metadata schema. The author designs the content inside `data`, which can be a
Group or a List. A new schema starts with the metadata and an empty `data`
titled "Data"; the schema title and the data title can differ. A file with
other metadata (for example copied or
renamed outside the app) opens with its metadata fixed and unsaved changes.

On a Helix 6 site, only `.json` files are schemas. Other files in the schemas
folder, such as `.html` files, are neither listed nor read: a schema without a
`.json` file doesn't exist.

A legacy site can still hold older data schemas from the previous editor: the
browse list flags them "Upgrade available", and one opens upgraded to a
document schema, stored with the next save (see the
[spec](docs/spec.md#document-schemas)). A site that
keeps its data schemas sets `sc.disableSchemaUpgrade` to `true` in the `flags`
sheet of its org or site DA config (the site overriding the org). Its data
schemas then open and save as they are, and new schemas and imports are data
schemas; its document schemas stay document schemas. Without the flag, the
upgrade is on. While the config can't be read (other than `404`, for example
`403`), nothing is upgraded. A Helix 6 site only opens document schemas: a
file in any other shape can't be opened, and an import there is always
upgraded, so the flag doesn't apply.

The app sends RUM events (`adapters/rum.js`, with `/tools/deps/rum.js`):

- `sc-legacy-backend` (target `/{org}/{site}`): the switch selects the legacy
  backend. Sent one time for each site and page load.
- `sc-upgrade-disabled` (target `/{org}/{site}`): the site sets
  `sc.disableSchemaUpgrade`. Sent one time for each site and page load.
- `sc-schema-create` (target `blank`, `import`, `ai` or `duplicate`): a schema
  is created, or the AI chat is opened to create one.
- `sc-schema-save` (target `/{org}/{site}`): an opened schema is saved, one
  time for each time it is opened.

Legacy code lives in `legacy/` folders, and its tests in
`test/tools/apps/schema-editor/legacy/`. Only `storage.js` and other legacy
modules may import it, also with a dynamic `import()` (lint enforces this), so
that retiring the legacy backend only deletes those folders. Each legacy
module and test file starts with `// LEGACY(step 1)` or `// LEGACY(step 2)`,
the retirement step that deletes it. A TODO note in `adapters/storage.js` lists
the other code each step removes. `npm run test:no-legacy` runs the tests
without the legacy folders (after step 2), and `npm run test:no-legacy-step1`
without the `LEGACY(step 1)` files (after step 1); CI runs both.

## Architecture

The code has three layers:

- **`core/`** holds all the logic. It is pure (no DOM, no network) and unit
  tested.
- **`adapters/`** talk to DA, the SC SDK and the shell.
- **`ui/`** holds the Lit views. They dispatch commands to one `SchemaStore`
  and have no editing rules of their own.

Start with the [developer guide](docs/README.md). It covers the mental model
and the rules. The [spec](docs/spec.md) covers the model, the JSON Schema
mapping, validation and storage. [Recipes](docs/recipes.md) explain how to
extend the editor.

### Dependencies

- [nx2](https://github.com/adobe/da-nx/tree/main/nx2) shared components and
  styles, loaded from `da.live`. Always import them as
  ``await import(`${getNx2()}/…`)`` (`ui/shared/nx.js`), never by a literal
  URL; lint enforces this. nx2 is expected to become nx, and then only
  `getNx2` changes.
- The Structured Content SDK, bundled with the app in `tools/deps/da-sc-sdk`
  from the pinned `@adobe/da-sc-sdk` devDependency. It is the single source of
  truth for what a schema and its data may be: the editor uses its
  `validateSchema`, `validateData`, `getSharedSchema` and `toDocumentSchema` and never re-implements
  their rules. The editor adds only authoring rules the SDK doesn't have.
- The DA app SDK: `https://da.live/nx/utils/sdk.js` (token, context).

## Development

```sh
npx eslint tools/apps/schema-editor test/tools/apps/schema-editor
npx stylelint "tools/apps/schema-editor/**/*.css"
node --test "test/tools/apps/schema-editor/**/*.test.js"
```

Run `aem up` and open the app with `?ref=local&nxver=2`:

```
https://da.live/app/adobe-rnd/aem-apps/tools/apps/schema-editor/schema-editor?ref=local&nxver=2#/{org}/{site}/schemas
```
