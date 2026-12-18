# SC Studio

An Experience Workspace app for authoring AEM Structured Content records in two
modes:

- **Visual editor (page mode):** open an external app by URL, select content on
  the page, and edit text in place or in the side panel while drafts update
  live.
- **SC Editor (record mode):** edit one record with all its fields beside live
  channel previews, metadata, versions, locales, and references.

## URLs

| Mode | URL |
|---|---|
| Visual editor | `https://da.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio` (optional `?app=<url-encoded address>`) |
| SC Editor | `https://da.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio#/<org>/<site>/<path-to-record>` |

Add `?ref=<branch>` to test a branch preview (`/` in the branch name becomes
`-`), or `?ref=local` when running locally with `aem up`.

## Features

### Visual editor (page mode)

- **Open an app:** enter an app URL (or pass `?app=`). SC Studio reads the
  `sc:site` meta tag from the page and lists the records on that page.
- **Edit in place:** in Edit mode, click marked elements to open the record in
  the Properties panel and edit text or rich text directly on the page.
- **Inspect and navigate:** switch between Properties, Outline, Files, Page
  metadata, and Versions in the right tool panel, switch device sizes, and
  preview or publish modified records with Send.
- **Origin guard:** an app can edit records only when its origin matches a URL
  in the site's `channels` sheet (or `localhost`).

### SC Editor (record mode)

- **Form and Outline:** mounts Experience Workspace's `<ew-form-fields>` on
  `@adobe/da-sc-sdk`, extended with pickers for references (`x-reference`),
  taxonomy tags (`x-taxonomy`), fragments (`"format": "fragment"`), uniqueness
  checks (`x-unique`), translatable markers (`x-translatable`), and assets.
- **Channel preview:** previews each channel configured in the site's
  `channels` sheet in Draft or Live mode, sized to its device preset.
- **Details panel:**
  - **Info:** Basic record status, location, schema link (opens in Schema
    Editor), history summary, and Metadata (`x-metadata` / `x-governance`).
  - **Versions:** save labelled versions, inspect edits, compare fields, and
    restore saved versions.
  - **Locales:** inspect and translate copies across sites using the site's
    `locations` sheet.
  - **References:** list records that use this record (`Used by`) and records
    it points to (`Uses`).

## Site configuration

### 1. Map a records folder (`editor.path`)

In the org or site config (`https://da.live/config#/<org>/` or
`https://da.live/config#/<org>/<site>/`), add an `editor.path` row for each
structured content folder:

| key | value |
|---|---|
| `editor.path` | `/<org>/<site>/<folder>=/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio#` |

Keep the trailing `#`. Relative values stay on the Experience Workspace host
framing the app (`da.live` or `author.aem.live`).

### 2. Configure channel previews (`channels` sheet)

In the site config (`https://da.live/config#/<org>/<site>/`), add a `channels`
sheet (a `previews` sheet also works) with one row per channel:

| schema | label | url | device |
|---|---|---|---|
| `offer` | App · offer | `https://my-app.example/?tier={tier}&cf={path}` | `desktop` |
| `offer` | Website · offer page | `https://main--{site}--{org}.aem.{tld}{path}` | `desktop` |

- **`schema`:** model name. Leave empty to match every model.
- **`url`:** must use `https://` (`http://localhost` is allowed when SC Studio
  runs on `localhost`). Supported tokens: `{tier}` (`preview` or `live`),
  `{tld}` (`page` or `live`), `{path}`, `{slug}`, `{org}`, `{site}`.
- **`device`:** `phone` (default), `tablet`, `desktop`, `kiosk`, or `car`.

Sites without a `channels` sheet still open the record form without a preview
frame.

## Make an app editable in page mode

Add the site meta tag, the bridge script, and Universal Editor attributes to
the app:

```html
<meta name="sc:site" content="<org>/<site>">
<script src="https://main--aem-apps--adobe-rnd.aem.live/tools/apps/sc-studio/bridge.js" defer></script>

<article data-content-path="/offers/spring-sale">
  <h3 data-aue-prop="headline" data-aue-type="text" data-aue-label="Headline">...</h3>
  <div data-aue-prop="body" data-aue-type="richtext" data-aue-label="Body">...</div>
  <img data-aue-prop="image" data-aue-type="media" data-aue-label="Image" src="...">
</article>
```

- `data-content-path` is the site-relative record path without `.html` or
  `.json`.
- `data-aue-type` supports `text`, `richtext`, and `media`.
- If app attribute names differ from schema field names, map them with
  `<script type="application/json" id="sc-bridge-config">{"props":{"appProp":"schemaField"}}</script>`.
- Listen for `window.addEventListener('sc:draft', (e) => ...)` to react to live
  draft updates (`e.detail` contains `{ path, data }`).

See [docs/spec.md](docs/spec.md) for the full `bridge.js` message protocol,
live draft messages, metadata storage paths, and helper scripts.

## Helper scripts and templates

- `scripts/setup-site.mjs`: dry-run / apply helper for `editor.path` and
  `channels` configuration.
- `scripts/add-metadata.mjs`: dry-run / apply helper to attach an
  `x-governance` metadata schema using `templates/metadata.schema.json`.
- `scripts/translation-rules.mjs`: dry-run / apply helper to add
  do-not-translate rules for models to `.da/translate.json`.
- `templates/blocks/da-form/`: starter Edge Delivery Services block to strip
  bookkeeping rows and read structured content records with `readRecord()`.

## Development

Read [docs/README.md](docs/README.md) for the architecture and layering rules,
[docs/spec.md](docs/spec.md) for contracts, and [docs/recipes.md](docs/recipes.md)
for extension guides.

```sh
npm test
npm run lint
npm run license:check
```

Note: the Structured Content query/delivery workers (`sc-api` and `da-sc`) are
experimental endpoints.
