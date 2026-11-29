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
The site's name, with a globe, opens the site dialog to switch to another site. On a phone-width canvas search moves to a second row of the bar; in the editor, the Build/Components/Code switch does the same.
Clicking the Title, Name or Modified heading sorts by it, newest/Z-A first, and again reverses it.
A row with errors or warnings shows an alert icon. Clicking it shows the count ("3 errors") with an **Open issues** button that opens the schema on its Issues tab.
**New** starts a schema from blank or from pasted JSON.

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
- **Code**: the whole schema as JSON text, to edit by hand or paste into.
  Valid text applies as you type (one undo step per burst, so the header's
  Undo works here too); fields keep their identity by key, so the selection
  and Build's state survive. Invalid text is reported after a short pause or
  on leaving the editor, with the line marked, and listed in Issues as a
  **Schema JSON** issue that blocks saving (clicking it returns to the line);
  the schema keeps its last valid version until it is fixed, and the text
  waits for you if you switch pages without changing anything else. Here
  Issues names each element by its place in the JSON
  (`/$defs/Card/properties/title`) and gives every issue's line and column
  in the text; clicking either jumps to that line, flashes it and puts the caret there.
  Enter keeps the indent; **Format** reindents
  it and the copy button copies it. The panel shows only Issues, and clicking
  one opens its page.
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
- **Build / Components / Code**: the header's pages. The whole file's JSON is the
  schema's own Properties › Code (click the title to select it), and editable on Code.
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

On a Helix 6 site, the editor shows the stored file as it is: the canvas has
the two fixed top fields `metadata` and `data` (`core/model/document.js`).
`metadata` is defined by Adobe and read-only; it names the schema after its
file. The author designs the content inside `data`, which can be a Group or a
List. A new schema starts with the metadata and an empty `data`. The schema's
title follows the data title. A file with other metadata (for example copied or
renamed outside the app) opens with its metadata fixed and unsaved changes.

On a Helix 6 site, the app doesn't read or write an `.html` schema. The list
shows it with the mark "Must be migrated", and opening, saving, duplicating,
copying or deleting it shows "This content uses the old HTML format. The SC
team must migrate it to JSON before you can open it." instead
(`adapters/legacy/migration-check.js`). A schema opened by its link is missing
only if neither file is there (`404`); when the `.html` file can't be checked,
the app says so and doesn't offer to create it. The app never converts it; the
SC team migrates the files.

The app sends RUM events (`adapters/rum.js`, with `/tools/deps/rum.js`) that
tell when the legacy code is still used: `sc-legacy-backend` when the switch
selects the legacy backend (target `/{org}/{site}`), and `sc-legacy-html` when
the migration check finds an `.html` schema (target: its path). Each is sent
one time for each target and page load.

Legacy code lives in `legacy/` folders, and its tests in
`test/tools/apps/schema-editor/legacy/`. Only `storage.js` and other legacy
modules may import it, also with a dynamic `import()` (lint enforces this), so
that retiring the legacy backend only deletes those folders. Each legacy
module and test file starts with `// LEGACY(step 1)` or `// LEGACY(step 2)`,
the retirement step that deletes it; the other lines a step removes have the
same mark. `npm run test:no-legacy` runs the tests without the legacy folders
(after step 2), and `npm run test:no-legacy-step1` without the `LEGACY(step 1)`
files (after step 1); CI runs both.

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
  `validateSchema`, `validateData` and `getSharedSchema` and never re-implements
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
