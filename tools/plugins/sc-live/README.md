# sc-live: live preview for the structured content editor

A split-view extension of the structured content editor. It frames the site's own pages next to the form and keeps them on the author's draft as they type, before anything is saved, previewed or published.

It has no built-in pages: the site config says which pages preview which schema. Any website can be previewed once it adds the preview SDK (below).

![How sc-live connects the structured content editor and a website](diagrams/architecture.svg)

Source: [`diagrams/architecture.html`](diagrams/architecture.html), drawn with [diagram-design](https://cathrynlavery.github.io/diagram-design/).

The draft travels by `postMessage` between frames, to exact origins only. Nothing goes through a query parameter, a cookie or the network. Opened on its own, the website is the production website.

## Set it up

1. Add the extension to the site's `sc-library` sheet (**Config > Extensions > Structured content extensions** in DA Live):

   | title | path | experience | schemas |
   |---|---|---|---|
   | Live preview | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/sc-live/sc-live.html` | split-view | the schemas to preview, or empty for all |

2. List the pages in a sheet named `sc-live` in the site config. The extension checks each row:

   | schema | label | url | device |
   |---|---|---|---|
   | product | Product page | `https://www.example.com/products/{slug}` | desktop |
   | product | Store screen | `https://screens.example.com/#/product{path}` | kiosk |
   | * | Website | `https://www.example.com{path}` | fit |

   - `schema` is the record's `metadata.schemaName`. Its rows win; `*` rows serve the schemas without rows. A record never gets another schema's pages.
   - `url` takes `{org}`, `{site}`, `{path}` (the document's site path, `/forms/products/oat-milk`) and `{slug}` (its last segment). It must be `https` (or `http://localhost`, `http://127.0.0.1`, `http://[::1]`). The host is fixed by the sheet: it may hold `{org}` and `{site}` (`https://main--{site}--{org}.aem.page`), never `{path}` or `{slug}`. The website must not be on this extension's origin: host it on another one (`.aem.live` while the extension is on `.aem.page`, `127.0.0.1` while it is on `localhost`). Other rows are skipped and the pane names them.
   - `device` is `kiosk` (1080×1920), `desktop` (1920×1080), `tablet` (820×1180), `phone` (390×844) or `fit` (the pane). Device screens are drawn at their real size and scaled down to the pane.

   Without the sheet, the pane says what to add.

3. Make each listed page previewable (next section).

To try a da-nx branch of the preview SDK, add `?nx=<branch>` (`?nx=local` for a local da-nx on port 6456) to the extension's path. Without it, the SDK comes from da.live.

## Make your website previewable

The pages use the preview SDK ([docs](https://github.com/adobe/da-nx/blob/main/docs/sc-preview-sdk.md)). The minimal change:

```js
if (window.parent !== window) {
  const { connect } = await import('https://da.live/nx/public/sc-preview/v1/index.js');
  const preview = await connect({ hosts: ['https://main--aem-apps--adobe-rnd.aem.page'] });
  // The DA document this page shows, e.g. '/forms/products/oat-milk': the {path} of its row.
  preview?.onRecord((data) => render(data), { path: documentPath });
}
```

Run it in a module script (`<script type="module">`): it uses top-level `await`.

- `hosts` lists the origins allowed to frame the website: this extension's. Add `'http://localhost:3000'` while you run the extension locally.
- `onRecord`'s `path` is the DA document path, the same value the sheet fills into `{path}`, which is often not `location.pathname`. With another path the page never gets the record and the status stays on **Connecting…**. Without `path`, `onRecord((data, record) => …)` takes every record.
- `connect()` resolves `null` when no trusted parent answers, after 3 seconds. The website keeps its published content.
- `onRecord` gets the record's `data`; return a promise that settles once it is on screen, so the status says **Live** only when the author can see the edit.
- Content the website lists itself (an index, a search, a feed) takes the draft with `preview.overlay(items)`.
- Click to edit is optional: tag the elements with `data-sc-path` (a record) and `data-sc-pointer` (a field), and call `preview.enableSelection()`. The page is then inspected: a click on a tagged element selects its field in the form instead of using the site. The field the author is on is always highlighted, and the field under the pointer is outlined with its name. When the editor can write fields too, a click on text that the page shows as is makes it editable on the page, the form scrolls to and marks its field without taking the focus, and what the author types is written to the form with the editor's `setValue` action, then saved like any edit there. Enter or a click elsewhere finishes and Escape undoes. Formatted values (prices, dates) and fields of other records are only selected. Add `data-sc-edit="false"` to keep an element out.
- If the website sends CSP headers, `frame-ancestors` must allow every page above it: `https://da.live` and this extension's origin. `script-src` must allow the SDK.

## Status

| Status | Meaning |
|---|---|
| Connecting… | The page is loading, or hasn't shown the draft yet. |
| Live · showing your edits | The page has shown the latest draft. |
| Catching up… | The page hasn't shown an edit within a second, even while new ones keep coming. |
| Not live · not showing your edits | The page doesn't use the preview SDK, or the editor doesn't share unsaved edits. The pane says which. |

## Security

- The extension accepts the editor's handshake only from its parent, on `https://da.live` or a da-live branch preview. The IMS token in it is used for one request: reading the `sc-live` sheet.
- The website accepts a host only from its parent, on an origin in its `hosts`, and the extension sends only to the framed page's exact origin. `hosts` defaults to `https://da.live`, so a website framed by this extension must list the extension's origin; otherwise the console says which origin it ignored.
- The `sc-live` sheet is a list of trusted websites. A listed page receives the author's draft and can change or clear any editable field of the open document; the editor saves those writes like the author's typing. Only list pages of websites you control. Writes to any other document are refused, and a new connection closes the previous one.
- The token never reaches the website. Drafts reach only the framed page of the open document.
- The page is framed in a sandbox that keeps it on its own origin and stops it from navigating the editor away. A page on the extension's own origin is refused: it could reach into the extension, and the editor and token through it.

## The code

1. **`editor.js`**: how DA Live registers the extension. The only listener on `window` messages, and the only place that decides whom to trust.
2. **`config.js`** and **`channels.js`**: the `sc-live` sheet, and which pages preview which schema, on which screen.
3. **`bridge.js`**: the draft from the editor to the website, clicks back. Drafts of other documents are dropped.
4. **`sc-live.js`**: the toolbar, the screen and the status.

## Run it locally

```sh
aem up                 # in aem-apps
```

- Put `http://localhost:3000/tools/plugins/sc-live/sc-live.html` in the `sc-library` row, on a test site rather than a customer's. Chrome asks to allow da.live to reach the local network.
- Add `'http://localhost:3000'` to the website's `hosts`: the local extension frames it from that origin.
- Tests: `node --test "test/tools/plugins/sc-live/*.test.js"`.
