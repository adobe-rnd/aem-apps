# Kiosk Preview

A live preview of a structured content record, shown as the Fréscopa kiosk. Open a roast in the DA Live form editor and the kiosk updates as you type, before you save.

It is also the reference for building a preview extension: the files are split so that registration, messaging, data and rendering can each be read on their own.

## Set it up

Add a row to the site's `sc-library` sheet (**Config > Extensions > Structured content extensions** in DA Live):

| Column | Value |
|---|---|
| `title` | `Kiosk preview` |
| `path` | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/kiosk-preview/kiosk-preview.html` |
| `experience` | `split-view`: a view next to the form fields (`full-view` replaces them, empty puts it in the tools panel) |
| `schemas` | `roast`, or the schemas its `kiosk-preview` sheet has pages for. Empty offers it for every schema |

Opened on its own, the page shows the previewed record from its URL:
`kiosk-preview.html?org=<org>&site=<site>&path=/forms/roasts/decaf`, optionally with `&page=menu&device=desktop`. The site's delivery host must send CORS headers for this app's origin.

## Configure its pages

The app decides its own config. It reads a `kiosk-preview` sheet from the site config (**Config** in DA Live), and shows one page per row for the record's schema:

| schema | page | label | device |
|---|---|---|---|
| roast | product | Product screen | kiosk |
| roast | menu | Menu board | desktop |
| roast | card | Mobile card | phone |
| * | product | Product screen | kiosk |

- `schema` is the record's `metadata.schemaName`. Its rows win; `*` rows serve every other schema.
- `page` is one of this app's pages: `product`, `menu`, `card`. Other names are skipped, and the bar says so.
- `label` names the page in the picker; `device` (`kiosk`, `desktop`, `tablet`, `phone`) sets the screen shape.
- With two or more pages, the bar's actions show a Screen select. The choice is remembered per schema in the browser.
- Without the sheet, access or matching rows, the built-in product screen shows, and the bar says why.

The sheet is read from `https://admin.da.live/config/{org}/{site}/` with the user's IMS token from the handshake. Content is never read through the Structured Content API: the editor sends the record, and standalone the app reads the public `.json`.

## How it works

```mermaid
sequenceDiagram
  participant E as DA Live form
  participant H as extension/handshake.js
  participant S as DA SDK (createHostActions)
  participant U as ui/kiosk-app.js
  E->>H: postMessage { ready, context, capabilities, token } + MessagePort
  H->>H: check origin and sender, token only into readConfig
  H->>S: port and capabilities (extension/host-sdk.js)
  U->>E: readConfig(): kiosk-preview sheet from the site config
  S->>E: port: { action: 'subscribeLiveData' }
  E-->>S: port: { action: 'liveData', path, json }
  Note over E,S: again after every edit, unsaved included
  S->>U: record (extension/live-data.js keeps the open document's only)
  U->>U: toProduct(data), render
```

## Files

Read them in this order:

| File | Role |
|---|---|
| `extension/handshake.js` | **Registration.** The only `window` message listener. Accepts the `ready` message only from `window.parent` on a trusted origin (`EDITOR_ORIGINS`, plus DA Live branch previews `https://<branch>--da-live--adobe.aem.live`), reads the document context and capabilities, keeps the port and passes the token only into `readConfig`. Resolves `null` after 5 s, or right away when not framed. |
| `extension/da-config.js` | **Config.** `createConfigReader` reads the app's `kiosk-preview` sheet from the site config; the only code that uses the token. Rejects with a `ConfigError` `reason`. |
| `extension/host-sdk.js` | **Messaging.** Loads the [DA SDK](https://da.live/nx/utils/sdk.js) and builds its actions (`createHostActions`) on the trusted port. `?nx=<branch>` on the app URL loads the SDK of a da-nx branch, `?nx=local` a local da-nx on port 6456. Without the SDK, the app shows the previewed record. |
| `extension/live-data.js` | **Live data.** `subscribeLiveData` through the SDK; ignores data for other documents. |
| `sources.js` | Picks where records come from (editor live data, the previewed record when the editor sends no live data, or the URL when standalone) behind one `subscribe` interface. |
| `content/config.js` | Which pages show a record: `pagesFor(rows, schemaName)`, devices and page defaults. Pure. |
| `content/record.js` | Maps record data to what the kiosk shows. Pure, tolerant of half-typed data. |
| `content/delivery.js` | Delivery URLs and the standalone fetch. |
| `ui/` | Rendering only: `kiosk-app.js` (the shell and its state), `editor-bar.js` (status, page picker, config note), `device-frame.js`, the pages `product-screen.js`, `menu-board.js` and `mobile-card.js`, `setup-screen.js`; `guidance.js` decides what to tell the author in each state and `guidance-panel.js` renders it. |
| `kiosk-preview.js` | Entry point: waits for the editor, chooses a source, mounts the app. |

The UI never touches `postMessage`, and the extension code never touches the DOM, so either side can be replaced on its own.

## Message contract

| Direction | Message |
|---|---|
| host → app (window) | `{ ready: true, context: { org, site, path, … }, capabilities: { liveData: 1, … }, token }` with a `MessagePort` |
| app → host (port) | `{ action: 'subscribeLiveData' }` |
| host → app (port) | `{ action: 'liveData', path, json }`, now and after every change (debounced) |
| app → host (port) | `{ action: 'unsubscribeLiveData' }` |

`data` is the edited draft without its metadata, or `null` while no document is loaded. The app doesn't send these port messages itself: the [DA SDK](https://da.live/nx/utils/sdk.js)'s `createHostActions` does, as `actions.subscribeLiveData`, and later `actions.setSelection` and `actions.setValue`. The app keeps only the handshake, not the SDK's `DA_SDK`, so it can accept the editor from trusted origins only and run without an editor. Several preview apps can share one site: the editor offers each app only for the schemas in its `sc-library` row's `schemas` column. The editor side is documented in da-live's `blocks/form/docs/extensions.md`.

## Behaviour worth copying

- **Keep the last good render.** When the author clears the name, the kiosk keeps showing the previous product; the editor's **JSON Preview** shows exactly what was sent.
- **Say where the content comes from.** The bar shows *Live · shows unsaved edits* only when the editor streams data; older editors fall back to the previewed record and say so.
- **Explain yourself when opened alone.** Without an editor or a record in the URL, the page says what it is, shows the library row to add, and offers a form to preview a published record.
- **Say what is happening and what's next.** Every state without a product (connecting, no record open, no name yet, blocked by CORS, not previewed, other HTTP errors) shows a short panel: what is going on, the next steps, and the URL it tried. `fetchRecord` throws a `RecordError` with a `reason`, so the guidance never parses messages.
- **Keep the token in one place.** It reaches only the config reader: never app state, the UI, storage or logs. Content needs no token.
- **Own your config.** The app defines its sheet and falls back to a sensible default without it; the editor doesn't need to know.
- **Style is the app's.** Everything inside the iframe, background included, comes from `kiosk-preview.css`; the editor only provides the pane.

## Development

```sh
aem up                                                  # http://localhost:3000/tools/plugins/kiosk-preview/kiosk-preview.html
node --test "test/tools/plugins/kiosk-preview/*.test.js"
```

Fonts: Hanken Grotesk and Schibsted Grotesk, SIL Open Font License (`fonts/OFL-*.txt`).
