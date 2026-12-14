# Translation tester

An app for testing translation connectors against `tools/translation-core/` (load, languages, DNT config, submit, status, fetch, write). Each step shows a status badge, its error with a fix hint, and the next step to run. An error banner and a log panel (Copy log / Download log) make problems visible; send the copied log to the connector's maintainer.

This lives on the `translation-tester-app` branch, which never merges to main. It is not in the root README table.

## Quick start

1. Open `https://da.live/app/adobe-rnd/aem-apps/tools/apps/translation-tester/translation-tester?ref=translation-tester-app`.
2. In `adobe/aem-translation-connectors`, build your connector: `npm ci && npm run build -w connectors/<id>`.
3. Choose `connector.json` and `connector.js` from `connectors/<id>/dist` and click "Load". Re-picking rebuilt files loads the new code without a page reload.
4. Run the steps: Languages, DNT config, Submit, Status, Fetch, Write.

Defaults: org `shsteimer`, site `da-playground`, source `en`, targets `de,fr`. Options and egress headers are prefilled from the connector manifest on load (placeholders like `<your API key>` warn until replaced). Org, site and title are under "Rarely changed". Settings and the current job persist in localStorage; "Clear job" drops the job. Extra egress headers (vendor secrets) live in sessionStorage only and are never logged.

## Test content

Everything lives under `/drafts/translation-tester` in the configured org and site:

```
/drafts/translation-tester/
  source/            shared samples (page.html, data.json), created if missing, never overwritten
  <connector-id>/
    <sourceLang>/    fresh copy of the chosen source files on every submit
    <lang>/          targets, written by Write
```

"Source files" are names relative to `source/`, one per line. Add your own files to `source/` in DA and list them there. Write warns that it saves to DA; after a write, a link opens the page in DA.

## Sample connector with the stub vendor

Load `connectors/sample/dist` as above, "Stub vendor" is on by default for it (options prefill as `{"project":"demo"}`, no headers needed). The app's gateway then answers `https://api.sample.example.com/v1/...` itself (`stub-vendor.js`): jobs are kept in memory, status reports `done` on the second poll, and "translation" upper-cases the text nodes (tags, attributes and `translate="no"` elements are untouched). Reloading the page loses stub jobs.

## Real vendors

Egress goes directly from the browser (`fetch` with the connector's request plus the extra headers), so the vendor must allow CORS from `https://da.live`. A network/CORS failure is logged with a hint and returned to the connector as `vendor-error`. This is a stand-in until the real gateway exists.

## Merge bundle

`write` merges HTML into the existing target through `@adobe/da-merge`. The bundle is `tools/deps/translation-tester/merge.js` (committed, minified ESM; the folder is ignored by eslint and the license check). Rebuild after changing `tools/deps/translation-tester/merge-entry.js` or the pinned dependencies:

```bash
npm run build:translation-tester
```

If the merge has nothing to save (for example the target already matches), `core.write` saves nothing and returns `written: false` with the merge `report`.
