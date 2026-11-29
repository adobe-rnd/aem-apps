# Schema Editor: spec

What the editor reads, edits and writes. The Structured Content subset of JSON
Schema is defined in the SC SDK's
[schema spec](https://github.com/adobe/da-sc-sdk/blob/main/docs/schema-spec.md).
That spec is the source of truth for rules R1–R11, the supported keywords and
`x-semantic-type`. This page does not repeat it. It describes how the editor
maps that subset onto its own model.

## The round trip

![Round trip on two paths. Helix 6: the .json file, checked with isDocumentSchema, becomes the authoring model as a whole and is saved as is. Legacy: the JSON Schema in the .html document's code block becomes the model and is wrapped back on save. The SC SDK and the editor's own checks run on every edit](diagrams/round-trip.svg)

| Step | Module | Guarantee |
|---|---|---|
| Read | `adapters/schemas.js`, `adapters/schema-json.js`, `adapters/legacy/schema-html.js` | Helix 6: reads the whole document schema, as stored; anything the SDK (`isDocumentSchema`) doesn't take for one is an error. Legacy: takes the JSON out of the document's single `<pre><code>`. Returns an error for anything that is not a schema. |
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
  document,                   // Helix 6: root is the document schema, see below
}
```

### Helix 6 document schemas

On Helix 6 the model is the whole stored file (`core/model/document.js`): the
root Group holds two fixed fields, `metadata` and `data`, and nothing else.

- `metadata` is defined by Adobe: the SDK's `toDocumentSchema` builds it, with
  `schemaName` (an enum of the file name) and `title`. It is read-only: no
  field can be added to, removed from, moved in or edited in it.
- `data` is the content schema the author designs. It can't be removed,
  renamed or moved, but it can switch between a Group and a List
  (`changeDataKind`), and its fields are fully editable.
- No field can be added at the top. Components stay in the root `$defs`.
- The schema's title is a copy of the data title, as `toDocumentSchema`
  makes it: editing either title sets both, in one undo step.
- A new schema starts with the metadata and an empty `data`. Create,
  duplicate and import set `schemaName` to the file name in the model.
  Import takes a schema file or a data schema. A file with `metadata` (or
  only a required `data`) at its top that isn't a document schema
  (`isBrokenDocument`) is imported from its `data`, or refused when `data`
  isn't a schema.
- A stored file whose metadata or title isn't what the SDK gives it (copied
  or renamed outside the app, or made by another tool) opens repaired
  (`repairDocument`), with unsaved changes and a notice, so a save keeps the
  fix. `data`, `$defs` and the other root keys don't change.
- `core/model/commands.js` refuses every edit that breaks these rules; the
  canvas, card menus, keys, drag and drop and Properties don't offer them.
  A Code page edit that breaks them is an error (`document-shape`,
  `document-metadata`, `document-title`), which blocks saving.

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
palette element names the version):

```
https://headless.adobe.net/schemas/shared/{image|file}/versions/1.0.0
```

- The value is an object: `src` (an http(s) URL or a path starting with `./`) and, for
  Image, `alt`. The SDK fixes this shape; the editor never writes `type` or
  `properties` next to the `$ref`.
- Only `title`, `description`, `readOnly`, `default` and `required` sit next to
  it. `required` may list the optional properties of the shared schema
  (Image: `alt`) to make them required; Properties shows it as "Require alt text".
- Other keywords are kept as extras; the SDK decides which it ignores and
  which it rejects.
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
- `metadata` and `section-metadata` are reserved (R10); a derived key becomes
  `metadataField`.
- A new field derives its key from its label.
- Once saved, the key is locked (`lockKeys`) and no longer follows the label.
  Renaming a saved key would orphan the content already stored under it, so
  the author must confirm before unlocking it.

## Validation

| Layer | When | Covers |
|---|---|---|
| SC SDK (`core/model/sdk.js`) | Every edit | `validateSchema` on the serialized JSON, mapped back onto nodes; `validateData` on defaults |
| `lint` (`core/model/lint.js`) | Every edit | Authoring rules the SDK doesn't have: keys and component names, labels, empty groups, choices, ranges, component cycles, a non-Group root, references outside `$defs`, and hints about keywords with no effect |
| `breakingChanges` (`core/model/compat.js`) | Every edit, once saved | Changes that content saved with the last saved schema may not survive (see below) |

The SDK is the single source of truth for what is valid: the editor never
re-implements its rules, and its own rules never repeat an SDK check.

Every issue has the same shape:

```js
{ code, severity, message, nodeId, schemaPath, defId?, field? }
```

- `severity` is `error`, `warning` or `info`. Errors block saving.
- `field` points at the Properties control that shows the issue inline.
- Breaking changes add `where`, the field's labels ("Author › Name"), for the save confirmation.

### Breaking changes

Content is stored by key path, so `breakingChanges` compares the model with the
last saved one path by path, through component references. A field deleted and
re-added under the same key counts as changed. It reports `breaking-*`
warnings, listed first in Issues in their own "Breaking changes since last
save" section, and Save asks the author to confirm them (`saveSchema` in
`ui/shared/actions.js`). Saving makes the new schema the baseline. It compares
schemas only, not stored documents.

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
  single `<pre><code>` block.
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
- **Code** (mode id `schema`) shows the whole schema as JSON text (`ui/author/schema-json.js`).
  Text that parses to a JSON object replaces the model through `replaceSchema`
  (`core/model/commands.js`), coalesced into one undo step per burst of typing.
  `reconcile` (`core/model/reconcile.js`) keeps the old node ids, matching
  defs by name, fields by key and array items by position, so the selection
  survives. Text that doesn't parse (`core/json-text.js`) changes nothing and
  is reported, with its line, after a pause or on blur. The store keeps that
  text (`jsonDraft`, dropped once the model changes) and its problem as an
  `invalid-json` error issue with a `text` location, so it is listed in Issues,
  blocks saving, and `revealText` brings the caret back to it. On this page,
  while the text is valid, Issues locates each issue in it (`store.textAt`
  with `issuePointer`, via `pointerLocator` in `core/json-text.js`): the
  keyword it is about, else its element's key. The line and column link
  there, and so does the element, which Issues names by its pointer here and
  by its labels (`breadcrumb`) elsewhere. The tool panel offers only Issues.

The page decides which nodes are shown and what can be selected. When a
selection is not shown on the current page, it moves to the nearest node that
is. The Code page shows no nodes, so it keeps the selection for the other pages.
