# Translation tester

An app for testing translation connectors against `tools/translation-core/`. Choose your connector folder and press **Run**: it checks Setup, loads the connector, checks languages, submits, polls the status, fetches each language as soon as it is ready and writes the pages to DA. A live checklist shows one row per stage (✓ / ✗ / spinner / paused / skipped) with a one-line result and expandable details. An error banner (with the fix hint and **Retry from here**) and a log panel (Copy log / Download log) make problems visible; send the copied log to the connector's maintainer.

This lives on the `translation-tester-app` branch, which never merges to main. It is not in the root README table.

## Quick start

1. Open `https://da.live/app/adobe-rnd/aem-apps/tools/apps/translation-tester/translation-tester?ref=translation-tester-app`.
2. In `adobe/aem-translation-connectors`, build your connector: `npm ci && npm run build -w connectors/<id>`.
3. Choose the folder with the folder picker: the connector's `dist` folder (`connectors/<id>/dist`) or the connector folder itself. `connector.json` and `connector.js` are taken from the top of the chosen folder, else from its `dist/` subfolder; everything else (`src/`, `test/`, `node_modules/`) is ignored. Chrome asks to "upload"; the files stay in your browser. Rebuilt? Choose the folder again.
4. Press **Run**.

Defaults: org `shsteimer`, site `da-playground`, source `en`, targets `de,fr`. Options and egress headers are prefilled from the connector manifest on load (placeholders like `<your API key>` warn until replaced). Org, site and title are in the Setup step. Settings and saved jobs persist in localStorage. Extra egress headers (vendor secrets) live in sessionStorage only and are never logged.

## The Run flow

- **Run** starts a new job for the chosen connector and asks before replacing a saved one. It stops at the first failing stage, shows the error with its hint and offers **Retry from here**.
- **Setup**: checks the two sample files and the DNT config; if something is missing it runs Set up (never overwrites).
- **Load**: reads the connector from the chosen folder. No folder, or no `connector.json`/`connector.js` in the folder or its `dist/`, stops with a message naming what was searched.
- **Languages**: the source language and every target must be among the connector's `languages` pairs, otherwise the run stops here.
- **Submit**: copies the sources and submits.
- **Status**: polls every 10 s until every item is ready, failed or cancelled, or until the time limit (setting "Time limit (minutes)", default 10). At the limit the run shows "Paused: the vendor is still translating" and waits for **Continue**. Each target language is fetched as soon as all its items are ready.
- **Write**: writes each fetched item to its default target path. **Done** lists a link per written page.
- Item-level problems (an item `failed` or `cancelled` at the vendor, a fetch item with `error`, a write error) do not hide the other items: the healthy ones continue through Fetch and Write, then the run is shown as failed at the first stage with problems, with all problems listed.
- **Continue** resumes the saved job of the connector in the chosen folder (see Resuming a job). A paused run resumes without refetching.
- **Stop** cancels polling and the run between calls; a stopped or replaced run never saves a job or writes a page. **New job** and **Discard** remove a saved job.
- "Run single steps" (collapsed) keeps the per-step buttons, status badges and results. Single-step Submit stays blocked while a sample file is missing (use Set up); a missing DNT config only warns.

## Backends

Both DA backends are supported: legacy Helix 5 (`admin.da.live`) and Helix 6 (`api.aem.live` Source Bus). The app detects the backend per org/site automatically and reads and writes every file through the core's `core.source`. To test Helix 6, switch Site to a Helix 6 site (for example `source-bus-playground`); the Setup step shows which backend was found. The org-level DNT config is read directly from `admin.da.live`, only on Helix 5.

## Setup

Setup needs only the org, site and your DA token, not a connector. It runs when the page loads, on "Check" and as the first Run stage. The step holds Org, site and Title (defaults `shsteimer`, `da-playground`, `Translation test`); changing org or site resets it. It lists each item with a link to DA:

- the samples `source/page.html` and `source/data.json`: exists or missing;
- the backend: "Backend: Helix 5 (admin.da.live)" or "Helix 6 (api.aem.live)", detected by the core with an admin ping; if the ping fails Setup stops with `backend-unknown`;
- the DNT config: `/{org}/{site}/.da/translate.json`, else `/{org}/.da/translate.json`, with its rule sheet names and row counts, or missing. The org-level config exists only on Helix 5; on Helix 6 Setup shows "org config: not available on Helix 6".

"Set up" creates only what is missing and never overwrites: the missing samples and, only when neither DNT config exists, a site `/.da/translate.json` with one `dnt-content-rules` row (`{{product-name}}`). The text next to the button lists exactly what it will write. Status is ok when everything exists, warning when only the optional DNT config (or a sample) is missing, error for a DA error. The effective DNT config is used by Submit. Single-step Submit stays blocked until Setup has run without error and no sample is missing; Run creates the missing samples itself.

## Test content

Everything lives under `/drafts/translation-tester` in the configured org and site:

```
/drafts/translation-tester/
  source/            shared samples (page.html, data.json), created by Setup if missing, never overwritten
  <connector-id>/
    <sourceLang>/    fresh copy of the two samples on every submit
    <lang>/          targets, written by Write
```

Only the two built-in samples are translated. Submit never creates files; a missing sample fails with `setup-required` (run Setup first). Write warns that it saves to DA; after a write, a link opens the page in DA.

## Resuming a job

Vendor jobs can take hours or days. After each step the app saves the job in localStorage under `translation-tester:jobs:v1`, one job per connector id: `{ [connectorId]: { job, startedAt, org, site, sourceLang, targets, title, stub, progress } }`. `progress` records, per language, the last known status and whether it was fetched and written, and per item the last write result. The old single-job key `translation-tester:job` is ignored and removed.

- On open, the app lists the saved jobs (connector id, start time, last known status per language), each with **Discard**, and says: "A saved job for <id> (started <time>) is waiting. Choose the connector folder, then press Continue."
- Files are not saved, so choose the connector folder again after every reload. Egress headers are kept for this tab only: re-enter them if the connector needs them (the reminder is skipped for stub jobs).
- **Continue** stays disabled until the chosen folder's connector id matches a saved job; a different id shows that the saved job belongs to the other connector. It restores that job's org, site, languages and title, reloads the connector and resumes at Status.
- A resume skips languages already fetched and written, and items already written, so nothing is written twice. Items whose write failed, and languages not yet fully written, are fetched and written again.
- **Run** starts a new job for the connector and asks before replacing its saved job.
- The stub vendor keeps jobs in memory, so a stub job cannot be resumed after a reload: Continue then fails at Status with a hint to discard it and press Run.

## Sample connector with the stub vendor

Choose `connectors/sample/dist` as above; "Stub vendor" is on by default for it (options prefill as `{"project":"demo"}`, no headers needed). The app's gateway then answers `https://api.sample.example.com/v1/...` itself (`stub-vendor.js`): jobs are kept in memory, status reports `done` on the second poll, and "translation" upper-cases the text nodes (tags, attributes and `translate="no"` elements are untouched). Reloading the page loses stub jobs.

## Real vendors

Egress goes directly from the browser (`fetch` with the connector's request plus the extra headers), so the vendor must allow CORS from `https://da.live`. A network/CORS failure is logged with a hint and returned to the connector as `vendor-error`. This is a stand-in until the real gateway exists.

## Merge bundle

`write` merges HTML into the existing target through `@adobe/da-merge`. The bundle is `tools/deps/translation-tester/merge.js` (committed, minified ESM; the folder is ignored by eslint and the license check). Rebuild after changing `tools/deps/translation-tester/merge-entry.js` or the pinned dependencies:

```bash
npm run build:translation-tester
```

If the merge has nothing to save (for example the target already matches), `core.write` saves nothing and returns `written: false` with the merge `report`.
