# Translation tester

An app for testing translation connectors against `tools/translation-core/`. Choose your connector folder and press **Run**: it checks Setup, loads the connector, checks languages, submits, polls the status, fetches each language as soon as it is ready and writes the pages to DA. A live checklist shows one row per stage (✓ / ✗ / spinner / paused / skipped) with a one-line result and expandable details. An error banner (with the fix hint and **Retry from here**) and a log panel (Copy log / Download log) make problems visible; send the copied log to the connector's maintainer.

This lives on the `translation-tester-app` branch, which never merges to main. It is not in the root README table.

## Quick start

1. Open `https://da.live/app/adobe-rnd/aem-apps/tools/apps/translation-tester/translation-tester?ref=translation-tester-app`.
2. In `adobe/aem-translation-connectors`, build your connector: `npm ci && npm run build -w connectors/<id>`.
3. Choose the folder with the folder picker: the connector's `dist` folder (`connectors/<id>/dist`) or the connector folder itself. `connector.json` and `connector.js` are taken from the top of the chosen folder, else from its `dist/` subfolder; everything else (`src/`, `test/`, `node_modules/`) is ignored. Chrome asks to "upload"; the files stay in your browser. Rebuilt? Choose the folder again.
4. Press **Run**.

Defaults: org `shsteimer`, site `da-playground`, source `en`, targets `de,fr`. Options and egress headers are prefilled from the connector manifest on load (placeholders like `<your API key>` warn until replaced). Org, site and title are under "Org, site and title". Settings and the current job persist in localStorage. Extra egress headers (vendor secrets) live in sessionStorage only and are never logged.

## The Run flow

- **Run** starts fresh with a new job. It stops at the first failing stage, shows the error with its hint and offers **Retry from here**.
- **Setup**: checks the source files and the DNT config; if something is missing it runs Set up (never overwrites). A missing non-built-in source file stops the run.
- **Load**: reads the connector from the chosen folder. No folder, or no `connector.json`/`connector.js` in the folder or its `dist/`, stops with a message naming what was searched.
- **Languages**: the source language and every target must be among the connector's `languages` pairs, otherwise the run stops here.
- **Submit**: copies the sources and submits.
- **Status**: polls every 10 s until every item is ready, failed or cancelled, or until the time limit (setting "Time limit (minutes)", default 10). At the limit the run shows "Paused: the vendor is still translating" and waits for **Continue**. Each target language is fetched as soon as all its items are ready.
- **Write**: writes each fetched item to its default target path. **Done** lists a link per written page.
- Item-level problems (an item `failed` or `cancelled` at the vendor, a fetch item with `error`, a write error) do not hide the other items: the healthy ones continue through Fetch and Write, then the run is shown as failed at the first stage with problems, with all problems listed.
- **Continue** appears when a saved job exists for the loaded connector (or the run is paused). It reloads the connector from the chosen folder and resumes at Status with the existing job, so you can check that a rebuilt connector still reads the state of the previous build. A paused run resumes without refetching.
- **Stop** cancels polling and the run between calls; a stopped or replaced run never saves a job or writes a page. **New job** clears the saved job.
- "Run single steps" (collapsed) keeps the per-step buttons, status badges and results. Single-step Submit stays blocked while a source file is missing (use Set up); a missing DNT config only warns.

## Setup

Setup needs only the org, site and your DA token, not a connector. It runs when the page loads, on "Check" and as the first Run stage, and lists each item with a link to DA (under "Run single steps"):

- the built-in samples `source/page.html` and `source/data.json`: exists or missing;
- every other file named in "Source files": a missing one is an error (create it in DA or remove it from Source files);
- the DNT config: `/{org}/{site}/.da/translate.json`, else `/{org}/.da/translate.json`, with its rule sheet names and row counts, or missing.

"Set up" creates only what is missing and never overwrites: the missing built-in samples and, only when neither DNT config exists, a site `/.da/translate.json` with one `dnt-content-rules` row (`{{product-name}}`). The text next to the button lists exactly what it will write. Status is ok when everything exists, warning when only the optional DNT config (or a built-in sample) is missing, error for a missing non-built-in source file or a DA error. The effective DNT config is used by Submit. Single-step Submit stays blocked until Setup has run without error and no source file is missing; Run creates the missing built-in samples itself.

## Test content

Everything lives under `/drafts/translation-tester` in the configured org and site:

```
/drafts/translation-tester/
  source/            shared samples (page.html, data.json), created by Setup if missing, never overwritten
  <connector-id>/
    <sourceLang>/    fresh copy of the chosen source files on every submit
    <lang>/          targets, written by Write
```

"Source files" are names relative to `source/`, one per line. Add your own files to `source/` in DA and list them there. Submit never creates files; a missing source fails with `setup-required` (run Setup first). Write warns that it saves to DA; after a write, a link opens the page in DA.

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
