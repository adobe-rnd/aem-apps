# Translation core

A standalone library that drives an AEM translation connector: load a connector bundle, list
languages, submit DA pages, poll status, fetch translations and write them back to DA. It is
built incrementally and will become its own package, so it imports nothing from outside this
folder and uses no DOM globals. It runs in browsers and Node.

The core is stateless. Every function takes and returns a plain `job` object and the caller
persists it. All I/O is injected.

`dnt/` is da-nx main's do-not-translate code (adobe/da-nx@850a222b, `nx/blocks/loc/dnt`), with
the DOM injected instead of read from globals.

Differences from da-nx:

- The DOM (`DOMParser`) is injected instead of read from globals. HTML whose parsed root is not
  `<html>` (DA pages, fragments) is wrapped and parsed again, so linkedom builds one head and one
  body as browsers do.
- `href` values are read and written as attributes, and content rules walk the tree by hand,
  because linkedom ignores TreeWalker filters.
- `json2html` records the original `:type` in a `sheet-type` body attribute and `html2json`
  restores it, so a multi-sheet JSON with a single tab stays `multi-sheet`. HTML without the
  attribute falls back to counting tabs.
- `makeIconSpans` removes only the whitespace after a generated icon span, not after every
  `</span>`, so spaces after author spans are kept.

## API

```js
import createTranslationCore from './index.js';

const core = createTranslationCore({
  fetch: daFetch,       // DA-authenticated fetch, admin.da.live only
  publicFetch,          // optional, default globalThis.fetch (connector.json)
  importModule,         // optional, default (url) => import(url) (connector.js)
  gateway,              // { egress({ connector, scope, request }) }
  DOMParser,            // passed to DNT
  merge,                // { applyCopy({ source, target, path }) => { html } }
  log,                  // optional { info, warn, error }
  daOrigin,             // optional, default https://admin.da.live
  callTimeoutMs,        // optional, default 30000
});

const { connector } = await core.loadConnector('https://example.com/connectors/vendor');
const { job } = await core.submit({
  connector, options, org, site, paths: ['/en/a.html'], sourceLang: 'en', targets: ['de'], title: 'T',
});
const { job: next, progress } = await core.status({ connector, options, job });
const { job: done, items } = await core.fetch({
  connector, options, job: next, lang: 'de',
});
await Promise.all(items.filter((i) => i.content).map((i) => core.write({
  org, site, path: i.path.replace('/en/', '/de/'), content: i.content, fileType: i.fileType,
})));
```

- `loadConnector(baseUrl)` → `{ connector }` or `{ error }`. `connector` is
  `{ id, version, manifest, baseUrl, module }`.
- `languages({ connector, options, org, site })` → connector result or `{ error }`.
- `submit({ connector, options, org, site, paths, sourceLang, targets, title, dntConfig, submitOptions, dueDate })`
  → `{ job }` or `{ error }`. Paths start with `/` and end in `.html` or `.json`.
- `status({ connector, options, job })` → `{ job, items, progress }` or `{ error }`.
- `fetch({ connector, options, job, lang, ids })` →
  `{ job, items: [{ id, lang, path, fileType, content }] }` or `{ error }`. Download items
  (`{ url, contentType }`) are returned with `error` instead of `content`, and so are items
  whose `id` was not requested or whose `lang` differs from `lang`.
- `write({ org, site, path, content, fileType })` → `{ ok, written, status?, report? }` or
  `{ error }`. HTML is merged into the existing page through `merge.applyCopy`, and `report`
  is the merge report; when the merge has nothing to save (`html: null`, for example an
  unchanged page), nothing is written and `written` is `false`. JSON overwrites.

Errors are `{ error: { code, message } }`. Connector calls are wrapped: thrown errors and
malformed results (including non-array `items` from `status` and `fetch`) become `vendor-error`, state over 64 KB `payload-too-large`, calls over
the timeout `timeout`. Egress to non-https URLs or hosts outside the manifest `egressHosts`
is answered with `egress-denied`, and request bodies over 10 MB (measured as UTF-8 bytes of
the string, also for base64) with `payload-too-large`. The connector `state` is never logged.

## Not built yet

- Job engine: persistence, leases, retries, plan/execute.
- Config parsing beyond DNT.
- Helix 6 / api.aem.live backend.
- Assets and external items.
- Sandboxed iframe host.
- Conditional writes.
