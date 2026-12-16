# Publish Requests Inbox (v2)

The approver-facing v2 inbox is a thin REST client of
[publish-requests-worker](https://github.com/cloudadoption/publish-requests-worker).
It supports queue, single-page review, and the requester's own requests. The worker
owns identity, authorization, configuration, approval steps, sheet I/O and email;
the inbox publishes content under the approver's Helix session.

## Opting in

V2 is opt-in. The [Publish Requests Setup](../publish-requests-setup/README.md) app does all of this from one page for Request Publish - Multi Step. When a site isn't registered (`GET /api/v2/site-config` answers `404` with `availableProviders`) or has no approval rules (`GET /api/v2/config` answers `config: null`), this inbox shows **Not Set Up Yet** with a link to it; when the worker can't say, it carries on. The link is always the plain production URL `https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup?org={org}&site={site}`, URL-encoded and without `ref` or `env`, even when the inbox was opened with them. By hand, it takes three pieces:

1. Deploy a worker with the `/api/v2/` contract described below and register the site with access to its requests sheet.
2. Point the site's inline library entry to `/tools/plugins/request-for-publish-v2/request-for-publish-v2.html`. See the [v2 plugin setup](../../plugins/request-for-publish-v2/README.md#opting-in).
3. Use `/tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2` for inbox links. Worker v2 emails must link to this inbox, not v1.

For the hosted app, open:

```text
https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2?org=my-org&site=my-site
```

The v1 [inbox](../publish-requests-inbox/README.md) and
[plugin](../../plugins/request-for-publish/README.md) remain separate and unchanged.
Installing v2 code alone does not opt a site into v2; do not mix a v1 client with
the v2 workflow.

### URL Parameters

| Parameter | Required | Description |
|-----------|----------|-------------|
| `org` | Yes | Content organization, not the app-host organization. |
| `site` | Yes | Content site / repository. |
| `path` | No | Site-relative page path for single-review mode; omit for the inbox. |
| `env` | No | On non-local hosts, `ci` selects the CI worker; otherwise production is used. Localhost and 127.0.0.1 always use the local worker at port 8787. |
| `ref` | No | App-code branch selector, preserved in review/inbox navigation; does not change the `main` content publish target. |
| `requester` | No | `true` opens My Requests when no path is supplied. It is a view selector, not an identity override. |

Legacy `preview`, `author`, and `comment` parameters are ignored. Requester,
comments and approval data come from the authenticated worker response; preview
links are constructed from the site and validated path.

```text
/tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2?org=my-org&site=my-site&path=/drafts/my-page&env=ci&ref=rpfix
/tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2?org=my-org&site=my-site&requester=true
```

## Multi-step approvals

The worker returns `stepInfo`, `canApproveNow`, and `isFinal` for each pending
request. `stepInfo` describes progress; `isFinal` is authoritative for finality.
Never infer permission to publish from step counts or `lastStaffed` alone. Missing
or incomplete approval metadata must fail closed.

Only a currently authorized reviewer can act. **Awaiting other reviewers** means
the request is pending but the caller cannot approve the current step, including
when they are a reviewer of a later step. It is not a publish action.

Intermediate approvals record the expected `step` without publishing and advance
to the next staffed step. Only the last staffed step publishes, and only when the
worker explicitly returns `isFinal: true`. Unstaffed steps are skipped by the
worker. Each staffed step needs any one eligible approver, not every reviewer.

Before an approval publishes or advances anything, the inbox re-reads the
request and checks that it is unchanged: same requester and creation time, same
current step and finality, and `canApproveNow: true`. A single approval re-reads
its page (`role=page`). **Approve All** re-reads the whole inbox once
(`role=approver`) and checks every selected row against that one answer, taking
the first pending row for a path, as the worker approves it: on
Helix 6 each worker read costs at least three `api.aem.live` calls, which share
the project's limit of 10 requests per second, so one read per row could exhaust
it before anything is published. If any row changed, Approve All does nothing
and asks the reviewer to refresh. When it records intermediate steps first, which
takes a while with their emails, it re-reads the inbox once more right before the
bulk publish: a final row that changed meanwhile isn't published, and is named,
and when that read fails nothing is published. A conflict while recording is
left to the inbox read that ends Approve All, never a read per path.

## Worker API

All worker routes below use the full `/api/v2/` prefix. Each call includes `org`
and `site`, with the user's IMS bearer token; identity is derived by the worker.

| Method and route | Contract |
|------------------|----------|
| `GET /api/v2/config` | Display settings; enforcement remains server-side. |
| `GET /api/v2/approvers` | Resolved reviewers and workflow steps for a path. |
| `GET /api/v2/requests` | Approver queue by default; `role=requester` returns the caller's own requests. |
| `GET /api/v2/requests?role=page&path=/page` | Page progress; observer `comment` and `step` log are redacted. This does not grant approval permission. |
| `POST /api/v2/requests` | Create a request; `{ path, resend: true }` resends the requester's pending request. |
| `POST /api/v2/requests/approve` | `{ paths, step }` for intermediate approvals; `{ paths, step, final: true }` for final approvals after confirmed publication. |
| `POST /api/v2/requests/reject` | `{ path, reason }`; reason is mandatory and rejection ends the request. |
| `POST /api/v2/requests/withdraw` | `{ path }`; only the requester can withdraw. |

Use each path's current `step` when approving; group bulk approvals only when the
expected step and finality match. The worker revalidates the stored workflow and
authorization. A final approval requires `final: true`; it is not implied by
publishing first.

The response's `advanced` paths moved to another approval step and must show a
step-approved outcome, not a live link. Only `completed` paths have finished the
workflow and may show the published outcome. `approved` alone is not evidence of
publication. Inspect per-path `stale`, `unauthorized` and `notFound` results;
partial bulk success must not complete failed paths.

- `409` means the request is gone or the step/finality is stale: refresh worker state and require a new decision; never automatically retry the old approval.
- `emailErrors` in a successful response are success warnings: the sheet mutation succeeded but notification delivery failed. Surface the warning and refresh; do not repeat the mutation to resend email. The warning repeats the worker's note naming recipient domains the site doesn't allow, when it sends one.
- `401` is an authentication failure; `403` is an authorization or site-registration denial, not an empty queue.
- A resend (`POST /api/v2/requests` with `resend: true`) answers `403` with `code: "recipient-domain-not-allowed"` and `domains` when an approver or CC of the current step is outside the site's allowed email domains. The inbox shows it as a recipient-domain problem naming the domains, with a hint that a config admin can allow them under Registration in the setup app; it is not a registration or setup problem.
- `503` with `code: "registration-unavailable"` means the worker couldn't read the site registration. The inbox says it can't check right now, like any other outage, and never treats the site as unregistered.
- `500` and `502` indicate configuration/backend failures, not missing requests or an empty inbox. Keep an error state and refresh after resolving the cause.
- `503` with `code: "rate-limited"` means the API host rate-limited the worker on a Helix 6 site. The inbox shows the worker's message ("The site is busy right now. Try again in about a minute.") as it is and never sends the request again on its own. Other `5xx` answers show "The workflow backend is unavailable. Retry later." with the worker's message and the status.

## Publication and review

The inbox is **live-only**: it does not save or preview before publish. A final
single approval promotes the current preview with
`POST /live/{org}/{site}/main/{path}`. Bulk publication uses
`POST /live/{org}/{site}/main/*`, polls the job, and records final approvals only
for paths with confirmed success. Polling only reads the job (`.../details`),
for up to a minute: a status read that answers 429 or 5xx, or fails, is read
again; on Helix 6 a read the rate limit refused is read again after its
`retry-after` (60 s after a network error), and that wait is added to the
time, up to 3 minutes in all; a job that is `cancelled` or `expired` (Helix 6)
or any other refusal ends the watch, and a read still running when the time is
up, its body included, is aborted. Whatever the job last reported per path is kept, so pages it
confirmed are still recorded, and the bulk request is never sent again. Intermediate approvals perform no Helix content
operation. Review links compare preview versus live in the Page Status diff tool.
On Helix 6 sites the same calls go to
`https://api.aem.live/{org}/sites/{site}/live/...` instead of admin.hlx.page;
bulk publication sends `forceAsync: true` so there is a job to poll.

Where to publish comes from the worker: every v2 answer names the site's
`backend` (`hlx6`, `legacy`, or `unknown`), honouring the site's Helix 6 pin and
an operator's `da` override, and the inbox uses the one from its latest read for
the site: the re-read just before a single approval, the inbox list before
**Approve All**. Only when the worker can't tell (`unknown`, or an older worker
without the field) does the inbox ask the admin ping (`x-api-upgrade-available`)
itself. When neither can tell, it publishes and versions on admin.hlx.page and DA,
as before Helix 6 support (`writeBackend` in `tools/shared/hlx6.js`). The ping's header says a site can
use the new API, not where its DA documents are: an overlay site gets it too,
and no platform signal tells the cases apart. The worker pins such a site to
Helix 6 like any other; an operator's `da` pin is the escape hatch, and the
inbox follows it because the worker's answer wins.

**Requests in a `.da` folder.** A `.da` folder holds site configuration and
Request Publish data, the requests sheet among them, and on Helix 6 a previewed
`/.da/*.json` is served publicly. The inbox never approves or publishes a
request whose page has a `.da` folder segment (in any case, also
percent-encoded): a single approval shows the worker's message, "Request
Publish doesn't handle paths in a .da folder: they hold site configuration and
workflow data, which must not be previewed or published.", before anything is
read, published or recorded; **Approve All** leaves such requests out, approves
the rest, and names them in its result ("Not approved: {paths}. {message}"). The
worker refuses to approve or reject them too (`400 path-not-allowed`); their
requester can still withdraw them.

After a final publish is confirmed, the inbox sends the workflow approval to the
worker before it tries to create an **Approved & Published** DA version for each
existing page or JSON sheet. It skips media files and
requires DA read and write access to the source. If a source check or version
fails, the inbox shows a warning without undoing the publish. The version is a
**post-publish backup of the source**, not an audit record of what went live: it
captures the source as it is at that moment, which can differ from the preview
that was published, and it is created for every page the publish confirmed, also
when the worker did not record the approval. On DA, creating this
version updates the source's last-modified time. On Helix 6 sites (the backend
the inbox published on, see above), the inbox creates the
version in the source bus (`POST /{org}/sites/{site}/source/{path}/.versions` on
`api.aem.live`, the label as `comment`). The
source-bus call answers 404 for a missing
source and leaves the source's last-modified time alone. A version request that
gets a 429 waits and is sent again. One that gets a 503 or a network error is
not, because the server may already have created the version.

**When a Helix 6 site is busy.** A publish or bulk publish goes out at most
once, since the next click checks the request again; while the API host
rate-limits the site, the inbox says "The site is busy right now. Try again in
about a minute." A job watch waits for the site with "The site is busy right
now. Waiting about a minute before trying again…" and gives up after about 3
minutes with "The site is busy right now, so the publish job could not be
checked." Versioning stops at the first busy answer and names the pages left
without a version (`pacedAemApiFetch` and `watchAemApiJob` in
`tools/shared/hlx6.js` describe the limits).

**I-5 remains unresolved: unpinned preview.** The reviewed preview is not frozen
at submission. If an author re-previews before the approval click, live-only
publication can promote content the reviewer did not see. Fixing this requires
the worker to persist a preview baseline at request creation and the client to
verify it before publication; this documentation change does not implement it.
Do not add a fresh preview before approval: that would publish current DA source
rather than the reviewed preview. `ref` does not pin a content revision.

Publication and recording workflow completion are separate operations. A stale
final approval or backend failure can occur after content went live. Refresh and
reconcile the request and live status before another action; do not blindly
republish or treat request disappearance as proof of approval. Completed requests
are deleted; the worker does not retain an immutable approval history.

## Configuration

The worker reads site configuration at
`https://admin.da.live/config/{org}/{site}/`, falling back to
`https://admin.da.live/config/{org}/` when the site has no
`publish-workflow-config` tab. The app reads display settings through
`GET /api/v2/config`.

| Tab | Columns / purpose |
|-----|-------------------|
| `publish-workflow-config` | Canonical `Pattern`, `Workflow`, `Approvers`, `CC`. |
| `publish-workflow-steps` | `Workflow`, `Title`, `Description`, `Approvers`, `CC`, `CC can approve`; row order defines steps. |
| `publish-workflow-groups-to-email` | Optional distribution-list expansion. |
| `publish-workflow-settings` | Comment requirements, support, guidance, theme and inline-rule CC settings. |

The worker reads rules only from the `Pattern` column, in v1 and v2; other
columns such as `Path` are ignored. Header names are matched ignoring case:

| Pattern | Workflow | Approvers | CC |
|---------|----------|-----------|----|
| `/*` | | `web-team@example.com` | |
| `/products/*` | `legal-then-brand` | | |

Named workflows use the ordered rows in `publish-workflow-steps`; inline rules
form a single step. See the [plugin configuration](../../plugins/request-for-publish-v2/README.md#configuration)
for complete examples and matching rules. Pending rows live in
`/.da/publish-workflow-requests.json` with `requester`, `approver`, `path`,
`comment`, `status`, `created`, and the `step` approval log.

## Verification

Run the focused documentation regression:

```sh
node --test test/tools/apps/publish-requests-inbox-v2/docs.test.js
```

Run `npm test` and `npm run lint` for repository validation. These documentation
checks do not prove deployment compatibility or resolve the unpinned preview gap.
