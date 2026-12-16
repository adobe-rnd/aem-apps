# SC Studio: spec

What Studio reads, writes and sends. Records are Structured Content: their schema subset,
validation and storage format are the SC SDK's
([schema spec](https://github.com/adobe/da-sc-sdk/blob/main/docs/schema-spec.md)); this page
doesn't repeat them. Everything here is a contract: other apps (EW's form, content delivery,
customer apps) read the same data and messages.

## URLs

`sc-studio.html` is served at `https://da.live/app/adobe-rnd/aem-apps/tools/apps/sc-studio/sc-studio`.

| URL | Opens |
|---|---|
| `…/sc-studio#/<org>/<site>/<path>` | record mode: that record (`<path>` without `.html`) |
| `…/sc-studio?app=<url>` | page mode: the app at `<url>` |
| `…/sc-studio?app=<url>&record=<path>` | page mode, with that record open in Properties |
| `…&from=<url>` (record mode) | the app page "Open in visual editor" goes back to |
| `…?ref=<branch>` | SC Studio code from a branch (`/` becomes `-`); `ref=local` from `aem up` |

The URLs are built in `core/routes.js` (`studioRecordUrl`, `studioPageUrl`), with the ref the
page runs on, so a link keeps the branch.

## Records

| What | Where (in the site's EW source) | Written by |
|---|---|---|
| A new record (Helix 6) | No `.json` yet (or an empty one): Studio asks for its model, the site's `.da/forms/schemas/*.json` that the SDK's `validateSchema` takes for document schemas, and starts it as `{ metadata: { title: <file name>, schemaName }, data: {} }`, saved on its first edit, as EW's form does. The record switcher's New record opens one | `sc-studio.js` (`chooseModel`), `ui/new-record/` |
| A record | `/<path>.html`: the SDK's HTML (`convertJsonToHtml`) of `{ metadata, data }`. Helix 6 sites: `/<path>.json` on the Source Bus, `{ metadata, data }` as is, without empty data values (blank text, null, empty lists and objects; `0` and `false` kept), as EW's form writes it. Its status, Preview, Publish and versions are on `<path>.json` too | `adapters/record-repository.js` (`core/model/record-json.js`) |
| Its model | `/.da/forms/schemas/<name>.html` (read only; edited in Schema Editor). Helix 6 sites: `<name>.json` on the Source Bus | n/a |
| Internal metadata (`x-internal` fields) | `/.metadata/<path>.html`, never previewed or published | `sc-studio.js` (Info › Metadata) |
| Governance (the model's `x-governance` form) | `/.governance/<path>.html`, never previewed or published | `sc-studio.js` (Info › Metadata) |
| Uploaded images | Helix 6 sites: the media bus, kept as `./media_…`; others: where EW's uploader puts them, beside the record | `ui/form/image-source.js` (`postMedia`) |

`metadata` holds `schemaName`, `title` and the model's delivered metadata fields
(`x-metadata`, see `core/model/metadata-schema.js`).

**Preview and Publish** call AEM's admin API (`https://admin.hlx.page`) with
`x-content-source-authorization`. Publishing first saves a version (EW's version API), then
asks the Structured Content API to reindex that record's path on each tier it went to
(`POST …/<tier>/<org>/<site>/query.json` with `{ paths: [path] }`).

## Site config

Read from the site's EW config (`https://admin.da.live/config/<org>/<site>`). The org's config is read too, only for the AEM Assets repository image fields use. A Helix 6 site's config is `https://api.aem.live/<org>/sites/<site>/config/editor/da.json`, one list of rows per sheet (`{ channels: [...], locations: [...] }`), as EW reads and writes it (da-nx `config.get`); Studio reads it as the same named sheets (`adapters/site-config.js`). Its `editor.path` rows are there too: on Helix 6 EW reads them from the site's config only.

**`channels`** sheet (or the older `previews`): one row per place a record shows.

| Column | Meaning |
|---|---|
| `schema` | the model it shows; empty means every model |
| `label` | its name in the channel picker |
| `url` | its address, with tokens: `{tier}` (`preview` or `live`), `{tld}` (`page` or `live`), `{path}`, `{slug}`, `{org}`, `{site}` |
| `device` | `phone` (390×844), `tablet` (820×1180), `desktop` (1280×800), `kiosk` (1080×1920) or `car` (1280×480) |

Page mode lets an app edit only when its origin is a channel's `url` origin, or `localhost`.

**`locations`** sheet (read only): Multi-site Management's own, one row per location folder.
Studio reads `path`, `language`, `label`, `source` (a folder in the site; `site:/path` isn't
followed), `actions` (`translate` lets Studio translate into it) and `missingPages` (`linked`:
the location serves its source's record until it has its own copy). See
`core/model/locations.js`.

## Model annotations

Studio reads these from the raw schema; the SDK ignores them (`core/model/annotations.js`,
`core/model/fragments.js`). They change how a field is edited, never what is stored; `x-translatable` (and the reference,
tag and asset annotations) also decide what Translate sends (see Translating a record).

| Annotation | On | In the form |
|---|---|---|
| `"x-reference": { "schemas": [...] }` | a string | EW's picker over the site's published records of those models, with Open |
| `"x-taxonomy": { "path", "category" }` | a list of strings | the taxonomy sheet's tags in that category, as EW's switches |
| `"x-unique": true` | a string | a warning when another published record of the model has the value |
| `"x-translatable": true` | a field | a Translatable badge; once any field has it, Translate sends only marked fields |
| `"format": "fragment"` | a string | Choose: the AEM Apps fragment picker |
| `"x-semantic-type": "asset"`, or a name like `image` | a string | EW's asset field, the URL as its value |

Older schemas wrote `"x-semantic-type": "reference"` and `"tags"`; they still read.

### Resolving references (prototype)

A reference stores the linked record's site path. The SC SDK has no reference type, so delivery
returns the path and each app fetches the linked record itself. `core/model/references.js`
resolves them the way headless CMSs return linked entries: the record unchanged, plus
`references` (each linked record by path) and, only when some can't be read, `unresolved`.

```json
{
  "metadata": { "schemaName": "landing-page" },
  "data": { "sections": [{ "type": "alert", "alert": "/content/alerts/spring-notice" }] },
  "references": { "/content/alerts/spring-notice": { "metadata": { "schemaName": "alert" }, "data": { "title": "…" } } },
  "unresolved": [{ "from": "/content/landing-pages/spring-campaign", "pointer": "/data/sections/3/alert", "path": "/content/alerts/gone" }]
}
```

- Up to three links away (`depth`, default 1), each record read once, a link back to the record
  ignored, at most 50 linked records per resolve. Only site paths are followed (`isRecordPath`).
- Linked records are read from delivery on a tier (`adapters/references.js`): the da-sc worker,
  or on a Helix 6 site (the admin ping says so) the site's own `<path>.json`. A failed ping
  counts as not Helix 6.
- In Studio: for a model with reference fields, the form's **JSON preview** shows the record,
  then `references` resolved two links away from the live tier, each in the record's own location
  first (core/model/locations.js). Nothing is saved.
- Apps that read the path keep working; `references` is additive.
- A linked record found in another location than the stored path carries that `path` in its
  `references` entry (`{ path, metadata, data }`).

### Translating a record (early access)

The record's Locales panel translates the open record into a location whose `actions` include `translate`
(`adapters/translate.js`). It never writes the open record, only another location's copy, at
the same path in that location.

- **Sent:** the record's `metadata.title` and each text value its model allows
  (`core/model/translation-rules.js`, `translatableTexts`): strings with no `enum`, `format`,
  `pattern` or reference, tag or asset annotation, lists of them, an Image's `alt`. They go to
  EW's translation service, `POST https://translate.da.live/translate/google/<org>/<site>`, as
  form data `data` (HTML, one `<div id="t<n>">` per text, at most 5000 characters a request),
  `fromlang`, `tolang` (the base language; Chinese keeps its script), with the author's IMS
  token. The service answers `{ translated }`.
- **Written:** the copy, `/<location>/<path>.html` (`.json` on Helix 6 sites), as Studio saves
  any record. A location that has its own copy is refused, unless its copy is older than the
  source's (Retranslate), which saves a version of the copy first and stops if it can't.
- **Paced:** the Locales panel asks AEM for each copy's status at most 4 at a time and 5
  requests a second per site (`core/rate-limit.js`).
- `scripts/translation-rules.mjs` (run by hand, dry run first) adds the same fields as
  do-not-translate rules to the site's `/.da/translate.json` (`custom-doc-rules` sheet), for EW's
  own translation app and Multi-site Management.

## The bridge (page mode)

External apps load `https://main--aem-apps--adobe-rnd.aem.live/tools/apps/sc-studio/bridge.js`. It
is a classic script with no dependencies, inert unless SC Studio frames the page. Its markup uses
Universal Editor attributes:

```html
<meta name="sc:site" content="<org>/<site>">
<article data-content-path="/offers/spring-sale">
  <h3 data-aue-prop="headline" data-aue-type="text" data-aue-label="Headline">…</h3>
</article>
```

`data-aue-type` is `text`, `richtext` or `media`. When the app's names differ from the
record's fields: `<script type="application/json" id="sc-bridge-config">{"props":{"appName":"field"}}</script>`.

Messages, all with `v: 1`, by `postMessage` between the app's frame and Studio:

| From | Message | Data |
|---|---|---|
| app | `sc:ready` | none |
| app | `sc:page` | `{ site, url, records, labels, outline, head }` |
| app | `sc:select` | `{ path, field, label, kind, inline }` |
| app | `sc:edit` | `{ path, field, value }` |
| Studio | `sc:connect`, `sc:mode` | `{ edit, accepts }` (`accepts`: the app passed the channels check) |
| Studio | `sc:record`, `sc:draft` | `{ path, data }`; `sc:draft` is also a window `sc:draft` event |
| Studio | `sc:reveal` | `{ path, field }`: scroll to it and select it |

The bridge accepts messages only from `aem-apps` hosts (`*--aem-apps--adobe-rnd` on
`preview.da.live`, `aem.page`, `aem.live`) and, for local work, `localhost`.

## Live drafts (record mode)

A channel that wants the draft as the author types uses these `postMessage` events:

| From | Message |
|---|---|
| app | `{ type: 'structured-content-ready' }` |
| Studio | `{ type: 'structured-content', org, site, path, data }` |

Sent only on the Preview tier and only to the channel's own origin. An app that doesn't listen
updates after Preview.
