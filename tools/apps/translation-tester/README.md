# Translation tester

A throwaway app for testing translation connectors against `tools/translation-core/` (load, languages, DNT config, submit, status, fetch, write, with a log of every core call and egress request).

This lives on the `translation-tester-app` branch, which never merges to main. It is not in the root README table.

## Open it

`https://da.live/app/adobe-rnd/aem-apps/tools/apps/translation-tester/translation-tester?ref=translation-tester-app`

Org and site default from the DA SDK context. Settings and the current job persist in localStorage. Extra egress headers (vendor secrets) live in sessionStorage only and are never logged. Use "Clear job" to drop the saved job.

## Build and serve a connector

From a checkout of `adobe/aem-translation-connectors`:

```bash
npm install
npm run build                      # builds every connector: connectors/<name>/dist/{connector.js,connector.json}
npx http-server connectors/sample/dist --cors -p 8090
```

Then use `http://localhost:8090` as the connector base URL. Chrome allows an https page (da.live) to load from `http://localhost`.

## Sample connector with the stub vendor

Serve `connectors/sample/dist` as above, tick "Stub vendor" and set options to `{"project":"demo"}`. The app's gateway then answers `https://api.sample.example.com/v1/...` itself (`stub-vendor.js`): jobs are kept in memory, status reports `done` on the second poll, and "translation" upper-cases the text nodes (tags, attributes and `translate="no"` elements are untouched). Reloading the page loses stub jobs.

## Real vendors

Egress goes directly from the browser (`fetch` with the connector's request plus the extra headers), so the vendor must allow CORS from `https://da.live`. A network/CORS failure is logged with a hint and returned to the connector as `vendor-error`. This is a stand-in until the real gateway exists.

## Merge bundle

`write` merges HTML into the existing target through `@adobe/da-merge`. The bundle is `tools/deps/translation-tester/merge.js` (committed, minified ESM; the folder is ignored by eslint and the license check). Rebuild after changing `tools/deps/translation-tester/merge-entry.js` or the pinned dependencies:

```bash
npm run build:translation-tester
```

Known core behavior: if the merge result equals the existing target, the engine returns no HTML and `core.write` reports `merge-error` ("merge returned no page"), which here means "nothing to write".
