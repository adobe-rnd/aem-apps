# Publish Requests App

A full-page DA (Document Authoring) application that allows designated approvers to review, approve, or reject content publish requests. This app is the **approver-facing** side of the publish workflow.

## How It Works

### Overview

When an author submits a publish request (via the [Request for Publish Plugin](../request-for-publish-plugin/)), an email notification is sent to the designated approver(s). The approver can either open the app directly (without a `path` parameter) to see **all** pending requests they can act on, or open a specific request link to review a single request.

### Architecture

The app is a **thin REST client of [`publish-requests-worker`](https://github.com/cloudadoption/publish-requests-worker)** for all workflow bookkeeping. It still publishes content client-side via Helix (under the approver's session); approver resolution, sheet I/O, and email are the worker's job.

- **Web Component**: LitElement custom element (`<publish-requests-inbox>`).
- **DA SDK**: authentication and context.
- **Helix Admin (client-side)**: publishes content — single `POST /live/{org}/{site}/main/{path}` or [bulk publish](https://www.aem.live/docs/admin.html#tag/publish/operation/bulkPublish) `POST /live/{org}/{site}/main/*` (Approve All) — under the approver's session. Helix 6 sites use `https://api.aem.live/{org}/sites/{site}/live/...` instead. Where a site is comes from the worker first (see **Where a site is** below).
- **DA Admin (client-side)**: after a confirmed publish, the inbox creates an **Approved & Published** version for an existing DA page or JSON sheet. It skips media files. The approver needs DA read and write access to the source. If the source check or version fails, the inbox shows a warning without undoing the publish. The version captures the current DA source, not the published preview. On DA, creating this version updates the source's last-modified time. On Helix 6 sites the inbox creates the version in the source bus (`POST /{org}/sites/{site}/source/{path}/.versions` on `api.aem.live`, the label as `comment`); with neither a worker nor a ping answer, it uses DA. The source-bus call answers 404 for a missing source and leaves the source's last-modified time alone. Version requests start at least 125 ms apart. A version request that gets a 429 waits and is sent again. One that gets a 503 or a network error is not, because the server may already have created the version.
- **publish-requests-worker (REST)** — the app calls:
  - `GET /api/requests` — pending requests the caller can approve; `?role=requester` for the caller's own
  - `GET /api/approvers`, `GET /api/config` — resolved approvers / config (display)
  - `POST /api/requests/approve` — record approval (remove rows + email authors) after publishing
  - `POST /api/requests/reject` — reject (remove row + email author)
  - `POST /api/requests` `{ resend: true }` and `POST /api/requests/withdraw` — for the my-requests view
  - `GET /api/v2/backend` — where the site is (see below); v1 answers don't say
- **Adobe IMS**: the user's token is sent to the worker, which **derives identity from it**; the app also reads the user's email from the IMS profile for display.

### Two Operating Modes

#### Inbox Mode (no `path` parameter)

Opened with `org` and `site`: the app calls `GET /api/requests`, which returns only the pending requests the caller is **authorized to approve** (the worker does the matching, DL expansion, and `cc.can-approve` check). It renders per-request approve/review/diff actions plus an **Approve All** bulk action.

#### Single-Review Mode (with `path` parameter)

Opened from an approval-email link with a `path`: the app finds that path in `GET /api/requests` to confirm it's pending and approvable, then renders the full review interface (diff, approve, reject).

### Approver resolution (server-side)

Specificity-based pattern matching against `publish-workflow-config` and distribution-list expansion via `publish-workflow-groups-to-email` are performed by **`publish-requests-worker`** — `GET /api/requests` already returns only the caller's approvable requests, and `GET /api/approvers` returns the resolved list for a path. See that repo for the matching semantics and rule format.

### URL Parameters

| Parameter | Required | Description |
|-----------|----------|-------------|
| `org`     | Yes      | The DA organization (e.g., `my-org`) |
| `site`    | Yes      | The DA site / repository (e.g., `my-site`) |
| `path`    | No       | The content path to review. If omitted → inbox mode |
| `author`  | No       | Email of the author who submitted the request |
| `preview` | No       | URL to the preview version of the content |
| `comment` | No       | Comment/note from the author |

**Inbox URL (all pending requests):**
```
/tools/publish-requests-inbox/publish-requests-inbox?org=my-org&site=my-site
```

**Single-review URL (specific request):**
```
/tools/publish-requests-inbox/publish-requests-inbox?org=my-org&site=my-site&path=/drafts/my-page&author=author@example.com
```

### Where a site is

The inbox decides where to publish, version and read each site the same way, for every call (`siteBackend` in `api.js`):
- It asks the worker's `GET /api/v2/backend` (publish-requests-worker#42) with the user's token, once per worker, site and page load (a CI answer never serves the production worker), and uses its `hlx6` or `legacy`. That answer honours the site's Helix 6 pin and an operator's `da` pin, so a pinned Helix 6 site never goes to admin.hlx.page or DA when the page's own admin ping fails.
- When the worker can't say (`unknown`, an error, no answer within 5 s, or an older worker without the route), the admin ping (`x-api-upgrade-available`) decides. When that fails too, the inbox uses admin.hlx.page and DA, as it did before Helix 6 support. A legacy site works exactly as before.
- The live host behind **View Published Content** (`host` in the sidekick config) comes from `https://api.aem.live/{org}/sites/{site}/sidekick`, and from admin.hlx.page only when the ping says the site is legacy. When it can't be read, the link uses `main--{site}--{org}.aem.live`.
- The ping runs while the worker is asked, so this adds no wait (`v1Backend` and `askWorkerBackend` in `tools/shared/hlx6.js`).
- The ping's header says a site can use the new API, not where its DA documents are: an overlay site gets it too, and no platform signal tells the cases apart. Only the worker's `da` pin can keep such a site on DA; see the worker README, *Helix 6 sites*.

### When a Helix 6 site is busy

A publish or bulk publish goes out at most once, since the next click checks the request again; while the API host rate-limits the site, the inbox says "The site is busy right now. Try again in about a minute." A job watch waits for the site with "The site is busy right now. Waiting about a minute before trying again…" and gives up after about 3 minutes with "The site is busy right now, so the publish job could not be checked." Versioning stops at the first busy answer and names the pages left without a version. The worker's `503` `rate-limited` answer shows as it is (`pacedAemApiFetch` and `watchAemApiJob` in `tools/shared/hlx6.js` describe the limits).

On a Helix 6 site the worker also answers `503` `requests-unavailable` or `config-unavailable` when it couldn't read the requests sheet or the workflow config right now (publish-requests-worker#42). The inbox, the review page and the approver check show that message too, instead of an empty inbox, "No pending publish request found" or "not authorized". A refusal (`403`) keeps its handling: no requests, or not authorized. Legacy sites never get these codes.

## Use Cases Handled

### 1. View All Pending Approvals (Inbox)

The landing page when no `path` is specified. Displays a list of all pending publish requests that the logged-in user is authorized to approve. Each item shows the content path, requester, the author's comment (if provided), and action buttons (Diff, Review, Approve).

### 2. Approve All Pending Requests (Bulk Publish)

From the inbox, the approver can click **"Approve All"** to bulk-publish all visible pending requests in a single operation using the [AEM Admin bulk publish API](https://www.aem.live/docs/admin.html#tag/publish/operation/bulkPublish).

**How it works:**
1. The inbox sends the pending paths in one `POST` to `https://admin.hlx.page/live/{org}/{site}/main/*` (Helix 6: `https://api.aem.live/{org}/sites/{site}/live/` with `forceAsync: true`). Requests in a `.da` folder are left out (see below) and named in the result.
2. The API returns a job. The inbox polls it every 2 seconds, for up to 60 seconds. On Helix 6 (a job on `api.aem.live`) the inbox watches it as the v2 inbox does: a status read that answers `5xx` is read again until the time is up, since the job is the only record of which pages went live; a read the rate limit refused is read again after its `retry-after` (60 s after a network error), and that wait is added to the time, up to 3 minutes in all; any other refusal ends the watch, and so does a job that is `cancelled` or `expired`. A read still running when the time is up, its body included, is aborted, and the watch ends with what the job last reported. A legacy job is watched as before: its first failed read ends the watch.
3. The inbox sends one `POST /api/requests/approve` for the confirmed paths (job resources with status 200 or 304). The **worker** removes those pending rows and emails the authors. Unconfirmed paths remain in the inbox. On Helix 6 only the requests the worker recorded (its `approved`) leave the list; a published request it didn't record stays, and the message says why: "Published, but no longer pending, so not recorded: {paths}." (`notFound`), "Published, but not recorded: you can't approve {paths}." (`unauthorized`), or "Published, but the approval wasn't recorded for: {paths} ({error}). Refresh to check them." when the call failed or its answer left them out. A legacy site keeps its answers as before. On Helix 6 a failed watch counts too, as in the v2 inbox: when the job is `cancelled` or `expired`, the time runs out while it is still running, or its status read is refused, the pages the job had confirmed by its last read are recorded, and the rest are reported as not confirmed, with the reason and "Check the live pages before retrying." A failed legacy watch records nothing: the inbox says the job did not complete in time, as before.
4. The inbox then tries to create an **Approved & Published** DA version for each confirmed page or sheet.

### 3. Author Email Notification on Publish

After a successful publish (single, inbox, or bulk), the app calls `POST /api/requests/approve` for the published paths; the **worker** emails the original author(s) — one consolidated email per author listing their just-published pages, with live links. On bulk publish with partial failures, only authors of succeeded pages are notified.

### 4. Approve a Single Request from Inbox

Each inbox item has an individual **"Approve"** button that publishes just that one request. The item is removed from the list upon success, and a publish notification email is sent to the author.

### 5. Review & Approve a Single Request

The full review page for a specific request. The approver sees the content path, author, author's comment (loaded from the requests sheet or URL params), preview link, and a content diff link. They can click **"Approve & Publish"** to publish the content. A publish notification email is sent to the author upon success.

### 6. Reject a Publish Request

From the single-review page, the approver provides a mandatory reason and clicks **"Reject Request"**. The app calls `POST /api/requests/reject`; the worker removes the pending row and emails the author (and DigiOps) the reason.

### 7. Review Content Diff

Both the inbox (per-item) and the review page provide links to the AEM Page Status diff tool, allowing the approver to compare preview vs. live content before making a decision.

### Paths in a `.da` folder

A `.da` folder holds site configuration and Request Publish data, the requests sheet among them, and on Helix 6 a previewed `/.da/*.json` is served publicly. The inbox never publishes a page with a `.da` folder segment (in any case, also percent-encoded):
- **Approve** and **Approve & Publish** show the worker's message, "Request Publish doesn't handle paths in a .da folder: they hold site configuration and workflow data, which must not be previewed or published.", and publish nothing.
- **Approve All** leaves such requests out, publishes the rest, and ends its result with "Not published: {paths}. {message}".
- The worker refuses to approve or reject them too (`400 path-not-allowed`); their requester can still withdraw them.

### 8. No Pending Request

If an approver opens a link for a request that has already been processed, the app shows a "No Pending Request" page with a link back to the inbox.

### 9. Unauthorized Access

If a user is not an authorized approver for the given content path (after group resolution), the app shows a "Not Authorized" page listing who is authorized.

### 10. Empty Inbox

If the user has no pending requests to act on, the inbox displays an empty state message.

### 11. Site Not Set Up

Before loading requests, the app checks that the site exists, is registered with the worker (`GET /api/site-config`), and has `publish-workflow-config` rules in the site or org config. If it isn't registered (`404` with `availableProviders`) or has no rules, it shows **Not Set Up Yet** with a link to the [Publish Requests Setup](../publish-requests-setup/README.md) app and a **Check Again** button. A site or org config that doesn't exist (`404`) counts as having no rules. If either config can't be read, or the worker can't say (no access, an outage, or no `/api/site-config` route), the app carries on and lets the worker gate each call. On Helix 6 sites (see **Where a site is**), the site config is `config/editor/da.json` on `api.aem.live`, the worker says which rules the org config adds (`GET /api/config`), and the DA org listing isn't checked because it doesn't show those sites. With neither a worker nor a ping answer, the app reads the site from DA, as it did before Helix 6 support.

The link is always the plain production URL `https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup?org={org}&site={site}`, with the values URL-encoded. It never carries `ref` or `env`, even when the inbox itself was opened with them, and opens in a new tab.

A **Resend** whose approvers or CC include an email domain the site doesn't allow (`allowedEmailDomains` in its registration, else `adobe.com`) answers `403` ("One or more approver or CC email domains are not allowed for this org"), and nothing is sent. The inbox shows it as a recipient-domain problem, naming the domains when the worker sends them, with a hint that a config admin can allow them under Registration in the setup app; it is not a registration or setup problem.

### 12. Session/Login Issues

If the user's email cannot be determined from the Adobe IMS token, a warning is shown and action buttons are disabled.

## File Structure

| File | Description |
|------|-------------|
| `publish-requests-inbox.html` | Entry HTML that loads DA SDK and the app module |
| `publish-requests-inbox.js` | Main LitElement component with inbox and review modes, all UI states and event handlers |
| `publish-requests-inbox.css` | Styles for all component states (inbox, review, approved, rejected, error, etc.) |
| `api.js` | Thin REST client over `publish-requests-worker` (list/approve/reject/withdraw/resend, approvers/config) + client-side Helix publish (single & bulk) + job polling + IMS profile fetch |

## Configuration

### DA Config API (approver rules + groups)

The workflow configuration is read from the **DA Config API** as tabs within the root config:

- **Site-level** (primary): `GET https://admin.da.live/config/{org}/{site}/`
- **Org-level** (fallback): `GET https://admin.da.live/config/{org}/`

These tabs are read by **`publish-requests-worker`** (approver resolution + rule enforcement); the app reads display-only settings via `GET /api/config`. The config is a multi-sheet JSON with these tabs:

- **`publish-workflow-config`** tab: Path-based rules with `Pattern`, `Approvers`, `CC`, and `NotifyOnReject` columns
- **`groups-to-email`** tab: Maps distribution list names to comma-separated individual email addresses

If the `publish-workflow-config` tab is not found at either level, the app shows an error.

### `/.da/publish-workflow-requests.json` (DA Source API)

Tracks pending publish requests with columns: `requester`, `approver`, `path`, `comment`, `status`, `created`

## States

The app renders one of these states at any time:

| State | Trigger |
|-------|---------|
| `loading` | Initial load, fetching user profile and data |
| `inbox` | No `path` param — shows all pending requests for the user |
| `review` | Valid pending request found and user is authorized |
| `approved` | Content successfully published |
| `rejected` | Request successfully rejected and notifications sent |
| `no-request` | No pending request found for the given path |
| `unauthorized` | Current user is not an authorized approver (after group resolution) |
| `site-not-found` | The org exists but has no such site |
| `not-set-up` | Unregistered or no approval rules; links to the setup app |
| `error` | Missing required URL parameters or auth failure |
