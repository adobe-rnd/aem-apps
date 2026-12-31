# Locales

A tools panel for the structured content editor that lists the open record's copies in the site's locations (locales), with their translation and publish state. It opens a copy in the editor, and translates a copy from its source.

It is SC Studio's Locales panel, by Courtney Remekie ([AEMXSC/sc-studio](https://github.com/AEMXSC/sc-studio) `ui/locales/`), rebuilt as an editor extension: the editor needs no change, and everything below lives in this folder. It is also the reference for a **panel** extension that reads and writes the site with the author's token.

## Set it up

Add a row to the site's `sc-library` sheet (**Config > Extensions > Structured content extensions** in DA Live):

| Column | Value |
|---|---|
| `title` | `Locales` |
| `path` | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/sc-locales/sc-locales.html` |
| `experience` | empty: a tab of the tools panel |
| `schemas` | empty, to offer it for every schema |

The site needs a `locations` sheet in its config, as SC Studio reads it: one row per location, with its `path` prefix, `language`, `label`, the `source` location it comes from and its `actions` (`translate` or `rollout`). Without it, the panel says the record is in no location.

Opened on its own, the page says to open it from a record in the editor: it has no data without the handshake.

## What it shows

One row per location, for the copy of the open record at the same path:

| State | Shown |
|---|---|
| The open record | Its row is highlighted, with no badge |
| A copy | **Translated** or **Rolled out** (a source location's copy has none), plus separate preview and publication badges |
| No copy, the source has one | **Not translated** and **Translate**, or **Not rolled out** with a link to Multi-site Management |
| No copy, the location is `missingPages: linked` | **Uses &lt;source&gt;** |
| No copy, the source neither | **Needs &lt;source&gt; first** |
| The source changed after the copy | **Out of date**, a badge in the header, and **Retranslate** (it asks first) |

A location that has no source of its own gets a **Source** label beside its name. A plain click on a location's name opens that copy in the editor (`setHash`); the link still works with a modifier key or a middle click. **Refresh** reads the states again.

Delivery badges show **Previewed** / **Not previewed** and **Published** / **Not published** independently. Existing previews or publications older than the saved record are marked **(out of date)**; a publication older than the latest preview is also out of date. Delivery badges are omitted when the status cannot be read.

The badges of a copy are also its buttons, for sites where the editor's own Preview and Publish don't work (such as a Helix 6 site, where they leave `.json` off the path):

| Badge | Click |
|---|---|
| **Not previewed**, **Previewed (out of date)** | Previews the copy |
| **Not published**, **Published (out of date)** | Previews, then publishes the copy, so what goes live is the latest |
| **Previewed** | **Unpreview**, after asking: removes the preview, and the live page too if it is published; the source is kept |
| **Published** | **Unpublish**, after asking: takes the copy off live; it stays previewed |

Unpreview and Unpublish are AEM's `DELETE` on `preview` and `live`, so they need the author's publish role. AEM's answer is shown if it refuses. Neither updates `/locale-status.json`: click **Publish locales list** after changing a copy.

## Translate writes

Translate and Retranslate are real writes, with the author's token:

1. Retranslate first saves a version of the copy (`Before translating from <source>`); if that fails, nothing is replaced. Translate refuses when the copy exists.
2. Reads the source record and its schema, and collects the translatable texts (strings, rich text; not ids, URLs, enums or references).
3. Sends them in batches of up to 5000 characters to `translate.da.live` (Experience Workspace's translation service), at a limited rate.
4. Normalizes the translated record with the structured content SDK's engine (`https://da.live/deps/da-sc-sdk/dist/index.js`) and saves it to the copy's path, as HTML on DA storage or JSON on the Source Bus.

Nothing is published.

## Publish locales list

**Publish locales list**, next to the **Locales** heading, previews and publishes two sheets:

- `/locations.json`, the `locations` sheet's rows. Apps that can't read the site config (it needs a token), such as the Structured Content app, read it to know which languages exist.
- `/locale-status.json`, one site-wide sheet of the locales each page is available in. A row is `page` (the page in the root location, such as `/en/data/app/home`, whichever locale it is clicked from), `language`, `label`, `copy` (that locale's path), `preview` and `publish` (**Previewed**, **Previewed (out of date)**, **Not previewed**, **Published**, **Published (out of date)**, **Not published**). Only copies that are previewed or published get a row, so a reader that lists a page's rows never offers a locale that isn't. A click replaces the open page's rows and keeps every other page's. Sheets return 1000 rows by default, so read it with `?limit=`.

Click it after the `locations` sheet or the record's copies change; nothing publishes either sheet automatically. `/locations.json` lists every location, so an app choosing among a page's locales should read `/locale-status.json`.

## How it works

```mermaid
sequenceDiagram
  participant E as Structured content editor
  participant H as extension/handshake.js
  participant C as ui/controller.js
  participant A as site/api.js
  E->>H: postMessage { ready, context, token } + MessagePort
  H->>H: check origin and sender, token only into createSiteApi
  C->>A: readLocales(path)
  A->>A: locations sheet, HEAD each copy, listings, publish status
  A-->>C: rows
  C->>E: port: { action: 'setHash', details: '#/org/site/path' } (open a copy)
  E->>H: a new handshake when the open record changes
```

## Files

Read them in this order:

| File | Role |
|---|---|
| `extension/handshake.js` | **Registration.** The only `window` message listener. Accepts `ready` only from `window.parent` on a trusted origin (`https://da.live`, plus DA Live branch previews), keeps the port and passes the token only into `createSiteApi`. |
| `site/api.js` | **Site access.** `createSiteApi` reads and writes DA storage or the Source Bus (detected with the AEM admin ping), the publish status, versions and the translation service. The only code that uses the token. |
| `site/locales.js` | `readLocales` (the rows of the open record) and `translateRecord`. |
| `core/` | Pure: `locations.js` (the `locations` sheet, copies and states), `translation-rules.js` (which texts translate), `translation-request.js` (batches), `rate-limit.js`, `storage.js` (URLs, record JSON, publish state). Ported from SC Studio where noted. |
| `ui/controller.js` | Joins the panel to the site: loads rows, Translate, open, Refresh, messages. |
| `ui/sc-locales-panel.js` | Rendering only. |
| `sc-locales.js` | Entry point: waits for the editor, mounts the panel. |

## Message contract

| Direction | Message |
|---|---|
| Editor → app (`window.postMessage`) | `{ ready: true, context: { org, repo, path, ... }, token }` with a `MessagePort` |
| App → editor (port) | `{ action: 'setHash', details: '#/<org>/<site><path>' }` |

## Tests

```sh
node --test "test/tools/plugins/sc-locales/*.test.js"
```
