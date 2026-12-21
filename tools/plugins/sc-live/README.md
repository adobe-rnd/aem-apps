# Structured content live preview

A demo, and a guide to copy: the Fréscopa kiosk website shown next to the structured content editor, updating as the author types, before anything is saved, previewed or published.

It has three parts. Each can be read, copied and replaced on its own:

| Part | Where | What it is |
|---|---|---|
| Preview SDK | da-nx, `nx/public/sc-preview/v1/` ([docs](https://github.com/adobe/da-nx/blob/sclive/docs/sc-preview-sdk.md)) | The protocol between a page that frames a website and the website. Shared, versioned, owned by DA. |
| Extension | `tools/plugins/sc-live/` (this folder) | A split-view extension of the structured content editor: frames the website and keeps it on the author's draft. |
| Website | `tools/plugins/sc-live-kiosk/` | An ordinary website that reads published content. One line and one file (`preview.js`) make it previewable. |

```mermaid
flowchart LR
  subgraph editor["da.live: structured content editor"]
    form["Form fields"]
  end
  subgraph ext["Extension (aem-apps origin)"]
    bridge["bridge.js"]
  end
  subgraph site["Website (its own origin)"]
    adapter["preview.js"]
    app["site.js / content.js"]
  end
  form -- "DA SDK: live data, selection" --> bridge
  bridge -- "setSelection" --> form
  bridge -- "preview SDK: record, selection" --> adapter
  adapter -- "select, ack" --> bridge
  adapter -- "content.use(draft)" --> app
```

Nothing goes through a query parameter, a cookie or the network: the draft travels by `postMessage` between frames, to exact origins only. Opened on its own, the website is the production website.

## Try it

1. Add a row to the site's `sc-library` sheet (**Config > Extensions > Structured content extensions** in DA Live):

   | Column | Value |
   |---|---|
   | `title` | `Live preview` |
   | `path` | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/sc-live/sc-live.html` |
   | `experience` | `split-view` |
   | `schemas` | `roast` |

2. Add an `sc-live` sheet to the site config (**Config** in DA Live) with the demo website's pages:

   | schema | label | url | device |
   |---|---|---|---|
   | roast | Kiosk · roast screen | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/sc-live-kiosk/index.html#/roast{path}` | kiosk |
   | roast | Kiosk · menu | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/sc-live-kiosk/index.html#/` | tablet |

   Until this folder is on `main`, use its branch host, `https://scpreview--aem-apps--adobe-rnd.aem.page/...`, in both sheets.

3. Open a roast in the structured content editor, for example `https://da.live/form#/exp-workspace/frescopa6/forms/sc-studio/roasts/morning-ritual`, and choose **Live preview**.
4. Type in the form. The kiosk shows each change; the field you are on is outlined. Click a field on the kiosk to jump to it in the form.

The extension has no built-in pages: it previews only what the `sc-live` sheet lists, and says so when the sheet is missing.

To try a da-nx branch of the SDK, add `?nx=<branch>` (`?nx=local` for a local da-nx on port 6456) to the extension's path and to the website's URLs in the sheet, before the `#`. Without `nx`, both load it from da.live.

## Read it in this order

1. **`../sc-live-kiosk/site.js`**: an ordinary website. Look at the last lines: inside a frame, it loads `preview.js`. That is the whole change to the website's own code.
2. **`../sc-live-kiosk/content.js`**: where the website gets its content. `use(source)` lets another source go first; the website doesn't know what it is.
3. **`../sc-live-kiosk/preview.js`**: the adapter, the only file that knows about the editor. It connects with the preview SDK, then:
   - puts the draft in front of the published content (`content.use`), in the product screen and in the menu (`preview.overlay`);
   - outlines the element showing the field the author is on (`data-sc-pointer`);
   - turns a click on such an element into `preview.select`.
4. **`../sc-live-kiosk/render.js`**: the markup. `data-sc-path` marks the element showing a record, `data-sc-pointer` the elements showing its fields.
5. **`editor.js`**: how DA Live registers the extension. The only listener on `window` messages, and the only place that decides whom to trust.
6. **`channels.js`** and **`config.js`**: which pages preview which schema, and on which screen.
7. **`bridge.js`**: the draft from the editor to the website, clicks back. Drafts of other documents are dropped.
8. **`sc-live.js`**: the toolbar, the screen and the status.

## Make your website previewable

The minimal change, for any website:

```js
if (window.parent !== window) {
  const { connect } = await import('https://da.live/nx/public/sc-preview/v1/index.js');
  const preview = await connect({ hosts: ['https://<the page that frames you>'] });
  preview?.onRecord(currentPath, (data) => render(data));
}
```

- `connect()` resolves `null` when no trusted parent answers, after 3 seconds. The website keeps its published content.
- `onRecord` gets the record's `data`; return a promise that settles once it is on screen, so the editor's status says **Live** only when the author can see the edit.
- Content the website lists itself (an index, a search, a feed) takes the draft with `preview.overlay(items)`.
- Clicks to the form and the outline are optional: `data-sc-*` attributes plus `preview.select` / `preview.onSelection`.
- If the website sends CSP headers, `frame-ancestors` must allow the framing page and `script-src` the SDK.

`../sc-live-kiosk/preview.js` is that change, done properly for a website that renders a list and a detail page.

## Configure the pages

The extension previews only the pages in the site config's `sc-live` sheet (**Config** in DA Live). Without the sheet, the pane says what to add:

| schema | label | url | device |
|---|---|---|---|
| roast | Kiosk · roast screen | `https://kiosk.example.com/#/roast{path}` | kiosk |
| roast | Kiosk · menu | `https://kiosk.example.com/#/` | tablet |
| * | Website | `https://www.example.com{path}` | fit |

- `schema` is the record's `metadata.schemaName`. Its rows win; `*` rows serve the schemas without rows. A record never gets another schema's pages.
- `url` takes `{org}`, `{site}`, `{path}` (the document's site path, `/forms/roasts/decaf`) and `{slug}` (its last segment). It must be `https` (or `http://localhost`); other rows are skipped and the pane names them.
- `device` is `kiosk` (1080×1920), `desktop` (1920×1080), `tablet` (820×1180), `phone` (390×844) or `fit` (the pane). Device screens are drawn at their real size and scaled down to the pane.
- The website must list the extension's origin in its `connect({ hosts })`.

## Status

| Status | Meaning |
|---|---|
| Connecting… | The page is loading, or hasn't said hello yet. |
| Live · showing your edits | The page has rendered the latest draft. |
| Catching up… | The page hasn't confirmed the latest draft within a second. |
| Published content only | The page doesn't use the preview SDK, or the editor doesn't share unsaved edits. |

## Security

- The extension accepts the editor's handshake only from its parent, on `https://da.live` or a da-live branch preview. The IMS token in it is used for one request: reading the `sc-live` sheet.
- The website accepts a host only from its parent, on an origin in its `HOSTS`, and the host sends only to the framed page's exact origin.
- The token never reaches the website. Drafts reach only the framed page of the open document.

## The demo content

The website reads `../sc-live-kiosk/content/`: a snapshot of three published roasts and their index. A real website reads its delivery origin. Point `CONTENT_ROOT` in `../sc-live-kiosk/content.js` at it; that origin must send CORS headers for the website's origin.

## Run it locally

```sh
aem up                 # in aem-apps
```

- Website: `http://localhost:3000/tools/plugins/sc-live-kiosk/index.html`.
- Extension: put `http://localhost:3000/tools/plugins/sc-live/sc-live.html` in the `sc-library` row (on a copy of the site, not a customer's). Chrome asks to allow da.live to reach the local network.
- Tests: `node --test "test/tools/plugins/sc-live*/*.test.js"`.
