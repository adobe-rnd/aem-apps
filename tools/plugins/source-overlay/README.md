# Source overlay

A Sidekick palette. Draws a box over each part of the page and colours it by where it came from: the page's own content, a fragment, a spreadsheet or JSON file, an API, Target, AJO, Optimizely, or page code. Click a box label (or an entry in the palette) to see where it comes from, with a link to edit the source.

It works on any Edge Delivery site. The site copies in one file, `loader.js`. You need the AEM Sidekick.

## What the colours mean

| Kind | Colour | What is boxed |
| ---- | ------ | ------------- |
| Page | `#1f6feb` | A section that comes from the page's own document |
| Fragment | `#2da44e` | A section from a fragment, and the header and footer |
| Spreadsheet | `#0aa2a2` | The block that loaded a spreadsheet (`.json`) of the site |
| JSON file | `#57606a` | The block that loaded a `.json` file from the code folders |
| API | `#e36209` | The block that called another service |
| Target | `#bf3989` | Elements a Target activity changed (not the click metrics of an activity) |
| Journey Optimizer | `#cf222e` | Elements an AJO campaign filled |
| AJO slot (empty) | `#cf222e`, dashed | A slot AJO answered with no content |
| Optimizely | `#7d4e00` | Elements an Optimizely experiment changed |
| Added by page code | `#495057`, dashed | Elements that are on the page but not in its source |

A site adapter can add its own kinds.

## How it works

```mermaid
sequenceDiagram
  participant SK as Sidekick palette (aem-apps origin)
  participant L as Site loader (site code)
  participant E as engine.js (classic, aem-apps)
  participant A as Adapters (built-in classic + site ES modules)
  SK->>L: postMessage hello (repeat until ready)
  L->>L: origin allowlisted?
  L->>E: <script src=origin/.../page/engine.js>
  E->>E: load lib.js + built-in adapters (classic, same base)
  L->>A: import(site adapter URLs), call default(api)
  L->>E: connect(panelWindow, origin, hello.context)
  E-->>SK: ready (kinds, recorder state)
  SK->>E: scan
  E->>A: collect(ctx) in order
  E-->>SK: result (regions, kinds with counts, notes, decisions)
  SK->>E: show / focus / record / refresh
  E-->>SK: select (user clicked a box label in the page)
```

- The palette is an iframe from this repository. On a customer page it is cross-origin, so it cannot read the page. It sends messages to the page with `postMessage`.
- Something in the page has to listen. That is the loader, about 170 lines that the site copies into its own code and imports only when it is needed (see Set up, step 2). It accepts a hello only from a frame of the page, which is where the Sidekick puts the palette.
- The engine comes from the same origin as the palette, so both are always from the same branch.
- `aem.page` and `aem.live` send no CORS headers for scripts and we can't change that, so a page can't `import()` a module from here. `<script src>` works across origins, so the page-side files are classic scripts (no `import` or `export`). The loader and site adapters are ES modules because they live in the site.
- Which block made a network call can only be known by wrapping `fetch` before the page's scripts run. The recorder does that, and only when someone turns it on in the palette.

## Set up a site

### 1. Add the plugin to the Sidekick config

Add this to `plugins` in the site's Sidekick config (see [Extending the Sidekick](https://www.aem.live/developer/sidekick-development)):

```json
{
  "id": "source-overlay",
  "title": "Sources",
  "url": "https://source-overlay--aem-apps--adobe-rnd.aem.page/tools/plugins/source-overlay/source-overlay.html",
  "isPalette": true,
  "passConfig": true,
  "passReferrer": true,
  "paletteRect": "top: 60px; right: 16px; bottom: auto; left: auto; width: 380px; height: calc(100vh - 190px)",
  "environments": ["dev", "preview", "live", "prod"]
}
```

Use `main--aem-apps--adobe-rnd.aem.page` in the URL once the plugin is on `main`. Until then the loader has to trust the branch: pass `origins: [/^https:\/\/(main|source-overlay)--aem-apps--adobe-rnd\.aem\.(page|live)$/]` in the `start({ ... })` options in step 2.

### 2. Copy the loader into the site and add a stub before `loadPage()`

Copy [`loader.js`](loader.js) to the site as `scripts/source-overlay.js` and put this stub in `scripts/scripts.js`, in place of the call to `loadPage()`:

```js
// scripts/scripts.js
// The Sources Sidekick plugin. Visitors load nothing: the loader is imported before
// loadPage() only when this tab is recording, otherwise when the palette says hello.
function sourceOverlay() {
  const load = () => import('./source-overlay.js').then(({ default: start }) => start({
    adapters: [`${window.hlx.codeBasePath}/scripts/source-overlay-site.js`], // optional
    config: { ajo: { tenant: 'acme', sandbox: 'prod' }, target: { tenant: 'acme' } }, // optional
  }));
  try {
    if (sessionStorage.getItem('aem-source-overlay')) return load();
  } catch (e) {
    // no storage, so no recording
  }
  window.addEventListener('message', function hello({ data }) {
    if (!data || data.ns !== 'aem-source-overlay' || data.type !== 'hello') return;
    window.removeEventListener('message', hello);
    load().catch(() => window.addEventListener('message', hello));
  });
  return Promise.resolve();
}

sourceOverlay().then(loadPage, loadPage);
```

Visitors only pay for one `sessionStorage` read and one `message` listener. The loader file is imported before `loadPage()` only when this tab has the `aem-source-overlay` flag (recording, or the palette reopening after a reload), or when the palette says hello. The palette repeats its hello every 250 ms for 4 s, so the first hello starts the import and the next one reaches the loader.

`start()` is the loader's default export and returns a promise. It resolves right away, or when recording is on, after the recorder has loaded (3 s at most). The stub passes the options below to `start({ ... })`.

Options:

| Option | Default | What it does |
| ------ | ------- | ------------ |
| `origins` | `main--aem-apps--adobe-rnd.aem.page` and `.aem.live` | Array of `RegExp`. Scripts are only loaded from origins that match. A site that tests a branch passes `origins` itself. |
| `adapters` | `[]` | URLs of site adapter modules (see below). |
| `config` | `{}` | Settings for the built-in adapters (see below). |

### 3. Open the palette

Open the Sources palette in the Sidekick. If the page doesn't answer within 4 seconds, the palette says the site doesn't load the overlay yet. While the page is still loading, a scan waits until the page has loaded and aem.js has loaded every section (`data-section-status="loaded"`), 5 seconds at most. **Refresh** scans again, for content that comes later.

## Recording requests

The palette shows "Recording requests: off". **Record and reload** stores `{ "record": true, "origin": "<palette origin>", "since": <time in ms> }` under `aem-source-overlay` in this tab's `sessionStorage` and reloads the page. On the next load the loader injects `page/recorder.js` before `loadPage()`. **Stop recording** removes the key and reloads.

The reload closes the palette. The engine adds `"reopen": { "id": "<plugin id>", "at": <time in ms> }` to the flag, with the id of the Sidekick plugin the palette belongs to (**Stop recording** stores `{ "record": false, "reopen": ... }`). On the next load the loader removes `reopen` and, if it is less than a minute old, clicks that plugin's button in the Sidekick once, for up to 20 seconds while the Sidekick loads. So the palette opens itself again when its button is on the Sidekick bar. When the plugin is in the overflow menu, open it yourself.

The flag expires after an hour. Each time a palette connects to a recording page, the engine writes a new `since`, so a recording you are working with stays on. The loader ignores a flag that is older than an hour or has no `since`.

The recorder wraps `fetch`, `XMLHttpRequest` and `navigator.sendBeacon`. For each call it keeps the method, absolute URL, status, content type, the first 40 lines of the call stack and the time. For Web SDK calls (`/ee/.../interact` and `/collect`) it also keeps the request body (up to 200 KB) and, for `fetch`, the parsed response (up to 2 MB). That is how Target and AJO decisions are read. It keeps at most 1000 entries, then counts what it dropped. It never changes what the wrapped calls do and never throws into page code. A rejected `fetch` that the page doesn't handle stays an unhandled rejection.

Without recording, the palette can still box sections, header and footer, Optimizely changes and page code. It can't say which block made a request or show Target and AJO decisions. It lists the requests the page made before the overlay loaded, without a block.

## Built-in adapters

| Adapter | Order | What it does |
| ------- | ----- | ------------ |
| `content` | 10 | Compares the page's plain HTML (`.plain.html`) with its sections and boxes the ones it can match. Fragments that fill a section, or that are included in one, get their own boxes and the path of the fragment. Without a recording it also boxes the header and footer. |
| `requests` | 20 | With recording: boxes the blocks that made requests, one box per kind. Requests with no block are listed as notes by script. |
| `web-sdk` | 30 | With recording: reads Target and AJO decisions from the Web SDK traffic. Boxes the elements of selector-based items (at most 20 per selector, with a note when there are more), and the elements of AJO surfaces. Target click metrics are not content: they get a note, no box. |
| `optimizely` | 50 | Only if `window.optimizely` exists. Boxes the elements that active experiments change. |
| `page-code` | 100 | Boxes what is on the page but in no earlier box: top-level elements that page code added. Skips `aem-*` elements and the overlay itself. |

### Settings for the built-in adapters (`config`)

| Key | Used by | What it does |
| --- | ------- | ------------ |
| `editUrl(path)` | all | Returns the edit URL for a document path, or `null`. When it is missing or returns nothing, the overlay reads `editUrlPattern` from the Sidekick config of the project (`https://api.aem.live/{owner}/sites/{repo}/sidekick`, read once, without credentials). For a spreadsheet on `da.live` the link goes to the sheet editor. |
| `ajo.tenant`, `ajo.sandbox` | `web-sdk` | With both, AJO boxes link to `https://experience.adobe.com/#/@{tenant}/sname:{sandbox}/journey-optimizer/campaigns/summary/{campaignId}`. With only the tenant they link to the campaigns list ("AJO campaigns"). |
| `ajo.campaignUrl(proposition)` | `web-sdk` | Returns the link for a campaign (a string, or `null` for none). Replaces the two above. |
| `ajo.resolveSurface(surface, document, proposition)` | `web-sdk` | Returns an array of elements for an AJO code-based surface. When it returns elements, only those are used. Otherwise the overlay looks for `[data-ajo-surface="#frag"]`, `[data-ajo-surface="<surface>"]` and an element with the id `frag`. |
| `ajo.describe(proposition)` | `web-sdk` | Returns a name for the campaign. The box label is "AJO " followed by it. The default label is `AJO campaign <campaignId>`. |
| `target.tenant` | `web-sdk` | Target boxes link to `https://experience.adobe.com/#/@{tenant}/target/activities` ("Target activities"). Target has no link to one activity by id. |
| `target.activityUrl(proposition)` | `web-sdk` | Returns the link for an activity (a string, or `null`). Replaces the tenant link. |

`configure()` merges `config` into what is already there, one level deep for objects.

## Site adapters

A site adapter is an ES module. Its default export is called with the overlay API:

```js
export default function siteSources(overlay) {
  overlay.configure({ ajo: { resolveSurface: (surface, doc) => [...doc.querySelectorAll(`[data-slot="${surface.split('#')[1]}"]`)] } });
  overlay.register({
    id: 'acme-prices',
    kinds: { prices: { label: 'Price service', color: '#6f42c1' } },
    collect: (ctx) => [...ctx.document.querySelectorAll('.price')]
      .map((element) => ({ kind: 'prices', element, label: 'Price API' })),
  });
}
```

A site adapter that fails to load is reported as a note in the palette and the others still run. The same goes for a built-in adapter file (the note comes from the adapter `engine`). If `lib.js` itself fails to load, the engine can't work: it removes itself and the loader tries again on the next hello.

### The overlay API

`window.aemSourceOverlay` is `{ version, ready, register, configure, connect, scan, lib }`.

- `register({ id, kinds, order = 60, collect(ctx) })` adds an adapter. Registering an id again replaces it. `kinds` is `{ [kindId]: { label, color, dashed? } }`; kinds are global and the first definition of an id wins. Adapters run one after the other, lowest `order` first. Each gets 8 seconds. An error or a timeout becomes a note and the scan goes on.
- `configure(partial)` merges settings (see above).
- `scan()` runs the adapters and returns the result that the palette gets.
- `lib` is `window.aemSourceOverlayLib`, pure helpers (`initiator`, `parseEdgeResponse`, `splitEqSelector`, `alignSections`, `blockName` and others).

`collect(ctx)` returns an array of regions, or a promise of one:

```js
{ kind, element, label, details?: string[], links?: [{ label, href }] }
```

A region without an `Element`, or with a kind nobody registered, is dropped (the second with a note). Links must be `https:` or same-origin; others are dropped.

`ctx` is built once per scan:

| Field | What it is |
| ----- | ---------- |
| `window`, `document`, `url`, `pathname`, `docPath`, `origin` | The page. `docPath` is the path of the page's document (`/` is `/index`). |
| `context` | `{ owner, repo, ref, host, previewHost, liveHost, project, referrer }`, from the query of the palette URL. |
| `config` | The merged settings. |
| `wrappers` | URLs of scripts that replaced `fetch` after the recorder did (monitoring scripts, for example). Their frames are left out when `lib.initiator` reads a stack. `[]` without recording. |
| `log` | The recorded requests (`window.__aemSourceOverlayLog.entries`), or `null` without recording. |
| `edge` | `{ propositions, displayed, requests }` from the recorded Web SDK calls, or `null` without recording. A decision that several calls return (same provider, scope, activity and experience) is in `propositions` once, from the latest call. |
| `started` | When the overlay loaded (`performance.now()`). Requests after it may be the overlay's own. |
| `fetchPlain(path)` | Promise of the plain HTML of a path as a `Document`, or `null`. Cached for the scan. |
| `editUrl(path)` | Promise of the edit URL of a document path, or `null`. |
| `select(selector)` | `{ elements, problem }` where `problem` is `''`, `'invalid'` or `'none'`. Understands jQuery `:eq(n)` the way Alloy applies Target selectors. A sibling combinator right after `:eq()` isn't supported. |
| `regions` | The regions earlier adapters returned (read only). |
| `note(text)` | Adds a note, shown under the adapter's name. |
| `decisions` | Array an adapter can push Target and AJO decisions to, for the palette's list. |

## Messages

Every message is `{ ns: 'aem-source-overlay', v: 1, type, ...payload }`. Anything else is ignored.

| From the palette | Payload | What it does |
| ---------------- | ------- | ------------ |
| `hello` | `context` | Sent every 250 ms for 4 s until the page answers. Handled by the loader. |
| `scan` | | Runs the adapters, draws the boxes, answers with `result`. |
| `show` | `kinds: [ids]` | Draws only these kinds. `[]` hides all boxes. |
| `focus` | `id` | Scrolls to the region and flashes its box. |
| `record` | `on` | Turns recording on or off for this tab and reloads the page. |
| `bye` | | The palette is closing (also sent on `pagehide`). Removes the boxes. If the palette window is gone without a `bye`, the engine notices on its next refresh and removes them. |

| From the page | Payload | What it means |
| ------------- | ------- | ------------- |
| `ready` | `version`, `kinds`, `recorder: { on, entries, dropped }` | The engine is connected. |
| `result` | `page: { url, title }` (the URL has no query or fragment), `kinds: [{ id, label, color, dashed, count }]`, `regions: [{ id, kind, label, details, links, drawn }]`, `notes: [{ adapter, text }]`, `decisions`, `recorder` | The scan. `drawn` is false for a region with no visible box. |
| `select` | `id` | Someone clicked a box label in the page. The palette opens the entry, scrolls to it unless it is fully visible, and highlights it for 2 seconds. |
| `navigated` | | The URL changed without a reload (`pushState`, `replaceState` or `popstate`). The palette scans again. |
| `error` | `message` | Something failed, for example the engine did not load. |

## Boxes

The boxes live in one `div` at the end of `<html>`, with a shadow root for its styles. They are placed in document coordinates, are never wider than the page, and the label at the top-left corner takes the clicks.
They are redrawn on resize and on page changes (at most every 300 ms) and hidden when the Sidekick collapses the palette to 0 × 0.

## Security

- The loader only loads scripts from origins on its allowlist, from a fixed path. A script URL is never taken from a message.
- A hello must come from a frame of the page (the palette is one). A window that opened the page, or a page that frames it, is ignored.
- The default allowlist is `main` only: `main--aem-apps--adobe-rnd.aem.page` and `.aem.live`. A site that tests a branch passes `origins` itself.
- The engine only accepts messages from the window and origin it connected to.
- The palette sends everything except `hello` only to the origin that answered `ready`. It puts page text on the screen as text, never as HTML. A kind colour from the page is only used if it is a hex colour, otherwise the palette shows grey.
- Region links are filtered to `https:` or same-origin, in the engine and again in the palette.
- URLs reach the palette without query strings or fragments, because they can carry tokens and ids. Request details and the page URL are cut to origin and path.
- Recording is per tab (`sessionStorage`) and only starts when a user turns it on in the palette. The flag expires after an hour. Recorded request bodies stay in the page's memory and go to the palette only as parsed decisions.
- For visitors, the stub in Set up, step 2, does one `sessionStorage` read and adds one `message` listener. The loader is not imported and no script is loaded.

## Files

| File | Purpose |
| ---- | ------- |
| `source-overlay.html`, `.js`, `.css` | The palette |
| `reveal.js` | Whether and how the palette scrolls to an entry |
| `loader.js` | The ES module sites copy into their code |
| `page/lib.js` | Pure helpers, `window.aemSourceOverlayLib` |
| `page/engine.js` | Registry, scan, drawing and messages, `window.aemSourceOverlay` |
| `page/recorder.js` | The opt-in network recorder, `window.__aemSourceOverlayLog` |
| `page/adapters/*.js` | The built-in adapters |

Tests are in `test/tools/plugins/source-overlay/` and run with `npm test`.

## Known gaps

- Without recording, requests are not tied to blocks, and requests made after the overlay loaded are not listed.
- The content adapter matches sections by their block names. Sections with the same blocks in a different order, or sections that page code adds or removes, can match the wrong section.
- Target selectors that depend on page state at the time of the decision can match nothing later. The adapter notes this.
