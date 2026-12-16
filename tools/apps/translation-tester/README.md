# Translation tester

An app for testing translation connectors against `tools/localization-core/`. Pick a site and a gateway, load the connector from the gateway and press **Run**: it creates missing sample pages, loads the connector, checks languages, creates a core job for the samples and starts it, then updates the job until it is done. Each update polls the vendor, fetches what is ready and writes it to DA; the core does that, the tester shows it. A live checklist shows one row per stage (✓ / ✗ / spinner / skipped) with a one-line result and expandable details. The Submit row links to the copies in DA, and once pages are written a results table (one row per file, one column per target language) links to every translated page with its state (written / unchanged / error / pending). An error banner (with the fix hint and **Retry from here**) and a log panel (Copy log / Download log) make problems visible; send the copied log to the connector's maintainer.

This lives on the `translation-tester-app` branch, which never merges to main. It is not in the root README table.

## Quick start

1. Open `https://da.live/app/adobe-rnd/aem-apps/tools/apps/translation-tester/translation-tester?ref=translation-tester-app`.
2. Choose a **Gateway** (default Dev). For Dev, run `npm run dev` in da-sites/da-msm; to test your own build, see [Testing an unpublished connector](#testing-an-unpublished-connector-dev).
3. The connector loads from the gateway's list; pick one when the gateway lists several. Store its credentials under **Credentials**.
4. Press **Run**.

The tester has no direct mode: every vendor request goes through the gateway, so it never needs CORS from the vendor or holds vendor secrets.

Defaults: org `shsteimer`, site `da-playground`, source `en`, targets `de,fr`. Options are prefilled from the connector manifest on load (placeholders like `<project>` warn until replaced). Org and Site are in 1 · Site. The job title is always "Translation test". Settings and saved jobs persist in localStorage.

## The Run flow

- **Run** starts a new job for the loaded connector and asks before replacing a saved one. It stops at the first failing stage, shows the error with its hint and offers **Retry from here**. A retry at Languages or Submit starts at Config, so changed targets get their rows.
- **Setup**: checks the two sample files and creates the missing ones (never overwrites); it never creates the DNT config.
- **Load**: loads the connector from the gateway's connector list. No gateway, a gateway that lists no connectors, or a bundle that fails its checks stops here.
- **Config**: skipped for the stub vendor. Adds the rows the gateway checks, if missing, and checks that the required credentials are stored (see Real vendors).
- **Languages**: the source language and every target must be among the connector's `languages` pairs, otherwise the run stops here.
- **Submit**: copies the sources, then `core.createJob` with one item per sample and target language (target `/drafts/translation-tester/<connector>/<lang>/<file>`, the target folders as `locations`, the effective DNT config with the source folder as `dntRoot`) and `job.start()`. The Details list the plan: `create`, `merge` or `replace` per target.
- **Status**: calls `job.update()` right away and then every 30 s for as long as the tab is open, until the job is `done`, `done-with-issues` or `cancelled`; **Stop** ends it. Each update polls the vendor, fetches the ready items and writes them, so a language is written as soon as its items are ready.
- **Fetch** and **Write** show what the updates did, from `job.getStatus()`: items fetched per language, and pages written or unchanged. The results table under the checklist links every page to its editor in DA (`page.html` in the page editor, `data.json` in the sheet editor), as written, unchanged, error (`failed` or `plan-changed`) or pending.
- Item-level problems (an item `failed` or `cancelled` at the vendor, a download item, a target that changed since the plan (`plan-changed`), a merge or DA write error) do not hide the other items: the core finishes the healthy ones, then the run is shown as failed at the first stage with problems, with all problems listed. A failing `update` (for example `connector-changed`) fails Status; **Retry from here** updates again.
- **Continue** (in the saved-job note of 3 · Run) resumes the saved job of the loaded connector (see Resuming a job). It resumes polling, so a job that is still in progress keeps being polled.
- **Stop** cancels polling and the run between calls; a stopped or replaced run never saves a job. It does not cancel the vendor job. **Discard** (same note) removes the saved job.

## Backends

Both DA backends are supported: legacy Helix 5 (`admin.da.live`) and Helix 6 (`api.aem.live` Source Bus). The app detects the backend per org/site with the admin ping (`pingBackend` in `tools/shared/hlx6.js`) and passes it to the core. Its own files (samples, source copies, DNT config, `translation.json`, `locations.json`) go through `source.js`: Helix 5 `GET`/`PUT` (multipart `data`) on `https://admin.da.live/source/{org}/{site}{path}`, Helix 6 `GET`/`POST` (raw body) on `https://api.aem.live/{org}/sites/{site}/source{path}`, paced with `pacedAemApiFetch`. The core reads the sources and writes the translations itself. To test Helix 6, switch Site to a Helix 6 site (for example `source-bus-playground`); the Site section shows which backend was found. The org-level DNT config is read directly from `admin.da.live`, only on Helix 5.

## Site

The Site section needs only the org, site and your DA token, not a connector. It checks automatically on page load and when you leave the org or site field after changing it; there are no Check or Set up buttons. Rows:

- the backend: "Helix 5 (admin.da.live)" or "Helix 6 (api.aem.live)", detected with an admin ping; if the ping fails the row shows `backend-unknown` with its hint (401/403 show the access hint);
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
    <lang>/          targets, written by the job
```

Only the two built-in samples are translated. Submit never creates files; a missing sample fails with `setup-required` (press Run or Create sample pages).

## Resuming a job

Vendor jobs can take hours or days. After `start` and after every `update` (also when it fails) the app saves the job in localStorage under `translation-tester:jobs:v3`, one job per connector id: `{ [connectorId]: { job, status, startedAt, org, site, sourceLang, targets, stub } }`. `job` is `job.toJSON()`, the core's own record (plan, item states and the vendor state, no page content and no credentials); `status` is `job.getStatus()` for the notes and the results table. The old keys `translation-tester:job`, `translation-tester:jobs:v1` and `translation-tester:jobs:v2` (jobs from before the core jobs API) are ignored and removed.

- On open, with no connector loaded, 2 · Connector shows: "Saved jobs: <id> (<date>) · … Load that connector from the gateway to continue."
- Once the loaded connector has a saved job, 3 · Run shows "Saved job for <id> from <date> · <per-language status>" with **Continue** and **Discard**.
- The connector loads from the gateway list when the page opens. Credentials stay in the gateway, so nothing needs re-entering.
- **Continue** restores that job's org, site and languages, reloads the connector, restores the job with `core.getJob(saved)` and resumes updating at Status. 3 · Run shows the results table of the saved job as soon as its connector is loaded.
- The core keeps the item states, so a resume never writes an item twice: written items stay written, items whose DA write failed stay ready and are written on the next update. A job whose `start` sent nothing is started again by Continue.
- When the gateway now allows another version of the connector, Continue fails with `connector-changed`: discard the job and press Run.
- **Run** asks before replacing the connector's saved job with a new one.
- If a later submit batch fails, Submit fails but the job is saved with the batches already sent; the rest are `failed`. **Continue** updates those; **Run** submits all samples again as a new job.
- The stub vendor keeps jobs in memory, so a stub job cannot be resumed after a reload: Continue then fails at Status with a hint to discard it and press Run.
- **Stop** ends the run but not a `start` or `update` that is still running: that call finishes and its result is saved. Continue waits for it, and one job never runs two calls at once. Every request the app makes, reading its body included, is aborted after 2 minutes (`timed-fetch.js`), so a stalled request cannot block Continue.

## Sample connector with the stub vendor

Load `sample` from a gateway that lists it: Dev (without `connectors.dev.json`) and Preview do, Prod does not. There is no switch: when the loaded connector's id is `sample` and the stub answers every host in its `egressHosts`, the gateway answers `https://api.sample.example.com/v1/...` itself (`stub-vendor.js`). The connector summary then reads "vendor API simulated in the browser", the Credentials field and the credential and placeholder warnings are hidden, the Config stage is skipped, and options prefill as `{"project":"demo"}`. Jobs are kept in memory, status reports `done` on the second poll, and "translation" upper-cases the text nodes (tags, attributes and `translate="no"` elements are untouched). Reloading the page loses stub jobs. Any other connector always uses its real vendor.

## Real vendors

**Gateway** picks where egress goes:

| Preset | URL |
|---|---|
| Dev | `http://localhost:8787/gateway` (`npm run dev` in da-sites/da-msm) |
| Preview | `https://<branch>-da-msm.adobeaem.workers.dev/gateway` |
| Prod | `https://da-msm.adobeaem.workers.dev/gateway` |
| Custom | any URL; it should end in `/gateway` |

The URL is kept in localStorage.

### How the gateway is used

The tester builds one gateway client (`createGatewayClient`) and one core (`createLocalizationCore`) per org and gateway URL, and builds them again when either changes. A loopback `http` gateway (Dev) gets `dev: true` on both; any other URL must be `https`, else Load fails with `no-gateway` before anything is sent. The app wraps the client (`gateway.js`) to log every egress with redacted headers, to answer the stub vendor, and to log the connector list.

- The connector comes from the gateway's `GET <gateway>/connectors` list, not from a folder. **Load from gateway** reads the list for the picker (shown with two or more connectors) and loads the chosen id with `core.getConnector({ site, connector, options })`; the core reads the list itself. An `{ version, integrity }` entry loads from jsDelivr at that version and must match the integrity. A `{ version, url }` entry (da-msm dev mode) needs the Dev gateway (`dev-only` otherwise) and loads from that folder without the browser cache. Every Run, Continue and Retry loads it again, so a rebuild applies on the next run. Languages are `connector.getLanguages()`.
- Every egress is posted to `<gateway>/egress` as `{ connector: { id, version }, scope: { org, site, locations }, request }`, without credentials.
- The DA token goes as `Authorization` to an `https` gateway and, in Dev, to `http://localhost`, `127.0.0.1` and `[::1]`. The gateway uses it to check your access to the site.
- The **Config** stage adds, when missing, a `connectors` row `{ id }` to `/.da/loc/config/translation.json` and a `locations` row `{ path, source }` per target folder to `/.da/loc/config/locations.json`. It only appends rows; it creates a file that does not exist. A `use` row in `translation.json` makes it edit that other site's `translation.json` instead. Use a test site: these are the site's real translation configs.
- A gateway error (`{ error, message }`) is returned to the connector with that code, for example `scope-invalid` or `secret-missing`, and shown with a hint. An unreachable gateway is a `vendor-error` with a hint in the log.

### Credentials

**Credentials** (in 2 · Connector) lists each `auth.credentials` field of the manifest with its status from `GET <gateway>/credential-health`: stored, not stored, or invalid for this gateway.

- **Store** sends the value once with `POST <gateway>/credentials` (with `replaces` when one is stored) and writes the returned id as a `{ connector, field, id }` row to the `credentials` sheet of `translation.json`. The value is not kept in the tester and never logged.
- **Remove** deletes it with `DELETE <gateway>/credentials/{id}` and drops the row.
- Storing and removing need write access on `translation.json` of the site (or of its `use` site).
- Config fails with `secret-missing` or `secret-invalid` while a required credential is not stored.

Credential ids belong to one gateway. Dev, Preview and Prod each have their own store, but they share the site's `translation.json`. An id stored through Dev reads as invalid through Prod. Store the credential again after you change the gateway (the tester then stores a new one without `replaces`), or use a separate test site per gateway.

### Testing an unpublished connector (Dev)

1. In adobe/aem-translation-connectors, run `npm install`, then `npm run dev -w packages/sdk` from the root (adobe/aem-translation-connectors#40). It builds the connectors, serves each one at `http://127.0.0.1:7431/<id>/` and prints a `connectors.dev.json`. It rebuilds on every change; `npm run dev -w packages/sdk -- <id>` serves only that connector and `npm run dev -w packages/sdk -- --port <port>` uses another port.
2. In da-sites/da-msm, save the printed JSON as the gitignored `connectors.dev.json` and run `npm run dev`. The gateway runs at `http://localhost:8787/gateway`. Restart it after you change `connectors.dev.json`.

   ```json
   { "<id>": { "version": "1.0.0", "url": "http://127.0.0.1:7431/<id>/" } }
   ```

3. In the tester, choose Gateway **Dev**, pick the connector, store its credentials, and press **Run**.

A rebuild applies on the next Run. With the connector server down, the gateway answers `502 backend-error`.

#### Chrome blocks localhost

Chrome (142 and later) blocks requests from the tester to `localhost` with "Permission was denied for this request to access the `loopback` address space". The tester runs in a cross-origin frame of da.live. Chrome allows such a frame to reach localhost only when da.live delegates the permission, and da.live does not. You get no prompt, and site settings do not help. Load then fails with `loopback-blocked`: when a call to a loopback gateway or connector `url` fails, the tester checks the `loopback-network` permission to tell this apart from a server that is down.

Workarounds:

- Start a separate Chrome profile that treats the dev ports as public. Add any other port you use:

  ```bash
  open -na "Google Chrome" --args --user-data-dir=/tmp/chrome-lna \
    '--ip-address-space-overrides=127.0.0.1:8787=public,[::1]:8787=public,127.0.0.1:7431=public,[::1]:7431=public'
  ```

- Or run the tester itself locally (`aem up` in aem-apps) and open the app URL with `?ref=local`. The frame is then on localhost too, which Chrome does not restrict.

Preview and Prod gateways are not on localhost, so they are not affected.

## Merge bundle

The core merges HTML into the existing target through `@adobe/da-merge` (the `merge` option of the core). The bundle is `tools/deps/da-merge/dist/index.js` (committed, minified ESM; `tools/deps/` is ignored by eslint and the license check). Rebuild after changing `tools/deps/da-merge/src/index.js` or the pinned dependencies:

```bash
npm run build:da-merge
```

If the merge has nothing to save (for example the target already matches), the core saves nothing and the item is `unchanged`, with the merge `report` in its status.
