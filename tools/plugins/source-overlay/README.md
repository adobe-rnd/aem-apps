# Source overlay

Source overlay shows where each part of an Edge Delivery page comes from. A palette in the AEM Sidekick draws a box over each part of the page and colours it by its source: the page's own document, a fragment, a spreadsheet, an API, Target, Journey Optimizer, Optimizely or page code. Each box links to where you edit that source.

![A demo page with boxes over its header and hero, and the Sources palette open on the right](screenshots/poster.png)

- [Use it](#use-it), for anyone with the Sidekick on a site that has it set up
- [Set it up on a site](#set-it-up-on-a-site), for the people who run the site
- [Extend it](#extend-it), for developers who add their own sources

## Use it

You need the [AEM Sidekick](https://www.aem.live/docs/sidekick) extension. Open a page of the site and click **Sources** in the Sidekick. To try it, open the demo page https://source-overlay--source-overlay--scdemos.aem.page/en/.

The palette lists every box on the page by kind, with notes at the end:

<img src="screenshots/palette.png" alt="The Sources palette with recording on: a legend with Page, Fragment and Spreadsheet, the boxes by kind with one entry open, and two notes" width="380">

### Read the boxes

Each box has a label at its top left that says what it is and where it comes from:

<img src="screenshots/labels.png" alt="Box labels on the demo page: the nav fragment and the hero section at the top, and the spreadsheet that the newsletter form in the footer loaded" width="520">

Click a label and the palette scrolls to its entry and highlights it. Click an entry in the palette and the page scrolls to its box and flashes it. An open entry shows the source (the document and section, the fragment's path, or the requests the block made) and an **Edit** link where there is one.

| Colour | Kind | What is boxed |
| ------ | ---- | ------------- |
| Blue `#1f6feb` | Page | A section that comes from the page's own document |
| Green `#2da44e` | Fragment | A section from a fragment, and the header and footer |
| Teal `#0aa2a2` | Spreadsheet | The block that loaded a spreadsheet (`.json`) of the site |
| Grey `#57606a` | JSON file | The block that loaded a `.json` file from the code folders |
| Orange `#e36209` | API | The block that called another service |
| Pink `#bf3989` | Target | Elements a Target activity changed |
| Red `#cf222e` | Journey Optimizer | Elements a Journey Optimizer campaign filled. A dashed box is a slot it answered with no content. |
| Brown `#7d4e00` | Optimizely | Elements an Optimizely experiment changed |
| Grey `#495057`, dashed | Added by page code | Elements that are on the page but not in its source |

In the palette, **Boxes** turns all boxes off and on, and the checkboxes under **Legend** hide one kind. **Refresh** scans the page again, for content that loaded after the scan. **Notes** lists what the overlay found but couldn't box, for example a request that no block made.

### Record requests

Without recording, the overlay boxes the sections, fragments, header and footer, Optimizely changes and page code. To see which block loaded a spreadsheet or called an API, and to see Target and Journey Optimizer decisions, it has to watch the page's requests from the start:

1. Click **Record and reload**. The page reloads and the palette opens again by itself. If Sources is in the Sidekick's menu rather than on its bar, open it again yourself.
2. Use the page. When it loads more, such as a form's data or a fragment, the palette adds the boxes by itself a moment later.
3. Click **Stop recording** when you're done. The page reloads without recording.

Recording is for this browser tab only. It stops by itself an hour after the palette was last open on the page.

### The palette says the site doesn't load the overlay

The site has the Sidekick plugin but not the loader. Ask the people who run the site to do step 2 of [Set it up on a site](#set-it-up-on-a-site).

## Set it up on a site

A site needs two changes: the plugin in its Sidekick config, and a small loader in its code. Visitors don't load anything extra, because the loader is only imported when someone opens the palette or records.

The demo site's [setup commit](https://github.com/scdemos/demo/commit/10c6c36) is a complete example.

### 1. Add the plugin to the Sidekick config

Add this to `plugins` in the site's Sidekick config (see [Extending the Sidekick](https://www.aem.live/developer/sidekick-development)):

```json
{
  "id": "source-overlay",
  "title": "Sources",
  "url": "https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/source-overlay/source-overlay.html",
  "isPalette": true,
  "passConfig": true,
  "passReferrer": true,
  "paletteRect": "top: 60px; right: 16px; bottom: auto; left: auto; width: 380px; height: calc(100vh - 190px)",
  "environments": ["dev", "preview", "live", "prod"]
}
```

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

For visitors the stub reads `sessionStorage` once and adds one `message` listener. It imports the loader before `loadPage()` only when this tab is recording or the palette is reopening after a reload, and otherwise when the palette says hello. The palette repeats its hello every 250 ms for 4 s, so the first hello starts the import and the next one reaches the loader.

`start()` is the loader's default export. It returns a promise that resolves right away, or, when recording is on, once the recorder has loaded (3 s at most). Its options:

| Option | Default | What it does |
| ------ | ------- | ------------ |
| `origins` | `main--aem-apps--adobe-rnd.aem.page` and `.aem.live` | Array of `RegExp`. Scripts are only loaded from origins that match. A site that tests a branch of the plugin passes `origins` itself. |
| `adapters` | `[]` | URLs of [site adapters](#write-a-site-adapter). |
| `config` | `{}` | [Settings](#settings) for the built-in adapters. |

### 3. Check it

Open a page and click **Sources**. If the page doesn't answer within 4 seconds, the palette says the site doesn't load the overlay. Then check that the stub runs before `loadPage()` and that `origins` matches the host in the plugin URL.

### Settings

`config` sets how the built-in adapters find and link sources:

| Key | Used by | What it does |
| --- | ------- | ------------ |
| `editUrl(path)` | all | Returns the edit URL for a document path, or `null`. Without it, the overlay builds edit URLs from `editUrlPattern` in the project's Sidekick config (`https://api.aem.live/{owner}/sites/{repo}/sidekick`). That request needs the user's Sidekick sign-in, which the Sidekick adds to `api.aem.live` requests of the org; without it there are no **Edit** links. A spreadsheet on `da.live` links to the sheet editor. |
| `ajo.tenant`, `ajo.sandbox` | `web-sdk` | With both, Journey Optimizer boxes link to `https://experience.adobe.com/#/@{tenant}/sname:{sandbox}/journey-optimizer/campaigns/summary/{campaignId}`. With only the tenant they link to the campaigns list. |
| `ajo.campaignUrl(proposition)` | `web-sdk` | Returns the link for a campaign (a string, or `null` for none). Replaces the two above. |
| `ajo.resolveSurface(surface, document, proposition)` | `web-sdk` | Returns the elements of a Journey Optimizer code-based surface. When it returns elements, only those are used. Otherwise the overlay looks for `[data-ajo-surface="#frag"]`, `[data-ajo-surface="<surface>"]` and an element with the id `frag`. |
| `ajo.describe(proposition)` | `web-sdk` | Returns a name for the campaign. The label is "AJO " followed by it. The default label is `AJO campaign <campaignId>`. |
| `target.tenant` | `web-sdk` | Target boxes link to `https://experience.adobe.com/#/@{tenant}/target/activities`. Target has no link to one activity by id. |
| `target.activityUrl(proposition)` | `web-sdk` | Returns the link for an activity (a string, or `null`). Replaces the tenant link. |

## Extend it

### How it works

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

- The palette is an iframe from this repository. On a site's page it is cross-origin, so it can't read the page. It talks to the page with `postMessage`.
- The loader listens in the page. It accepts a hello only from a frame of the page, which is where the Sidekick puts the palette.
- The engine comes from the same origin as the palette, so both are always from the same branch.
- `aem.page` and `aem.live` send no CORS headers for scripts, so a page can't `import()` a module from here. `<script src>` works across origins, so the page-side files are classic scripts (no `import` or `export`). The loader and site adapters are ES modules because they live in the site.
- To know which block made a request, the overlay has to wrap `fetch` before the page's scripts run. The recorder does that, only when someone turns recording on.

### Built-in adapters

Adapters run one after the other, lowest order first. Each returns regions, the boxes it wants drawn.

| Adapter | Order | What it does |
| ------- | ----- | ------------ |
| `content` | 10 | Compares the page's plain HTML (`.plain.html`) with its sections and boxes the ones it can match. Fragments that fill a section or are included in one get their own boxes and the fragment's path, both fragment blocks and links to `/fragments/` in default content that the page loads in place, as aem-boilerplate's `buildAutoBlocks()` does. Links that end in `#_dnb` and links inside blocks are left out. A section with nothing but such a link gets no box of its own; the fragment's sections get theirs. Without recording it also boxes the header and footer. |
| `requests` | 20 | With recording: boxes the blocks that made requests, one box per kind. A request belongs to the block whose `decorate()` is on its call stack, or else to the innermost block on it. Requests with no block are listed as notes by script. |
| `web-sdk` | 30 | With recording: reads Target and Journey Optimizer decisions from the Web SDK traffic. Boxes the elements of selector-based items (at most 20 per selector, with a note when there are more) and the elements of Journey Optimizer surfaces. Target click metrics are not content: they get a note, no box. |
| `optimizely` | 50 | Only if `window.optimizely` exists. Boxes the elements that active experiments change. |
| `page-code` | 100 | Boxes what is on the page but in no earlier box: top-level elements that page code added. Skips `aem-*` elements and the overlay itself. |

### Write a site adapter

A site adapter is an ES module in the site's code, listed in the loader's `adapters` option. Its default export is called with the overlay API:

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

- `register({ id, kinds, order = 60, collect(ctx) })` adds an adapter. Registering an id again replaces it. `kinds` is `{ [kindId]: { label, color, dashed? } }`. Kind ids are sent in the [usage data](#usage-data), so use fixed names. Kinds are global and the first definition of an id wins. Each adapter gets 8 seconds. An error or a timeout becomes a note and the scan goes on.
- `configure(partial)` merges [settings](#settings) into what is already there, one level deep for objects.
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
| `decisions` | Array an adapter can push Target and Journey Optimizer decisions to, for the palette's list. |

### Recording

**Record and reload** stores `{ "record": true, "origin": "<palette origin>", "since": <time in ms> }` under `aem-source-overlay` in the tab's `sessionStorage` and reloads the page. On the next load the loader injects `page/recorder.js` before `loadPage()`. **Stop recording** removes the key and reloads.

The reload closes the palette. The engine adds `"reopen": { "id": "<plugin id>", "at": <time in ms> }` to the flag, with the id of the Sidekick plugin the palette belongs to (**Stop recording** stores `{ "record": false, "reopen": ... }`). On the next load the loader removes `reopen` and, if it is less than a minute old, clicks that plugin's button in the Sidekick once, for up to 20 seconds while the Sidekick loads.

The loader ignores a flag that is older than an hour or has no `since`. Each time a palette connects to a recording page, the engine writes a new `since`.

The recorder wraps `fetch`, `XMLHttpRequest` and `navigator.sendBeacon`. For each call it keeps the method, absolute URL, status, content type, the first 40 lines of the call stack and the time. For Web SDK calls (`/ee/.../interact` and `/collect`) it also keeps the request body (up to 200 KB) and, for `fetch`, the parsed response (up to 2 MB); that is where Target and Journey Optimizer decisions come from. It keeps at most 1000 entries, then counts what it dropped. It never changes what the wrapped calls do and never throws into page code. A rejected `fetch` that the page doesn't handle stays an unhandled rejection.

With recording on, the engine scans again by itself when the page has made requests since the last scan that a scan would show (not beacons, and not the overlay's own requests). It checks about a second after the page changes, and never while a scan runs.

Without recording the engine can't tie requests to blocks. It lists the requests the page made before the overlay loaded as notes, without a block.

### Messages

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
| `result` | `page: { url, title }` (the URL has no query or fragment), `kinds: [{ id, label, color, dashed, count }]`, `regions: [{ id, kind, label, details, links, drawn }]`, `notes: [{ adapter, text }]`, `decisions`, `recorder` | A scan. `drawn` is false for a region with no visible box. The engine also sends one without a `scan` when it scanned again by itself (see [Recording](#recording)). The palette keeps the open entry, matched by kind and label. |
| `select` | `id` | Someone clicked a box label in the page. The palette opens the entry, scrolls to it unless it is fully visible, and highlights it for 2 seconds. |
| `navigated` | | The URL changed without a reload (`pushState`, `replaceState` or `popstate`). The palette scans again. |
| `error` | `message` | Something failed, for example the engine did not load. |

The boxes live in one `div` at the end of `<html>`, with a shadow root for their styles. They follow the page as it scrolls, resizes or changes, and are hidden when the Sidekick collapses the palette.

### Security

- The loader only loads scripts from origins on its allowlist, from a fixed path. A script URL is never taken from a message.
- A hello must come from a frame of the page (the palette is one). A window that opened the page, or a page that frames it, is ignored.
- The default allowlist is `main` only: `main--aem-apps--adobe-rnd.aem.page` and `.aem.live`.
- The engine only accepts messages from the window and origin it connected to.
- The palette sends everything except `hello` only to the origin that answered `ready`. It shows page text as plain text only. A kind colour from the page is only used if it is a hex colour; otherwise the palette shows grey.
- Region links are filtered to `https:` or same-origin, in the engine and again in the palette.
- URLs reach the palette without query strings or fragments, because they can carry tokens and ids. Request details and the page URL are cut to origin and path.
- Recording is per tab (`sessionStorage`) and only starts when a user turns it on in the palette. The flag expires after an hour. Recorded request bodies stay in the page's memory and go to the palette only as parsed decisions.
- For visitors, the stub does one `sessionStorage` read and adds one `message` listener. The loader is not imported and no script is loaded.
- The palette's usage beacons carry only the site, fixed action names and the kind id of an opened entry (see [Usage data](#usage-data)).

### Usage data

The palette counts how often it is used with OpTel (RUM) beacons from its own page. They count page loads and actions, not people.

Each event is a `click` with source `source-overlay` (`rum.js`, with `/tools/deps/rum.js`). The target says what happened:

- `/{owner}/{repo}`: the palette opens on a site, from the Sidekick's `passConfig`.
- `entry:<kind>`: an entry is opened from the palette's list, with the kind id from its adapter, such as `page`, `fragment` or `ajo`. A kind id that doesn't match `/^[A-Za-z0-9-]{1,31}$/` is sent as `entry:other`.
- `label`: a box label in the page is clicked. This opens its entry too, but sends only `label`.
- `link:edit`, `link:target` or `link:ajo`: a link of an entry is clicked and its label is the word `Edit`, `Target` or `AJO`, alone or followed by a space, such as `Edit /path`, `Target activities` or `AJO campaigns`. Other links send `link:other`. The label itself isn't sent. A link opened with a middle-click or the context menu isn't counted.
- `record:on`: **Record and reload** is clicked.
- `record:off`: **Stop recording** is clicked.

Each target value is sent at most one time for each load of the palette, so one load can send both `entry:page` and `entry:fragment`. **Record and reload** and **Stop recording** reload the page and the palette, so each adds a palette load.

Every load of the palette is counted at weight 1 (`SAMPLE_PAGEVIEWS_AT_RATE = 'on'` in `source-overlay.html`), so sites need no change to their Sidekick config. `?rum=off` in the plugin URL turns it off.

The targets carry no page URL, path or content, and nothing about the person. Like every RUM beacon, each one also carries the URL of the page that sends it, here the palette's URL. Its query has the page the palette was opened on (`referrer`), and the collector drops the query before it stores the URL.

Starting with the Sidekick release that includes [adobe/aem-sidekick#946](https://github.com/adobe/aem-sidekick/pull/946), Sidekick sends a `click` with source `sidekick` and target `palette-opened:<id>:<palette URL without query or fragment>`. Keep the plugin's `id` as `source-overlay` in the Sidekick config so the target is `palette-opened:source-overlay:https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/source-overlay/source-overlay.html`. By default Sidekick samples one in ten page loads (weight 10), and OpTel files the event under the site's own domain and `aem.live:sidekick` with the URL of the page where Sources opened. Sidekick counts each open on a sampled page, even if the palette doesn't reload; the palette's own events count loads and actions.

The palette's beacons go to `/.rum/1` on the palette's host. OpTel files `<ref>--aem-apps--adobe-rnd.aem.page` and `.aem.live` under the domain `adobe-rnd.aem.live`. To read them, open the [OpTel explorer](https://tools.aem.live/tools/optel/oversight/explorer.html?domain=adobe-rnd.aem.live) with the domain key and filter `click.source` to `source-overlay`. One palette load is one bundle, so filter on a `/{owner}/{repo}` target to see one site's actions.

### Files

| File | Purpose |
| ---- | ------- |
| `source-overlay.html`, `.js`, `.css` | The palette |
| `reveal.js` | Whether and how the palette scrolls to an entry |
| `rum.js` | The palette's usage beacons (see [Usage data](#usage-data)) |
| `loader.js` | The ES module sites copy into their code |
| `page/lib.js` | Pure helpers, `window.aemSourceOverlayLib` |
| `page/engine.js` | Registry, scan, drawing and messages, `window.aemSourceOverlay` |
| `page/recorder.js` | The opt-in network recorder, `window.__aemSourceOverlayLog` |
| `page/adapters/*.js` | The built-in adapters |
| `screenshots/*.png` | The screenshots in this README, from the demo site |

Tests are in `test/tools/plugins/source-overlay/` and run with `npm test`.

### Known gaps

- Without recording, requests are not tied to blocks, and requests made after the overlay loaded are not listed.
- The content adapter matches sections by their block names. Sections with the same blocks in a different order, or sections that page code adds or removes, can match the wrong section.
- Target selectors that depend on page state at the time of the decision can match nothing later. The adapter notes this.
