# Fréscopa kiosk: a previewable website

A demo, and a guide to copy: the Fréscopa kiosk website, previewed next to the structured content editor by the [sc-live](../sc-live/README.md) extension, updating as the author types, before anything is saved, previewed or published.

It is an ordinary website that reads published roasts. One line in `site.js` and one file, `preview.js`, make it previewable. Opened on its own, it is the production website.

| Part | Where | What it is |
|---|---|---|
| Preview SDK | da-nx, `nx/public/sc-preview/v1/` ([docs](https://github.com/adobe/da-nx/blob/sclive/docs/sc-preview-sdk.md)) | The protocol between a page that frames a website and the website. Shared, versioned, owned by DA. |
| Extension | [`tools/plugins/sc-live/`](../sc-live/README.md) | Frames the website next to the form and keeps it on the author's draft. Knows nothing about this website. |
| Website | `tools/plugins/sc-live-kiosk/` (this folder) | The kiosk. Only `preview.js` knows about the editor. |

```mermaid
flowchart LR
  subgraph ext["sc-live extension"]
    bridge["bridge.js"]
  end
  subgraph site["Kiosk website (its own origin)"]
    adapter["preview.js"]
    app["site.js / content.js"]
  end
  bridge -- "preview SDK: record, selection" --> adapter
  adapter -- "select, ack" --> bridge
  adapter -- "content.use(draft)" --> app
```

## Try it

1. Set up [sc-live](../sc-live/README.md#set-it-up) on a site with `roast` records, with these rows in its `sc-live` sheet:

   | schema | label | url | device |
   |---|---|---|---|
   | roast | Kiosk · roast screen | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/sc-live-kiosk/index.html#/roast{path}` | kiosk |
   | roast | Kiosk · menu | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/sc-live-kiosk/index.html#/` | tablet |

   Until these folders are on `main`, use the branch host, `https://scpreview--aem-apps--adobe-rnd.aem.page/...`, in the `sc-library` and `sc-live` sheets.

2. Open a roast in the structured content editor, for example `https://da.live/form#/exp-workspace/frescopa6/forms/sc-studio/roasts/morning-ritual`, and choose **Live preview**.
3. Type in the form. The kiosk shows each change; the field you are on is outlined. Click a field on the kiosk to jump to it in the form.

To load the preview SDK from a da-nx branch, add `?nx=<branch>` (`?nx=local` for a local da-nx on port 6456) to the website's URLs in the sheet, before the `#`, and to the extension's path.

## Read it in this order

1. **`site.js`**: an ordinary website. Look at the last lines: inside a frame, it loads `preview.js`. That is the whole change to the website's own code.
2. **`content.js`**: where the website gets its content. `use(source)` lets another source go first; the website doesn't know what it is.
3. **`preview.js`**: the adapter, the only file that knows about the editor. It connects with the preview SDK, then:
   - puts the draft in front of the published content (`content.use`), in the product screen and in the menu (`preview.overlay`);
   - outlines the element showing the field the author is on (`data-sc-pointer`);
   - turns a click on such an element into `preview.select`.
4. **`render.js`**: the markup. `data-sc-path` marks the element showing a record, `data-sc-pointer` the elements showing its fields.

`preview.js` is the [minimal change](../sc-live/README.md#make-your-website-previewable), done properly for a website that renders a list and a detail page. Its `HOSTS` lists the extension's origins.

## The demo content

The website reads `content/`: a snapshot of three published roasts and their index. A real website reads its delivery origin. Point `CONTENT_ROOT` in `content.js` at it; that origin must send CORS headers for the website's origin.

## Run it locally

```sh
aem up                 # in aem-apps
```

- Website: `http://localhost:3000/tools/plugins/sc-live-kiosk/index.html`.
- In the `sc-live` sheet, use `http://localhost:3000/tools/plugins/sc-live-kiosk/index.html#/roast{path}` and `.../index.html#/`.
- Tests: `node --test "test/tools/plugins/sc-live-kiosk/*.test.js"`.
