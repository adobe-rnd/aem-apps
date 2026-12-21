# Fréscopa kiosk: a previewable website

A demo, and a guide to copy: the Fréscopa kiosk website, previewed next to the structured content editor by the [sc-live](../sc-live/README.md) extension, updating as the author types, before anything is saved, previewed or published.

It is an ordinary React website that reads published roasts, built with esbuild like a customer's app would be built with its own toolchain. A few lines in `src/main.jsx` and one file, `src/preview.js`, make it previewable. Opened on its own, it is the production website.

| Part | Where | What it is |
|---|---|---|
| Preview SDK | da-nx, `nx/public/sc-preview/v1/` ([docs](https://github.com/adobe/da-nx/blob/main/docs/sc-preview-sdk.md)) | The protocol between a page that frames a website and the website. Shared, versioned, owned by DA. |
| Extension | [`tools/plugins/sc-live/`](../sc-live/README.md) | Frames the website next to the form and keeps it on the author's draft. Knows nothing about this website. |
| Website | `tools/plugins/sc-live-kiosk/` (this folder) | The kiosk, a React app: source in `src/`, the built website in `dist/`. Only `src/preview.js` knows about the editor. |

![How the kiosk website takes the draft from sc-live](diagrams/architecture.svg)

Source: [`diagrams/architecture.html`](diagrams/architecture.html), drawn with [diagram-design](https://cathrynlavery.github.io/diagram-design/).

## Try it

1. Set up [sc-live](../sc-live/README.md#set-it-up) on a site with `roast` records, with these rows in its `sc-live` sheet:

   | schema | label | url | device |
   |---|---|---|---|
   | roast | Kiosk · roast screen | `https://main--aem-apps--adobe-rnd.aem.live/tools/plugins/sc-live-kiosk/index.html#/roast{path}` | kiosk |
   | roast | Kiosk · menu | `https://main--aem-apps--adobe-rnd.aem.live/tools/plugins/sc-live-kiosk/index.html#/` | tablet |

   The website is on `.aem.live` and the extension on `.aem.page`: sc-live refuses a page on its own origin. Until these folders are on `main`, use the branch hosts, `https://scpreview--aem-apps--adobe-rnd.aem.page/...` in the `sc-library` sheet and `https://scpreview--aem-apps--adobe-rnd.aem.live/...` in the `sc-live` sheet.

2. Open a roast in the structured content editor, for example `https://da.live/form#/exp-workspace/frescopa6/forms/sc-studio/roasts/morning-ritual`, and choose **Live preview**.
3. Type in the form. The kiosk shows each change; the field you are on is highlighted. Click a field on the kiosk to jump to it in the form. Click the roast's name, origin, a tasting note or the description to type straight on the kiosk; the form follows. Enter or a click elsewhere finishes, Escape undoes. The price and roast level are formatted, so they are only selected. Untagged parts of the kiosk, such as the menu's links, work as usual.

To load the preview SDK from a da-nx branch, add `?nx=<branch>` (`?nx=local` for a local da-nx on port 6456) to the website's URLs in the sheet, before the `#`, and to the extension's path.

## Read it in this order

All in `src/`:

1. **`main.jsx`**: starts the React app. Look at the last lines: inside a frame, it loads `preview.js`. That is the whole change to the website's own code. The bundler puts `preview.js` in its own file, so outside the editor it is never downloaded.
2. **`App.jsx`**: routing and data. It reads the screen's content from `content.js` and reloads it when the content changes; after each screen is on the page it calls `onRender`, which tells the editor the draft is shown.
3. **`content.js`**: where the website gets its content. `use(source)` lets another source go first; the website doesn't know what it is.
4. **`preview.js`**: the adapter, the only file that knows about the editor. It connects with the preview SDK, then:
   - puts the draft in front of the published content (`content.use`), in the product screen and in the menu (`preview.overlay`);
   - calls `preview.enableSelection()`: the SDK highlights the field the author is on, turns a click on a tagged element into a selection, and makes plain text editable on the page. The highlights keep the SDK's editing blue: the brand's terracotta and amber would read as part of the page, and amber is too faint on cream.
5. **`screens.jsx`**: the components. `data-sc-path` marks the element showing a record, `data-sc-pointer` the elements showing its fields. A list item's pointer uses its index in the record (`record.js` keeps it), so a skipped empty item doesn't shift the others.

`record.js` maps a record to what the screens show, and `route.js` reads the hash route.

`preview.js` is the [minimal change](../sc-live/README.md#make-your-website-previewable), done properly for a website that renders a list and a detail page. Its `HOSTS` lists the extension's origins.

## How the draft replaces the published content

The website never receives a new page or a reload. It keeps asking `content.js` for its data, as in production; in the editor, `content.js` answers some of those questions with the author's draft instead.

### Production: one source

The app asks `content.js` for what the route shows, and `content.js` fetches the published JSON:

```js
// App.jsx
const data = await content.record('/forms/sc-studio/roasts/morning-ritual');
// content.js: no other source, so it fetches CONTENT_ROOT + path + '.json'
```

### In the editor: a source in front

When the editor welcomes the website, `preview.js` registers a second source with `content.use(...)`. From then on, every `content.record(path)` asks that source first:

```js
// preview.js (simplified)
content.use({
  // The record the author has open: its draft. Any other path: undefined, so the published one.
  record: (path) => (draft && draft.path === normalizePath(path) ? draft.data : undefined),
  // The menu: the published list, with the draft's row replaced (or added when never published).
  list: (items) => listWithDraft(items, draft, { overlay: preview.overlay, normalizePath }),
  // Called when the draft changes.
  subscribe: (onChange) => preview.onRecord(() => { onChange(); return site.rendered(); }),
});
```

So the override only covers the record the author is editing: the roast screen of that record, and its row in the menu. Every other record and the rest of the list still come from the published content. Drafts of other schemas are ignored (`SCHEMA`).

### One keystroke, step by step

![One keystroke, from the editor to the rendered kiosk and back](diagrams/keystroke.svg)

Source: [`diagrams/keystroke.html`](diagrams/keystroke.html), drawn with [diagram-design](https://cathrynlavery.github.io/diagram-design/).

1. The author types. The extension sends the draft (`{ path, schema, data }`, unsaved) to the website through the preview SDK.
2. `preview.onRecord` fires in `preview.js`; `preview.record` now holds that draft.
3. `preview.js` calls `onChange()`, so `content.js` tells its listeners the content changed.
4. `App.jsx` listens with `content.onChange(load)`. `load()` asks `content.record(path)` again, which now returns the draft's data. It is mapped by `toProduct` like a published record and set as React state.
5. React renders the new screen. Its effect calls `onRender`, which resolves `site.rendered()`.
6. That resolves the promise `preview.js` returned to `onRecord`; the SDK acknowledges it to the extension, which shows **Live · showing your edits**. Without the ack, the extension doesn't claim the website shows the edits.

Nothing is saved or published along the way: the draft lives only in the editor and in this page's memory. Close the editor, or open the website on its own, and it shows published content again.

## The demo content

The website reads `content/`: a snapshot of three published roasts and their index. A real website reads its delivery origin. Point `CONTENT_ROOT` in `src/content.js` at it; that origin must send CORS headers for the website's origin.

## Build it

The website serves the built app, `dist/`, which is committed so aem.live can host it without a build step. After changing `src/`, rebuild it:

```sh
npm run build:sc-live-kiosk
```

React and esbuild are dev dependencies of aem-apps. At runtime the website loads only its own files; inside the editor, the preview adapter also loads the preview SDK from da.live.

## Run it locally

```sh
aem up                 # in aem-apps
```

- Website: `http://127.0.0.1:3000/tools/plugins/sc-live-kiosk/index.html`: the same server as the extension on `localhost`, on another origin.
- In the `sc-live` sheet, use `http://127.0.0.1:3000/tools/plugins/sc-live-kiosk/index.html#/roast{path}` and `.../index.html#/`.
- Tests: `node --test "test/tools/plugins/sc-live-kiosk/*.test.js"`.
