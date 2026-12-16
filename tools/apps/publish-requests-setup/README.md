# Publish Requests Setup

Self-serve onboarding for Request Publish - Single Step (v1) and Request Publish - Multi Step (v2). A
site's config admin registers the site with the
[publish-requests-worker](https://github.com/cloudadoption/publish-requests-worker), chooses a version,
and edits the workflow config without opening the config sheets.

```text
https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-setup/publish-requests-setup?org=my-org&site=my-site
```

`?env=ci` targets the CI worker, also from local code (`?ref=local&env=ci`); otherwise localhost uses
the local worker on port 8787. The worker's setup routes refuse uppercase org and site names (`400`),
so the app lowercases what you type and the `?org=&site=` values before calling it. Both inboxes and both plugins link here when a site isn't registered or
has no approval rules.

| Version | Internal value | Worker routes |
|---|---|---|
| Request Publish - Single Step | `v1` | `/api/setup`, `/api/workflow-config` |
| Request Publish - Multi Step | `v2` | `/api/v2/setup`, `/api/v2/workflow-config` |

## Sections

| Section | Writes |
|---|---|
| Registration | Worker `POST /api/site-config`: email provider, custom API settings, allowed email domains. The custom API settings include the API key header (`x-auth-api-key` or `Authorization: Bearer`), sent only when it changes. Providers come from the worker; Adobe's default provider shows its non-production warning and needs an acknowledgement. Errors for one field are shown on that field. A caller without DA config write gets only the API URL's origin (`apiUrlRedacted: true`): the field shows it as set, isn't prefilled, and the redacted value is never sent back. |
| App Version | Worker `POST /api[/v2]/workflow-config` with `install: true`, on the route of the version being installed: the `library` (Experience Workspace extension) and `apps` (app) rows for that version. Switching version replaces the other version's rows, which are listed first. Existing rows for the chosen version (pinned refs, vendored copies) are kept. When nothing is installed, Single Step is preselected unless the rules use Multi Step workflows. |
| Approval rules | Rules (`publish-workflow-config`), Multi Step workflows (`publish-workflow-steps`) and distribution lists (`publish-workflow-groups-to-email`), saved together, each in its own panel. Lists used in rules but not defined are added for you to fill in. Before saving, approver, CC and list entries are checked inline as the worker checks them: an email address or a defined list name (list names may contain `@`). A Multi Step rule without a workflow (**None (single step)**) has one approval step; when no workflow exists yet, the picker offers **Add a workflow**. A workflow that rules use, even only in the unsaved draft, can't be removed, nor can its last step: the app names those rules instead (names match in any case, as in the worker). Renaming a workflow moves its rules along, unless another workflow has the same name; such a duplicate can be removed. Before saving, everything the worker would refuse for the version is flagged on its field, with focus on the first problem and nothing sent: patterns (`/*`, `*`, `/path`, `/path/*`, unique), a rule without a workflow needs approvers, at most 100 recipients and 4000 characters per cell, 20 columns per row and 500 rows per tab, a rule whose workflow doesn't exist, a used workflow none of whose steps can approve, list names (no comma, unique) and their addresses, and in Single Step any workflow rule or workflow (`requires-v2`). The app also refuses two workflow names that differ only in case (the worker would merge them) and rules, steps, workflows and lists that were added but left empty (the worker would drop them). The Single Step editor shows a Multi Step rule as an error, with a way to convert it. |
| Settings | The `publish-workflow-settings` keys the version reads, linked to its docs. Both versions read `notifications.disabled` ("Turn off email notifications": nobody is emailed, for sites without their own email provider yet), `request.comments.required`, `request.comments.length`, `request.support.contact` and `theme.accent-color[-hover]`; Multi Step adds `request.guidance.*`. `approvals.cc.can-approve` shows for Single Step, and for Multi Step only when a rule has no workflow (or it is set). Unknown and hidden keys are kept; guidance item keys such as `request.guidance.item.N.marker` move with their item. Before saving, values are checked as the worker checks them: `true`/`false`, a minimum comment length from 1 to 10000, CSS colors, and the text lengths (support contact 254, guidance title 200, text 2000, each item 500). A refused value the version doesn't show is named in the message. |

## How loading and saving work

Loading reads the site and org DA config in parallel (`admin.da.live/config/{org}/{site}/`, read only;
a [Helix 6](#helix-6) site's config comes from api.aem.live)
to detect the installed version, then makes one worker call: `GET /api/setup` (Single Step) or
`/api/v2/setup` (Multi Step). It returns the registration, the provider options, `canEdit`, `installed`
and the workflow config view. The worker's `installed` wins over the app's own detection, since a DA
read can be up to a minute old. A `site-not-found` answer means the Edge Delivery Services site
doesn't exist yet, and nothing is offered; `preview-write-required` means the user needs at least the
`basic_author` role (`author` on Helix 6). A `503` (including a registration the worker can't read,
`registration-unavailable`) or a network failure is shown as the service not answering, never as
an unregistered site.

Every config write goes through the worker. DA config is eventually consistent and has no conditional
write, so a second writer could undo a recent save. Approval rules, settings and the App Version
install all use `POST /api[/v2]/workflow-config`. The worker validates them, keeps every other tab, and
refuses a save when the tabs changed since they were loaded (`409`). The app then reloads, rebuilds the
editor from the new tabs and re-applies only your changes (by rule pattern, list name, workflow name
and setting key). Where you both changed the same thing, or the changes can't be matched, it shows
theirs and asks before replacing them. Validation errors and warnings from the worker show under the
section, and the save result shows next to the Save button. If the site follows the org's rules, the
app shows that and offers **Use site-specific rules** (`copyFromOrg`).

Every save sends the `version` of the most recent worker response, which changes with each save,
the App Version install included. A workflow read that was started before a save never
replaces the save's view.

Refused saves are shown in plain words: a change too large to send (`413 payload-too-large`), a
site config that would grow over 2 MiB (`413 config-too-large`), a workflow none of whose steps
can be approved (`unstaffed-workflow`), a `library` or `apps` sheet with the same column twice
(`install-sheet-incompatible`), and org rules that can't be read when the site uses or would use
them (`org-config-unreadable`: on an install of either version, a copy or when removing the site's
rules). Errors
in the org rules a site would inherit (`field` starting `orgTabs.`) are labelled as the org's
rules. The `single-sheet-inactive` and `org-config-unreadable` warnings show under the rules.

The worker's `canEdit` (config write on the site) decides whether the page is editable. Without it,
the page is read-only with a note to ask a config admin. When the worker reports
`permissionsMode: "open"` (the DA org has no permissions sheet, so anyone can change the site's
config), the app shows a short warning linking to
[DA permissions](https://www.aem.live/docs/ew/administering/permissions); nothing is shown for
`restricted` or `unknown`.

Authors and approvers also need write access to `/.da/publish-workflow-requests.json`. That's set in
the org's Experience Workspace permissions (`https://da.live/config/permissions#/{org}/{site}`, linked
from App Version), which this app doesn't edit. Helix 6 sites have site roles instead: see
[Helix 6](#helix-6).

The app follows the color scheme stored for its own origin, else the OS setting: the da.live shell
doesn't pass its theme to apps.

## Helix 6

Whether a site runs on Helix 6 comes from the worker first: `/api/v2/setup` and its denials name
the `backend` the worker used (`hlx6` or `legacy`; publish-requests-worker#42), which honours the
site's Helix 6 pin and an operator's `da` override. Without that answer (`unknown`, the v1 route,
an older worker, an outage), an explicit answer of the other route's read still holds, and
otherwise the site is Helix 6 when the anonymous admin ping (`admin.hlx.page/ping/{org}/{site}`)
sends `x-api-upgrade-available` (`isHlx6` in `tools/shared/hlx6.js`) or the worker answers
`hlx6: true` (with `permissionsMode: "site-roles"`), as it does on every Helix 6 setup answer and
denial. The ping also decides where the app reads the site config before the worker answers;
when the worker then names the other backend, the app reads the site config again from there.
The Single Step route (`/api/setup`) names no backend, so the app asks the worker's
`GET /api/v2/backend` while it reads the config, and follows that answer the same way: under an
operator's `da` pin, the site config is read from DA and its role check follows DA. The
worker's answer comes first because the ping's `x-api-upgrade-available` says a site can use the new
API, not where its DA documents are: an overlay site gets it too, and no platform signal tells the
cases apart. The worker pins such a site to Helix 6 like any other; an operator's `da` pin is the
escape hatch (see the worker README, *Helix 6 sites*). For such a site:

- **Config:** the site config is the site's `editor.da` config, read with the user's token from
  `api.aem.live/{org}/sites/{site}/config/editor/da.json` (`{ tab: rows[] }`, read in DA's sheet
  shape, whatever its `:type`: only a fragment whose whole structure is one of DA's sheet forms
  is taken as sheets, as the worker reads it). The org fallback stays on DA (`admin.da.live/config/{org}/`). The site is never read
  from `admin.da.live`: it answers for Helix 6 sites only after DA's own config permission check,
  which says nothing about the site's roles.
- **Busy site:** the app reads `config/editor/da.json` at the site's pace in the default cache mode
  (`no-store` would send a new preflight each time). While the site is rate-limited the loading text
  says it waits; after about a minute it tries once more, then says "The site is busy right now. Try
  again in about a minute." The worker's `503` `rate-limited` answer shows as it is, once.
- **Read-only:** the page is read-only when the worker's `canEdit` (config write on api.aem.live)
  is `false` or api.aem.live refuses the read (`401`/`403`), never because of a DA answer.
- **Installation:** only the site's own `library` and `apps` rows (in `config/editor/da.json`)
  count: Experience Workspace skips the DA org config on a Helix 6 site, and the DA Apps page reads
  the site's `apps` tab, so org rows install nothing there. App Version reports "Not installed"
  until the site has its rows, even if the org has them or an older worker counts them. The
  workflow still falls back to the org's **rules**, which the worker reads from the DA org config
  with each requester's and approver's token: they need DA read access to it too, which the site's
  roles don't give. As on every site, installing either version on a site without its own rules is
  refused when the installer can't read those org rules (`org-config-unreadable`: `403` when DA
  denies the read, `503` when it can't answer); the app says so under the install and nothing is
  saved. **Use site-specific rules** removes the dependency.
- **Roles:** there's no DA permissions sheet and there are no `basic_*` roles. Changing the setup
  needs the site's `admin` or `config_admin` role. Requesters and approvers of earlier steps need
  `author`, the smallest role that can write `/.da/publish-workflow-requests.json`; final
  approvers need `publish`.
  `view` isn't enough, as the worker needs preview write at the site root. Roles apply to the
  whole site until path permissions are available; they are assigned in
  [User Admin](https://tools.aem.live/tools/user-admin/index.html) and listed in
  [Roles and permissions](https://www.aem.live/docs/roles-permissions). The app names these roles
  instead of showing the DA permissions warning, asking for `basic_author` or DA config write, or
  naming DA's 2 MiB config limit. It shows the worker's own text for those refusals only when that
  answer says `hlx6: true`.
- **No role mapping:** a site config without a role mapping (`access.admin.role`) gives da.live
  users no role at all, unless `access.admin.defaultRole` is set.
- **Never preview `/.da/`:** a previewed `/.da/*.json` is served publicly on `aem.page`, so a
  preview of the requests sheet publishes requester and approver emails and comments.

## Files

| File | Purpose |
|---|---|
| `publish-requests-setup.html` | Entry HTML that loads the DA SDK and the app |
| `publish-requests-setup.js` | Lit component: site picker, sections, editors |
| `publish-requests-setup.css` | S2-token styles |
| `api.js` | Worker setup, registration and workflow-config calls; site and org config reads (DA, or api.aem.live for a Helix 6 site) |
| `model.js` | Pure config logic: version detection, editor drafts and row mapping, the 409 merge, setup response mapping (tests in `test/tools/apps/publish-requests-setup/`) |
