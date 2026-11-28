# Loc test app

A test app for the msm-next translation core (slice 2). It runs core inside da.live with the real IMS token, origin, and connector sandbox. It is not the dashboard. It lives on the `loc-test-app` branch and never merges to `main`.

It touches only `/msm-next-checks/` on the test site, plus the loc config and state files (`/.da/loc/...`) that belong to that folder.

## Vendored core

`tools/deps/da-translation-core/` holds two bundles and the record of where they came from:

| File | What |
|---|---|
| `core.js` | `da-translation-core` built with its own `npm run build`; da-merge is included |
| `canonicalize.js` | `DaMerge` and `canonicalize` (da-parser and yjs bundled, as in da-nx's `nx/deps/da-merge`). Built from `src/canonicalize.js` |
| `build.json` | The da-tools commit (`sha`, `branch`, `dirty`) the bundles were built from |

Rebuild after core changes (the default path is `~/dev/worktrees/da-tools-translation-core`):

```sh
DA_TOOLS=/path/to/da-tools npm run build:loc-test-deps
```

## Run

1. Start the dev gateway (see "Dev environment" in its README): create `.dev.vars` with a seal key, then `npm run dev:local` in the gateway repo. It listens on `http://localhost:8787`. Chrome may ask to allow access to the local network.
2. Open `https://da.live/app/adobe-rnd/aem-apps/tools/apps/loc-test/loc-test?ref=loc-test-app`. Sign in first.
3. Check the settings, then run the steps in order. Settings are saved in `localStorage`.

| Setting | Default |
|---|---|
| Org / Site | `shsteimer` / `da-playground` (Helix 5). Use `source-bus-playground` for Helix 6 |
| Gateway URL | `http://localhost:8787` |
| Dev connector base | `{gateway}/dev/connectors` |
| Source / target location | `/msm-next-checks/en` / `/msm-next-checks/de` |
| Source / target language | `en` / `de` |

| Connector id | `sample`. One connector only; routing is `*` to it |
| Connector options | JSON object, default `{"project":"demo"}`. Becomes the `options` rows |
| Credentials | JSON list of `{field, value}`, default `[{"field":"apiKey","value":"fake-api-key"}]`. The field is masked in the UI. Each entry is sealed through the gateway and only the sealed value is written. Values are kept in memory only: `localStorage` saves the field names with empty values, and the app clears the values after step a succeeds. Enter them again before each step a. The Node runner and Playwright read `LOC_TEST_CREDENTIALS` from the environment |

The locations must stay under `/msm-next-checks/`.

To test your own connector, set its id, options, and credentials. Step a seals every credential for that connector and field, and writes the connectors, routing, options, and credentials rows. Step c tests that connector. The connector must be installed in the gateway (the dev gateway serves dev connectors from `{gateway}/dev/connectors`). Steps a and h treat the config as the app's own only if its single connector is the configured id, so change the connector only after running step h.

## Steps

Each step shows the raw JSON result or the error. A method that core reports as `not-implemented` shows "Not available yet".

| Step | Calls | Expected |
|---|---|---|
| a. Set up test config | Marker file `/msm-next-checks/loc-test-marker.json`; gateway `POST /seal` for each credential; `translation.write`; `config.write`; writes `/msm-next-checks/en/test-page.html` | `ok`. Refuses, writing nothing, if a loc config exists without the marker |
| b. Load config + tree | `config.read`, `tree`, `translation.read`, `translation.credentialHealth` | No error issues; the `de` location has source `en`; the credential shows as set |
| c. Test connection | `translation.testConnection(site, connector)` | The connector's languages. Needs the gateway and write on the `de` location |
| d. Status | `status` for the target page, `statusMany` on the target location (refresh `all`, waits for the background refresh) | The target page is `not-created` |
| e. Plan translate | `plan({ action: 'translate', ... })`, reading `{ ok, plan }` | A plan with one `create` item. Keeps the plan for step f |
| f. Execute and advance | `execute(plan)` (`{ ok, groupId, jobs, notStarted }`; refs come from the job records), then `jobs.advance` up to 20 times, 2 s apart, until the state is `done`, `done-with-issues`, or `cancelled`. "Advance once" runs one advance | Job `done`. The stub vendor needs three status polls. `done-with-issues` shows as `ok: false` |
| g. Show job record and returned page | `jobs.list` (`{ ok, jobs }`), `jobs.get` (`{ ok, job, etag }`), then reads the target page | An uppercased copy of the source text at `/msm-next-checks/de/test-page.html` |
| h. Clean up | Deletes the test pages, everything under `/.da/loc/index/msm-next-checks`, job records whose items are all under `/msm-next-checks/`, and (only with the marker) the folder content, config files, and marker | `ok: true`. Without the marker, config files and unknown folder content stay |

Steps e to g need the browser connector host, so the Node runner skips them. If a job item waits with `needs-confirmation`, step f stops and shows a "Confirm destructive" button. That button either reruns `execute` with `confirm: true` (when core refused the plan) or advances with `confirmDestructive` set from the job record's items (`key`) and each target page's live ETag, read when you confirm. The record's `target.etag` is stale when the page changed after the plan.

Core options: the app passes the SDK user as `user` when it has one, and always an `allowlist`: the "Org allowlist" setting (comma-separated, or `*`), or the current org when it is empty. The Node runner passes the org.

Step f keeps advancing a `waiting` job. When items carry `retryAt`, it waits until the earliest one (at most 30 s) before the next advance. Step g adds a per-job summary of item states, reasons (for example `target-suspended`, `vendor-sign-in-required`, `job-in-flight`), `retryAt`, and `job.confirmed`.

## Playwright test

`e2e/` drives steps a to h in a headed browser with a persistent, signed-in profile. It skips unless all required variables are set.

```sh
cd tools/apps/loc-test/e2e
npm install
npx playwright install chromium
LOC_TEST_PROFILE=$HOME/.loc-test-profile LOC_TEST_ORG=shsteimer LOC_TEST_SITE=da-playground LOC_TEST_GATEWAY=http://localhost:8787 npx playwright test
```

First run: the browser opens; sign in to da.live in it, then rerun. Required variables: `LOC_TEST_PROFILE`, `LOC_TEST_ORG`, `LOC_TEST_SITE`, `LOC_TEST_GATEWAY`; the test sets them in the app. Optional: `LOC_TEST_CONNECTOR`, `LOC_TEST_OPTIONS`, `LOC_TEST_CREDENTIALS` (same formats as the settings; defaults are the sample connector), `LOC_TEST_REF`, `LOC_TEST_URL`. Step h always runs, so the test deletes its files.

Without a browser, `DA_TOKEN_FILE=<json with access_token> SITE=org/site GATEWAY=http://localhost:8787 node tools/apps/loc-test/e2e/run-node.mjs [--no-cleanup]` runs steps a, b, d, h through the same `steps.js`. It needs linkedom from the da-tools worktree (`DA_TOOLS`). It also reads `LOC_TEST_CONNECTOR`, `LOC_TEST_OPTIONS`, and `LOC_TEST_CREDENTIALS`, and never prints credential values.

Unit tests for the fixtures and the cleanup rules are in `test/tools/apps/loc-test/` and run with `npm test`.
