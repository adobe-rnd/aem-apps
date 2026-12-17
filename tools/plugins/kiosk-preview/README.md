# Kiosk Preview

A live preview of a structured content record, shown as the Fréscopa kiosk. Open a roast in the DA Live form editor and the kiosk updates as you type, before you save.

It is also the reference for building a preview extension: the files are split so that registration, messaging, data and rendering can each be read on their own.

## Set it up

Add a row to the site's `library` sheet (**Config > Plugins** in DA Live):

| Column | Value |
|---|---|
| `title` | `Kiosk preview` |
| `path` | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/kiosk-preview/kiosk-preview.html` |
| `experience` | `preview`: a view next to the form fields (`inline` puts it in the tools panel) |
| `surface` | `form` |

Opened on its own, the page shows the previewed record from its URL:
`kiosk-preview.html?org=<org>&site=<site>&path=/forms/roasts/decaf`. The site's delivery host must send CORS headers for this app's origin.

## How it works

```mermaid
sequenceDiagram
  participant E as DA Live form
  participant H as extension/handshake.js
  participant L as extension/live-data.js
  participant U as ui/kiosk-app.js
  E->>H: postMessage { ready, context, capabilities, token } + MessagePort
  H->>H: check origin and sender, drop the token
  L->>E: port: { action: 'subscribeLiveData' }
  E-->>L: port: { action: 'liveData', path, schemaName, data }
  Note over E,L: again after every edit, unsaved included
  L->>U: record
  U->>U: toProduct(data), render
```

## Files

Read them in this order:

| File | Role |
|---|---|
| `extension/handshake.js` | **Registration.** The only `window` message listener. Accepts the `ready` message only from `window.parent` on a trusted origin (`EDITOR_ORIGINS`), reads the document context and capabilities, keeps the port and drops the token. Resolves `null` after 5 s, or right away when not framed. |
| `extension/live-data.js` | **Messaging.** `subscribeLiveData` over the port; ignores data for other documents and malformed messages. |
| `sources.js` | Picks where records come from (editor live data, the previewed record when the editor sends no live data, or the URL when standalone) behind one `subscribe` interface. |
| `content/record.js` | Maps record data to what the kiosk shows. Pure, tolerant of half-typed data. |
| `content/delivery.js` | Delivery URLs and the standalone fetch. |
| `ui/` | Rendering only: `kiosk-app.js` (the shell and its state), `editor-bar.js`, `product-screen.js`, `record-drawer.js`, `setup-screen.js`; `guidance.js` decides what to tell the author in each state and `guidance-panel.js` renders it. |
| `kiosk-preview.js` | Entry point: waits for the editor, chooses a source, mounts the app. |

The UI never touches `postMessage`, and the extension code never touches the DOM, so either side can be replaced on its own.

## Message contract

| Direction | Message |
|---|---|
| host → app (window) | `{ ready: true, context: { org, site, path, … }, capabilities: { liveData: 1 }, token }` with a `MessagePort` |
| app → host (port) | `{ action: 'subscribeLiveData' }` |
| host → app (port) | `{ action: 'liveData', path, schemaName, data }`, now and after every change (debounced) |
| app → host (port) | `{ action: 'unsubscribeLiveData' }` |

`data` is the edited draft without its metadata, or `null` while no document is loaded. The [DA SDK](https://da.live/nx/utils/sdk.js) wraps the same messages as `actions.subscribeLiveData`; this app speaks them directly to validate the sender itself and to run without an editor. The editor side is documented in da-live's `blocks/form/docs/live-preview.md`.

## Behaviour worth copying

- **Keep the last good render.** When the author clears the name, the kiosk keeps showing the previous product; **Show record** always shows exactly what arrived.
- **Say where the content comes from.** The bar shows *Live · shows unsaved edits* only when the editor streams data; older editors fall back to the previewed record and say so.
- **Explain yourself when opened alone.** Without an editor or a record in the URL, the page says what it is, shows the library row to add, and offers a form to preview a published record.
- **Say what is happening and what's next.** Every state without a product (connecting, no record open, no name yet, blocked by CORS, not previewed, other HTTP errors) shows a short panel: what is going on, the next steps, and the URL it tried. `fetchRecord` throws a `RecordError` with a `reason`, so the guidance never parses messages.
- **Never keep the token.** This app reads public content only.
- **Style is the app's.** Everything inside the iframe, background included, comes from `kiosk-preview.css`; the editor only provides the pane.

## Development

```sh
aem up                                                  # http://localhost:3000/tools/plugins/kiosk-preview/kiosk-preview.html
node --test "test/tools/plugins/kiosk-preview/*.test.js"
```

Fonts: Hanken Grotesk and Schibsted Grotesk, SIL Open Font License (`fonts/OFL-*.txt`).
