# Translation tester

An app for testing translation connectors against `tools/localization-core/`. Pick a site, choose your connector folder and press **Run**: it creates missing sample pages, loads the connector, checks languages, submits, polls the status, fetches each language as soon as it is ready and writes the pages to DA. A live checklist shows one row per stage (✓ / ✗ / spinner / skipped) with a one-line result and expandable details. The Submit row links to the copies in DA, and once pages are written a results table (one row per file, one column per target language) links to every translated page with its state (written / unchanged / error / pending). An error banner (with the fix hint and **Retry from here**) and a log panel (Copy log / Download log) make problems visible; send the copied log to the connector's maintainer.

This lives on the `translation-tester-app` branch, which never merges to main. It is not in the root README table.

## Quick start

1. Open `https://da.live/app/adobe-rnd/aem-apps/tools/apps/translation-tester/translation-tester?ref=translation-tester-app`.
2. In `adobe/aem-translation-connectors`, build your connector: `npm ci && npm run build -w connectors/<id>`.
3. Choose the folder with the folder picker: the connector's `dist` folder (`connectors/<id>/dist`) or the connector folder itself. `connector.json` and `connector.js` are taken from the top of the chosen folder, else from its `dist/` subfolder; everything else (`src/`, `test/`, `node_modules/`) is ignored. Chrome asks to "upload"; the files stay in your browser. Picking the folder loads the connector immediately; rebuilt? Choose it again.
4. Press **Run**.

To test against a real vendor through the da-msm gateway instead, see [Real vendors](#real-vendors).

Defaults: org `shsteimer`, site `da-playground`, source `en`, targets `de,fr`. Options and egress headers are prefilled from the connector manifest on load (placeholders like `<your API key>` warn until replaced). Org and Site are in 1 · Site. The job title is always "Translation test". Settings and saved jobs persist in localStorage. Extra egress headers (vendor secrets) live in sessionStorage only and are never logged.

## The Run flow

- **Run** starts a new job for the loaded connector and asks before replacing a saved one. It stops at the first failing stage, shows the error with its hint and offers **Retry from here**. A retry at Languages or Submit starts at Config, so changed targets get their rows.
- **Setup**: checks the two sample files and creates the missing ones (never overwrites); it never creates the DNT config.
- **Load**: reads the connector from the chosen folder, or with a gateway from the gateway's connector list. No folder, or no `connector.json`/`connector.js` in the folder or its `dist/`, stops with a message naming what was searched.
- **Config**: with a gateway only (skipped otherwise, and for the stub vendor). Adds the rows the gateway checks, if missing, and checks that the required credentials are stored (see Real vendors).
- **Languages**: the source language and every target must be among the connector's `languages` pairs, otherwise the run stops here.
- **Submit**: copies the sources and submits.
- **Status**: polls every 30 s for as long as the tab is open, until every item is ready, failed or cancelled; **Stop** ends it. Each target language is fetched, and its pages written, as soon as all its items are ready.
- **Write**: writes each fetched item to its default target path. The results table under the checklist links every page to its editor in DA (`page.html` in the page editor, `data.json` in the sheet editor).
- Item-level problems (an item `failed` or `cancelled` at the vendor, a fetch item with `error`, a write error) do not hide the other items: the healthy ones continue through Fetch and Write, then the run is shown as failed at the first stage with problems, with all problems listed.
- **Continue** (in the saved-job note of 3 · Run) resumes the saved job of the loaded connector (see Resuming a job). It resumes polling, so a job that is still in progress keeps being polled.
- **Stop** cancels polling and the run between calls; a stopped or replaced run never saves a job or writes a page. **Discard** (same note) removes the saved job.

## Backends

Both DA backends are supported: legacy Helix 5 (`admin.da.live`) and Helix 6 (`api.aem.live` Source Bus). The app detects the backend per org/site automatically and reads and writes every file through the core's `core.source`. To test Helix 6, switch Site to a Helix 6 site (for example `source-bus-playground`); the Site section shows which backend was found. The org-level DNT config is read directly from `admin.da.live`, only on Helix 5.

## Site

The Site section needs only the org, site and your DA token, not a connector. It checks automatically on page load and when you leave the org or site field after changing it; there are no Check or Set up buttons. Rows:

- the backend: "Helix 5 (admin.da.live)" or "Helix 6 (api.aem.live)", detected by the core with an admin ping; if the ping fails the row shows `backend-unknown` with its hint (401/403 show the access hint);
- the samples `source/page.html` and `source/data.json`: `page.html` and `data.json` link to the source pages in DA. When one is missing the row lists it and shows a **Create sample pages** button that creates only the missing ones, never overwriting (Run creates them too);
- the DNT config: `/{org}/{site}/.da/translate.json`, else `/{org}/.da/translate.json`, with its rule sheet names and row counts. The org-level config exists only on Helix 5. When neither exists the row reads "No DNT config. Only built-in rules apply." with a **Create DNT config** button that writes only the site `/.da/translate.json` with one `dnt-content-rules` row (`{{product-name}}`), never overwriting.

The Run stage "Setup" runs the same check and creates only the missing sample pages. The effective DNT config is used by Submit.

## Test content

Everything lives under `/drafts/translation-tester` in the configured org and site:

```
/drafts/translation-tester/
  source/            shared samples (page.html, data.json), created by Run if missing, never overwritten
  <connector-id>/
    <sourceLang>/    fresh copy of the two samples on every submit
    <lang>/          targets, written by Write
```

Only the two built-in samples are translated. Submit never creates files; a missing sample fails with `setup-required` (press Run or Create sample pages).

## Resuming a job

Vendor jobs can take hours or days. After each step the app saves the job in localStorage under `translation-tester:jobs:v2` (the job includes the target folders it writes to as `locations`), one job per connector id: `{ [connectorId]: { job, startedAt, org, site, sourceLang, targets, stub, progress } }`. `progress` records, per language, the last known status and whether it was fetched and written, and per item the last write result. The old keys `translation-tester:job` and `translation-tester:jobs:v1` (jobs from before the core submitted in batches) are ignored and removed.

- On open, with no connector loaded, 2 · Connector shows: "Saved jobs: <id> (<date>) · … Choose that connector's folder to continue."
- Once the loaded connector has a saved job, 3 · Run shows "Saved job for <id> from <date> · <per-language status>" with **Continue** and **Discard**.
- Files are not saved, so choose the connector folder again after every reload. With a gateway, the connector loads from the gateway list when the page opens. Egress headers are kept for this tab only: re-enter them if the connector needs them (not needed for the sample connector).
- **Continue** restores that job's org, site and languages, reloads the connector and resumes polling at Status. 3 · Run shows the results table of the saved job as soon as its connector is loaded.
- A resume skips languages already fetched and written, and items already written, so nothing is written twice. Items whose write failed, and languages not yet fully written, are fetched and written again.
- **Run** asks before replacing the connector's saved job with a new one.
- If a later submit batch fails, Submit fails but the batches already submitted are saved as the job. **Continue** polls and writes those; **Run** submits all samples again as a new job.
- The stub vendor keeps jobs in memory, so a stub job cannot be resumed after a reload: Continue then fails at Status with a hint to discard it and press Run.

## Sample connector with the stub vendor

Choose `connectors/sample/dist` as above. There is no switch: when the loaded connector's id is `sample` and the stub answers every host in its `egressHosts`, the gateway answers `https://api.sample.example.com/v1/...` itself (`stub-vendor.js`). The connector summary then reads "vendor API simulated in the browser", the Credentials field and the credential and placeholder warnings are hidden, and the Config stage is skipped, and options prefill as `{"project":"demo"}`. Jobs are kept in memory, status reports `done` on the second poll, and "translation" upper-cases the text nodes (tags, attributes and `translate="no"` elements are untouched). Reloading the page loses stub jobs. Any other connector always uses its real vendor.

## Real vendors

**Gateway** picks where egress goes:

| Preset | URL |
|---|---|
| None | egress goes straight from the browser |
| Dev | `http://localhost:8787/gateway` (`npm run dev` in da-sites/da-msm) |
| Preview | `https://<branch>-da-msm.adobeaem.workers.dev/gateway` |
| Prod | `https://da-msm.adobeaem.workers.dev/gateway` |
| Custom | any URL; it should end in `/gateway` |

The URL is kept in localStorage.

### Without a gateway

Egress goes directly from the browser (`fetch` with the connector's request plus the extra headers), so the vendor must allow CORS from `https://da.live`. A network/CORS failure is logged with a hint and returned to the connector as `vendor-error`.

### With a gateway

The tester uses the core's gateway client (`createGatewayClient` and `loadGatewayConnector` in `tools/localization-core`):

- The connector comes from the gateway's `GET <gateway>/connectors` list, not from a folder. **Load from gateway** reads the list; with two or more connectors a picker shows them. An `{ version, integrity }` entry loads from jsDelivr at that version and must match the integrity. A `{ version, url }` entry (da-msm dev mode) loads from that folder without the browser cache. Every Run, Continue and Retry loads it again, so a rebuild applies on the next run.
- Every egress is posted to `<gateway>/egress` as `{ connector: { id, version }, scope: { org, site, locations }, request }`, without credentials. The egress headers field is hidden.
- The DA token goes as `Authorization` to an `https` gateway and to `http://localhost`, `127.0.0.1` and `[::1]`. The gateway uses it to check your access to the site.
- The **Config** stage adds, when missing, a `connectors` row `{ id }` to `/.da/loc/config/translation.json` and a `locations` row `{ path, source }` per target folder to `/.da/loc/config/locations.json`. It only appends rows; it creates a file that does not exist. A `use` row in `translation.json` makes it edit that other site's `translation.json` instead. Use a test site: these are the site's real translation configs.
- A gateway error (`{ error, message }`) is returned to the connector with that code, for example `scope-invalid` or `secret-missing`, and shown with a hint. An unreachable gateway is a `vendor-error` with a hint in the log.
- The browser must allow an `https://da.live` page to call `http://localhost` (Chrome and Firefox do; Chrome may ask for local network access once).

### Credentials

With a gateway, **Credentials** (in 2 · Connector) lists each `auth.credentials` field of the manifest with its status from `GET <gateway>/credential-health`: stored, not stored, or invalid for this gateway.

- **Store** sends the value once with `POST <gateway>/credentials` (with `replaces` when one is stored) and writes the returned id as a `{ connector, field, id }` row to the `credentials` sheet of `translation.json`. The value is not kept in the tester and never logged.
- **Remove** deletes it with `DELETE <gateway>/credentials/{id}` and drops the row.
- Storing and removing need write access on `translation.json` of the site (or of its `use` site).
- Config fails with `secret-missing` or `secret-invalid` while a required credential is not stored.

Credential ids belong to one gateway. Dev, Preview and Prod each have their own store, but they share the site's `translation.json`. An id stored through Dev reads as invalid through Prod. Store the credential again after you change the gateway (the tester then stores a new one without `replaces`), or use a separate test site per gateway.

### Testing an unpublished connector (Dev)

1. In da-sites/da-msm: `npm run dev`. The gateway runs at `http://localhost:8787/gateway`.
2. In adobe/aem-translation-connectors: `npm run build -w connectors/<id>`, then serve the build: `npx serve --cors -l 3000 connectors/<id>/dist`.
3. In da-msm, create the gitignored `connectors.dev.json` and restart `npm run dev`:

   ```json
   { "<id>": { "version": "1.0.0", "url": "http://localhost:3000/" } }
   ```

4. In the tester, choose Gateway **Dev**, pick the connector, store its credentials, and press **Run**.

Build again after each change; the next Run uses it. With the static server down, the gateway answers `502 backend-error`.

## Merge bundle

`write` merges HTML into the existing target through `@adobe/da-merge`. The bundle is `tools/deps/translation-tester/merge.js` (committed, minified ESM; the folder is ignored by eslint and the license check). Rebuild after changing `tools/deps/translation-tester/merge-entry.js` or the pinned dependencies:

```bash
npm run build:translation-tester
```

If the merge has nothing to save (for example the target already matches), `core.write` saves nothing and returns `written: false` with the merge `report`.
