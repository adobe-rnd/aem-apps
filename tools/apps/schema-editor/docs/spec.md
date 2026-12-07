# Schema Editor: spec

What the editor reads, edits and writes. The Structured Content subset of JSON
Schema is defined in the SC SDK's
[schema spec](https://github.com/adobe/da-sc-sdk/blob/main/docs/schema-spec.md).
That spec is the source of truth for rules R1–R11, the supported keywords and
`x-semantic-type`. This page does not repeat it. It describes how the editor
maps that subset onto its own model.

## The round trip

![Round trip on two paths. Helix 6: the .json file, checked with the SDK's validateSchema, becomes the authoring model as a whole and is saved as is. Legacy: the JSON Schema in the .html document's code block becomes the model and is wrapped back on save. The SC SDK and the editor's own checks run on every edit](diagrams/round-trip.svg)

| Step | Module | Guarantee |
|---|---|---|
| Read | `adapters/schemas.js`, `adapters/schema-json.js`, `adapters/legacy/schema-html.js` | Helix 6: reads the whole document schema, as stored; anything the SDK's `validateSchema` reports as `missing-document-schema` (an older data schema, or one whose `metadata` isn't the shared metadata) is an error, and the schema doesn't open. Legacy: takes the JSON out of the document's single `<pre><code>`; an older data schema there is read too, and upgraded when it opens (unless the site sets `sc.disableSchemaUpgrade`). Returns an error for anything that is not a schema. |
| Parse | `core/model/parse.js` | Never throws. Unknown keywords go to `extras` on their node. Nodes it can't model become `unsupported` and keep their `raw` JSON and a `reason`. |
| Serialize | `core/model/serialize.js` | Writes `extras` and `raw` back unchanged. Ids are dropped. Key order is stable, so `stringifySchema` can detect unsaved changes. |
| Save | `adapters/schemas.js`, `adapters/schema-json.js`, `adapters/legacy/schema-html.js` | Writes the same document shape it reads. Helix 6: writes the model's JSON as is, so the canvas, View JSON and the file always agree. Legacy: puts the JSON in the `<pre><code>`. |

A schema the editor does not fully understand still opens. It keeps the parts
it can't model, flags them, and saves them back untouched.

## Model

```js
{
  version: 1,
  name,                       // the file name
  root,                       // a Group or a List node (R11)
  defs: [{ id, name, node }], // components → $defs
  rootExtras: { $schema },    // $schema, $id, $vocabulary
  document,                   // root is the document schema, see below
}
```

### Document schemas

On Helix 6 and on legacy (Helix 5) sites the model is the whole stored file
(`core/model/document.js`): the root Group holds two fixed fields, `metadata`
and `data`, and nothing else. New schemas, copies and imports are document
schemas on both, unless a legacy site opts out of the upgrade (below).

- `metadata` is defined by the specification: a `$ref` to the SDK's shared metadata
  schema (`schemaName`, `title`), titled "Metadata", as `toDocumentSchema`
  builds it. It is read-only: nothing in it can be added, removed, moved or
  edited.
- `data` is the content schema the author designs. It can't be removed,
  renamed or moved, but it can switch between a Group and a List
  (`changeDataKind`), and its fields are fully editable.
- No field can be added at the top. Components stay in the root `$defs`.
- The schema's title and the data title are separate. A new schema has the
  title it was created with and an empty `data` titled "Data"; an imported
  data schema keeps its title for the schema, and its `data` is titled
  "Data". The author can rename either.
- Import takes a schema file or a data schema. A file with `metadata` (or
  only a required `data`) at its top that isn't a document schema
  (`isBrokenDocument`) is imported from its `data`, or refused when `data`
  isn't a schema. An import that isn't a document schema is always upgraded,
  without an opt-out: the dialog says so (`importNotice`) and, for a data
  schema, shows the same before → after outline as the upgrade notice below
  on a review step: Create becomes Next, and the review offers Back and Create.
- A stored file whose fixed parts aren't what the SDK gives it (copied
  or renamed outside the app, or made by another tool) opens repaired
  (`repairDocument`), with unsaved changes and a notice, so a save keeps the
  fix: `metadata` is the SDK's, the root `required` lists `metadata` and
  `data`, and a root `additionalProperties` is `false`. An imported document
  schema gets the same fixes. `data`, `$defs` and the other root keys don't
  change.
- A legacy site can still hold older data schemas from the previous editor,
  without `metadata` and `data`. The SDK only warns about them (`missing-document-schema`), so the
  browse list flags them "Upgrade available". One opens upgraded
  (`toDocument`) with unsaved changes and a notice with one "Got it" button.
  The notice shows a before → after outline of the field labels
  (`upgradeOutline`, the first three, then "N more fields"). The next save
  stores it as a document schema. A root List becomes a List `data`, so
  documents keep their `data` array; it keeps the schema's title (forms
  label its entries with it), where a Group `data` is titled "Data". A root that only references a component
  (`"$ref": "#/$defs/Page"`) whose type is Group or List is wrapped the same
  way: `data` keeps the reference, and the outline lists the component's
  fields. One whose root is neither a Group nor a List can't be wrapped, and
  opens as is. A schema whose `metadata` isn't the shared metadata
  (`schemaKind` `broken`) opens with it replaced, its `data` unchanged, and a
  notice that says so, without an outline. On Helix 6 only document schemas
  open: a file in any other shape can't be read (above).
- A legacy site opts out of the upgrade with `sc.disableSchemaUpgrade` set to
  `true` in the `flags` sheet of its org or site DA config (the site
  overriding the org; `adapters/storage.js`). Its repository then gives
  `document` only for document schemas, and `layout` none: data schemas open
  and save as they are, without the badge, and new schemas, copies of data
  schemas and imports are data schemas. An imported schema is kept as it is:
  one with `metadata` and `data` gets a warning that upgrades are turned off
  (`importNotice`). Document schemas stay document schemas. Without
  the flag the upgrade is on; while the config can't be read (other than
  404), nothing is upgraded. A Helix 6 site ignores the flag and doesn't read
  it: it only opens document schemas, and its imports are always upgraded.
- The editor's Issues don't list the SDK's `missing-document-schema`
  warning: a document model never has it, and the upgrade handles the rest.
- `core/model/commands.js` refuses every edit that breaks these rules; the
  canvas, card menus, keys, drag and drop and Properties don't offer them.
  The lint errors `document-shape` and `document-metadata` guard saving all
  the same.

### Nodes

- **Every node:**
  - `id` exists only for the session.
  - `kind` is one of `string`, `number`, `integer`, `boolean`, `object`,
    `array`, `ref`, `shared` or `unsupported`.
  - Also: `title`, `description`, `default`, `readOnly`, `extras`.
- **Fields of a Group** also carry:
  - `key`, the property name.
  - `required`.
  - `keyLocked`, set once the key has been saved.
  - `keyManual`, set once the key no longer follows the title (typed by the
    author, or loaded from a file).
- **Kind-specific fields:**

  | Kind | Fields |
  |---|---|
  | `string` | `variant` |
  | `object` | `children` |
  | `array` | `item` |
  | `ref` | `refDefId` |
  | `shared` | `variant` (the shared schema's name), `sharedVersion`, `requiredProperties` |
  | `unsupported` | `raw`, `reason` |

Elements are what authors pick. They are views over `kind` + `variant`, all
in one table, `ELEMENTS` in `core/model/elements.js`:

| Element | Node | JSON Schema |
|---|---|---|
| Text | `string` | `type: string` |
| Long text | `string`, `long-text` | `+ x-semantic-type: long-text` |
| Rich text | `string`, `rich-text` | `+ x-semantic-type: rich-text` |
| Choice | `string`, `choice` | `+ enum` |
| Date, Time, Date & time | `string`, `date` / `time` / `date-time` | `+ format` |
| Number, Whole number | `number`, `integer` | `type`, `minimum`, `maximum` |
| Yes / No | `boolean` | `type: boolean` |
| Group | `object` with `children` | `properties`. `required[]` is built from the children's flags. |
| List | `array` with `item` | `items`, `minItems`, `maxItems` |
| Component use | `ref` with `refDefId` | `$ref: '#/$defs/<name>'`. Only `title` and `description` sit next to it. |
| Image, File | `shared`, `image` / `file` | `$ref` to the SDK's shared schema (below) |

Text, Long text and Rich text also take `minLength`, `maxLength` and `pattern`.
For Rich text they count the stored HTML, tags included, as the SDK does.
`enum` and `format` win over `x-semantic-type`; an unknown semantic type is
kept as an extra and the field stays Text.
Properties only switches between Text, Long text and Rich text
(`switchableElements`): they store the same string, so content, default, length
and pattern carry over. Other elements store different values, so existing
content and the default may no longer fit; to change those, delete the field
and add a new one.

### Assets (shared schemas)

Image and File reference schemas the SC SDK owns, by their `$id`
(`core/model/shared.js` reads them with the SDK's `getSharedSchema`; the
palette element names the version, so new fields get the newest one):

```
https://headless.adobe.net/schemas/shared/{image|file}/versions/1.1.0
```

- Fields of an older version (1.0.0) open and save unchanged.
- The value is an object: `src` (the URL or path of the asset; 1.0.0 only allows an
  http(s) URL or a `./media` path) and, for Image, `alt`. The SDK fixes this shape; the editor never writes `type` or
  `properties` next to the `$ref`.
- Only `title`, `description`, `readOnly`, `default` and `required` sit next to
  it. `required` may list the optional properties of the shared schema
  (Image: `alt`) to make them required; Properties shows it as "Require alt text".
- Other keywords are kept as extras; the SDK decides which it ignores and
  which it rejects. Each rejected keyword is its own error, with a Remove
  button (`core/model/sdk.js`).
- An unknown shared schema or version stays unsupported and is kept as-is;
  the SDK reports it.
- A default is kept and checked, but not edited in Properties.

### Components

A component is one entry in `$defs`. Components are referenced by `id` inside
the model and by name only in JSON, so renaming a component is a single edit.

- A component may use other components.
- A component can't contain itself, directly or through other components.
  The form editor can't render recursive schemas.
- Fields never move into or out of a component. Its fields are edited only on
  the Components page.

### Keys

- A key must be non-empty, unique among its siblings, start with a letter and
  use only letters, digits and hyphens (R9).
- A new field derives its key from its label.
- Once saved, the key is locked (`lockKeys`) and no longer follows the label.
  Renaming a saved key would orphan the content already stored under it, so
  the author must confirm before unlocking it.
- A saved key that breaks R9 (`display_value`) is a warning, not an error:
  documents may already store content under it. Changing the key makes it an
  error again. The node's `savedKey` tells the two apart.

### Labels

- Every field needs a label (R4). A new field without one is an error.
- A saved field without a label is a warning, so live schemas stay
  saveable: forms show its key, or the list's label for a list item. The
  `savedUntitled` flag marks it until the label is edited.
- The SDK reports the same two cases as `invalid-key` and `missing-title`
  warnings; the editor hides them (`HANDLED` in `core/model/sdk.js`) since
  `lint` reports them per node.

## Validation

| Layer | When | Covers |
|---|---|---|
| SC SDK (`core/model/sdk.js`) | Every edit | `validateSchema` on the serialized JSON, mapped back onto nodes; `validateData` on defaults |
| `lint` (`core/model/lint.js`) | Every edit | Authoring rules the SDK doesn't have: keys and component names, labels, empty groups, choices, ranges, component cycles, a non-Group root, references outside `$defs`, and hints about keywords with no effect |
| `breakingChanges` (`core/model/compat.js`) | Every edit, once saved | Changes that content saved with the last saved schema may not survive (see below) |

The SDK is the single source of truth for what is valid: the editor never
re-implements its rules, and its own rules never repeat an SDK check. Keys
and labels are the exception: the editor checks them itself to tell saved
fields from new ones (see Keys and Labels).

Every issue has the same shape:

```js
{ code, severity, message, nodeId, schemaPath, defId?, field?, keyword? }
```

- `severity` is `error`, `warning` or `info`. Errors block saving.
- `field` points at the Properties control that shows the issue inline: an
  error, or else a warning, in place of the control's help text. The other
  issues show in the callout at the top of Properties.
- `keyword` names the unsupported keyword (an extra) an issue is about; its
  callout notice has a Remove button. Properties has no other place for
  extras: the ones the editor keeps on purpose (`$schema` on `data`,
  `additionalProperties` on a document's root) have no issue and aren't shown.
- Breaking changes add `where`, the field's labels ("Author › Name"), for the save confirmation.

### Breaking changes

Content is stored by key path, so `breakingChanges` compares the model with the
last saved one path by path, through component references. A field deleted and
re-added under the same key counts as changed. It reports `breaking-*`
warnings, listed first in Issues in their own "Breaking changes since last
save" section, and Save asks the author to confirm them (`saveSchema` in
`ui/shared/actions.js`). Saving makes the new schema the baseline. It compares
schemas only, not stored documents. A saved schema without fields, such as a
new Blank schema, holds no content, so nothing is compared with it.

| Code | When |
|---|---|
| `breaking-removed` | A field is deleted, renamed, or moved into or out of a group |
| `breaking-type` | A field's element changes, or a Number becomes a Whole number |
| `breaking-choice` | Text becomes a Choice, or a choice is removed |
| `breaking-format` | Text becomes a date or time, the date or time format changes, or rich text becomes plain text |
| `breaking-limit` | A length, number or item limit tightens, or a pattern is added or changed |
| `breaking-required` | A field becomes required, a required field is added to an existing group, or an image or file requires a new property |

Safe changes aren't reported: new optional fields, labels, descriptions and
order, looser limits, new choices, Whole number to Number, and Choice or date to Text.

## Storage

```
/{org}/{site}/.da/forms/schemas/{name}.json   (Helix 6)
/{org}/{site}/.da/forms/schemas/{name}.html   (legacy)
```

- One file per schema. The storage switch (`adapters/storage.js`) picks the
  format of the site's backend.
- Helix 6: the SDK's document schema, pretty-printed JSON
  (`application/json`). It describes the whole content file,
  `{ metadata, data }`: `data` is the schema the author designs, `metadata`
  names the schema (`schemaName`, from the file name). The canvas, View JSON
  and the file show the same schema.
- Legacy: one DA document. The JSON sits, pretty-printed, in the document's
  single `<pre><code>` block. It is the same document schema, except for
  older data schemas not saved since (see Document schemas).
- The da.live form editor and the GraphQL app read these same files, so the
  paths and the shapes must not change.
- The file name is the schema's id: `[a-z0-9-]`, unique per site.

## Screens and pages

| Route | Screen |
|---|---|
| `#/{org}/{site}/schemas` | Browse: list, search, sort, create, duplicate, delete |
| `#/{org}/{site}/schemas/{name}` | Author |

`#/{org}/{site}` and the earlier `#/{org}/{site}/{name}` still resolve; the app replaces them
with these routes.

The Author screen has three pages (`core/session/modes.js`):

- **Build** shows the schema's tree. Component uses appear as locked previews, and an asset
  (Image, File) lists its SDK fields as locked rows, marked Required when it requires them.
  A row's ⋯ menu offers Add below, which adds after it in its Group. Every add menu (Add below,
  empty zones' Add/Choose, the inspector's Choose item) is the same searchable picker.
- **Components** shows one component at a time as an editable tree.

The page decides which nodes are shown and what can be selected. When a
selection is not shown on the current page, it moves to the nearest node that
is.
