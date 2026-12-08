# Request for Plugin

A DA (Document Authoring) plugin that enables content authors to submit publish requests for approval. This plugin is the **author-facing** side of the publish workflow, appearing as a dialog within the DA editing environment.

## How It Works

### Overview

When an author finishes editing content and wants to publish it, they open this plugin from the DA interface. The plugin automatically detects the current content path, identifies the appropriate approvers and CC recipients from the workflow configuration (including resolving distribution list groups), and lets the author submit a publish request with an optional note. The designated approvers then receive a notification (email) with CC recipients copied, along with a link to the [Publish Requests App](../../apps/publish-requests-inbox/) where they can review and approve or reject the request.

### Architecture

The plugin is a **thin REST client of [`publish-requests-worker`](https://github.com/cloudadoption/publish-requests-worker)**. It no longer resolves approvers or reads/writes the requests sheet itself — the worker is the single source of truth for approver resolution (pattern matching + DL-group expansion), sheet I/O, and email.

- **Web Component**: LitElement custom element (`<request-for-publish>`).
- **DA SDK**: authentication, context (org, site, path), and dialog rendering.
- **publish-requests-worker (REST)** — the plugin calls:
  - `GET /api/approvers` — resolved approvers + CC for the path
  - `GET /api/config` — workflow config (for display-only settings, e.g. comment requirements)
  - `POST /api/requests` — submit a request (worker resolves approvers, records the row, emails approvers + CC)
  - `POST /api/requests/withdraw` — cancel the author's own pending request
  - `GET /api/requests?role=requester` — the author's own pending requests
  - `GET /api/v2/backend` — where the site is (see below); v1 answers don't say
- **Helix Admin (client-side)**: previews the page under the user's session before submitting (admin.hlx.page, or api.aem.live on Helix 6 sites); the worker never calls Helix. Where to preview comes from the worker first:
  - The plugin asks `GET /api/v2/backend` (publish-requests-worker#42) with the user's token, once per page load, and uses its `hlx6` or `legacy`. That answer honours the site's Helix 6 pin and an operator's `da` pin, so a pinned Helix 6 site never goes to admin.hlx.page when the page's own admin ping fails.
  - When the worker can't say (`unknown`, an error, no answer within 5 s, or an older worker without the route), the admin ping decides, and when that fails too, the plugin previews on admin.hlx.page, as it did before Helix 6 support. A legacy site previews exactly as before.
  - The ping runs while the worker is asked, so this adds no wait. `v1Backend` and `askWorkerBackend` in `tools/shared/hlx6.js` implement it.
  - The ping's `x-api-upgrade-available` says a site can use the new API, not where its DA documents are: an overlay site gets it too. Only the worker's `da` pin can keep such a site on admin.hlx.page; see the worker README, *Helix 6 sites*.
- **Adobe IMS**: the user's IMS token is sent to the worker, which **derives the caller's identity from it** (the plugin never sends an email/approver list). The plugin also reads the user's email from the IMS profile for display.
- **Dual Mode**: fullsize-dialog (HTML entry point) or DA panel plugin (exported `init`).

### Initialization & submission flow

1. The plugin reads the user's email (IMS profile, for display) and the content path from the DA SDK context. Both dialog and panel entry points normalize the context, accepting `site` or the legacy `repo` field and removing a trailing `.html` from the path. This makes Prepare-menu source paths and Panels paths equivalent for preview, diff, lookups, and requests.
2. It calls `GET /api/config` (display settings) and `GET /api/approvers` (resolved approvers + CC). If the worker reports missing config or no matching rule, an error is shown and the form is hidden.
3. It calls `GET /api/requests?role=requester` to detect an existing pending request by this user for this path; if found, a "Request Pending" state is shown instead of the form.
4. The author optionally reviews the diff, adds a note, and clicks **Request Publish**.
5. The plugin previews the page via Helix (client-side), then `POST /api/requests` — the worker resolves approvers, records the pending row, and emails approvers + CC. A success confirmation lists the notified recipients. On a Helix 6 site a failed preview stops here: the plugin shows the error ("Preview failed (503). The request was not sent.") and sends nothing, as approvers would otherwise review a stale preview. On a legacy site the request is still sent after a failed preview, as before.

### When a Helix 6 site is busy

The API host allows 10 requests per second per site and topic (`source`, `preview` and `live` count apart) and, once a site goes over, refuses every call of that site and topic for 60 s. The refusal is a `429` with `retry-after: 60`, but a call that needs a new CORS preflight fails as a network error instead, because the preflight is refused too. The plugin sends the preview at the site's pace and, when it is refused that way, waits (the `429`'s `retry-after`, at most 60 s, or 60 s after a network error) and sends it once more; the button reads "Site is busy, waiting..." meanwhile. If the site is still busy, the plugin sends no request and says "The request was not sent. The site is busy right now. Try again in about a minute." (`pacedAemApiFetch` in `tools/shared/hlx6.js`). When the worker itself is rate-limited on a Helix 6 site, it answers `503` with `code: "rate-limited"` and the same message, which the plugin shows as it is; the plugin never sends a worker request again on its own.

### Approver resolution (server-side)

Approver/CC resolution — specificity-based pattern matching against the `publish-workflow-config` rules and distribution-list expansion via `publish-workflow-groups-to-email` — is performed by **`publish-requests-worker`**, not the plugin. See that repo for the matching semantics and rule format. The plugin only displays the approvers the worker returns; if no rule matches the path, the worker returns none and the plugin shows an error.

## Use Cases Handled

### 1. Submit a New Publish Request

The primary use case. The author sees the content path, preview URL, resolved approvers and CC recipients (with DLs expanded), and a content diff link. They add a description/note (optional by default; mandatory when `request.comments.required` is `true` in `publish-workflow-settings`) and submit. This:
- Sends the request via the Cloudflare Worker which emails the approvers (with CC recipients copied) with a review link
- Records the pending request in the DA requests sheet (requester, approver, path, comment, status)
- Shows a success confirmation with the list of notified approvers and CC'd recipients

### 2. Existing Pending Request Detection

If the author already has a pending request for the same content path, the plugin shows a "Request Pending" state instead of the form. This prevents duplicate submissions and displays:
- The content path
- The assigned approver
- The current status (`pending`)
- A note asking the author to wait for the existing request to be reviewed

### 3. Review Content Diff Before Submitting

Before submitting, the author can click the diff link to open the AEM Page Status diff tool (`https://tools.aem.live/tools/page-status/diff.html`). This shows a comparison of the preview (draft) content versus the currently live/published version, helping the author verify their changes are correct before requesting approval.

### 4. View Preview

The plugin generates and displays a preview URL (`https://main--{site}--{org}.aem.page/{path}`) that the author can click to see how the content will look when published.

### 5. Approver Transparency

The plugin clearly shows which approvers and CC recipients will receive the request (with DLs fully resolved to individual names), along with the source of the detection:
- **Config-based**: "Approvers and CC determined by content path rules" — matched from the workflow config
- **Error**: If no matching rule is found or the config is missing, an error message is shown instead of the form

### 6. Site Not Set Up

If the site isn't registered with the worker, or has no `publish-workflow-config` in the site or org config, the plugin shows **Site Not Registered** or **Setup Incomplete** with a link to the [Publish Requests Setup](../../apps/publish-requests-setup/README.md) app, where a config admin can finish setup for Request Publish - Single Step.

- **Not registered**: `GET /api/config` answers `403`, and `GET /api/site-config` then answers `404` with `availableProviders`.
- **No approval rules**: `GET /api/config` answers `{ "config": null }`.

Any other answer (no access, an outage, a network failure) shows the error below instead, without the link.

The link is always the plain production URL `https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup?org={org}&site={site}`, with the values URL-encoded. It never carries `ref` or `env`, even when the plugin itself was opened with them.

### Recipient domains not allowed

The worker emails only addresses in the site's allowed email domains (`allowedEmailDomains` in its registration, else `adobe.com`). Submitting or resending a request whose approvers or CC include another domain answers `403` ("One or more approver or CC email domains are not allowed for this org"), and nothing is saved or sent. The plugin shows this as a recipient-domain problem, naming the domains when the worker sends them, with a hint that a config admin can allow them under Registration in the setup app. It is not a registration or setup problem.

If the config exists but no rule matches the current content path, an error is shown:

> *"No approver rule found matching path "{path}". Please add a matching pattern to the "publish-workflow-config" tab."*

In all cases, the submission form is not rendered and the author cannot submit a request.

### Paths in a `.da` folder

A `.da` folder holds site configuration and Request Publish data, the requests sheet among them, and on Helix 6 a previewed `/.da/*.json` is served publicly. The plugin never previews or submits a page with a `.da` folder segment (in any case, also percent-encoded): **Request Publish** shows the worker's message, "Request Publish doesn't handle paths in a .da folder: they hold site configuration and workflow data, which must not be previewed or published.", before anything is previewed or sent. The worker refuses such requests too (`400 path-not-allowed`). Look-alike paths such as `/data` or `/report.data.json` are unaffected. An older pending request for such a page can still be withdrawn.

### 7. Session/Auth Issues

If the user's email cannot be determined from the Adobe IMS token (e.g., expired session), the submit is blocked with an error message: "Could not determine your email. Please try again."

### 8. Submission Failure Handling

If the request fails to submit (network error, worker error, etc.), an error message is displayed and the form remains active so the author can retry.

## File Structure

| File | Description |
|------|-------------|
| `request-for-publish.html` | Entry HTML for fullsize-dialog mode; loads DA SDK and the plugin module |
| `request-for-publish.js` | Main LitElement component with form, states, and event handlers; includes both dialog and panel mode initialization |
| `request-for-publish.css` | Styles for all component states (form, pending, success, loading) |
| `utils.js` | Thin REST client over `publish-requests-worker` (approvers/config fetch, submit/resend/withdraw, existing-request check) + client-side Helix preview + IMS profile fetch |

## Configuration

### DA Config API (approver rules + groups)

The workflow configuration is read from the **DA Config API** as tabs within the root config:

- **Site-level** (primary): `GET https://admin.da.live/config/{org}/{site}/`
- **Org-level** (fallback): `GET https://admin.da.live/config/{org}/`

These tabs are read by **`publish-requests-worker`** (for approver resolution and rule enforcement); the plugin only reads display-only settings from them via `GET /api/config`. The config is a multi-sheet JSON with these tabs:

- **`publish-workflow-config`** tab: Path-based rules with `Pattern`, `Approvers`, `CC`, and `NotifyOnReject` columns. Patterns support wildcards (e.g., `/drafts/*`, `/*`)
- **`publish-workflow-groups-to-email`** tab: Maps distribution list group names (e.g., `dl-reviewers@example.com`) to comma-separated individual email addresses
- **`publish-workflow-settings`** tab: Key-value settings for the publish workflow (see below)

If the `publish-workflow-config` tab is not found at either level, the plugin shows an error message and disables submission.

#### `publish-workflow-settings` tab

The `publish-workflow-settings` tab holds key-value pairs that control optional workflow behavior. Add a row for each setting:

| Key | Value | Description |
|-----|-------|-------------|
| `request.comments.required` | `true` or `false` | When `true`, the description field ("Please provide a description of your website content changes...") becomes mandatory. Default: `false`. |
| `request.comments.length` | number | Minimum character length for the description when comments are required. Fallback: `10` if missing or invalid. |

**Example:**

| key | value |
|-----|-------|
| `request.comments.required` | `true` |
| `request.comments.length` | `25` |

### `/.da/publish-workflow-requests.json` (DA Source API)

Tracks pending publish requests with columns: `requester`, `approver`, `path`, `comment`, `status`, `created`

**Access requirements:** the worker reads and writes this sheet **on the author's behalf, using the author's forwarded IMS token** — so authors still need **write access** to `/{org}/{site}/.da/publish-workflow-requests.json` for the Request Publish workflow to work.

Configure access in the DA config at `/config/{org}/` (or `/config/{org}/{site}/` if using site-level config). Grant the IMS group that contains your authors **write access** to the `/{org}/{site}/.da/publish-workflow-requests.json` sheet. Without this permission, the worker's write fails and the request is rejected.

## Plugin Modes

### Fullsize Dialog Mode (Primary)

The plugin runs as a standalone page loaded in a DA dialog. The HTML file bootstraps the DA SDK, and the component self-initializes by reading context from the SDK.

### Panel / Sidekick Mode (Available)

The plugin exports a default `init` function compatible with the DA plugin panel API. This allows it to be rendered in a sidebar panel, though the dialog mode is the primary usage pattern.

```javascript
export default async function init({ context, token }) {
  return {
    title: 'Request Publish',
    panel: {
      render: (container) => { /* mounts the component */ },
    },
  };
}
```

## States

The plugin renders one of these states at any time:

| State | Trigger |
|-------|---------|
| Loading | Initial load, fetching user profile and approver config |
| Form | No existing pending request; ready for submission |
| Pending | An existing pending request for this path/user already exists |
| Submitted | Request was successfully submitted |
