# AEM Apps
A collection of Adobe owned apps & plugins for Experience Workspace & Document Authoring.

## Apps & Plugins

| App | Path | Entry point | Description | Type |
|-----------|------|-------------|-------------|-------------|
| **MSM** |https://da.live/app/adobe-rnd/aem-apps/tools/apps/msm/msm | `tools/apps/msm` `tools/plugins/msm` | Manage multi-site manager for your org/site  | App & Plugin |
| **Request Publish (v1)** |https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-inbox/publish-requests-inbox | [Inbox](tools/apps/publish-requests-inbox/README.md), [Plugin](tools/plugins/request-for-publish/README.md) | Existing v1 publish approvals | App & Plugin |
| **Request Publish (v2, opt-in)** |https://da.live/app/adobe-rnd/aem-apps/tools/apps/publish-requests-inbox-v2/publish-requests-inbox-v2 | [Inbox](tools/apps/publish-requests-inbox-v2/README.md), [Plugin and opt-in setup](tools/plugins/request-for-publish-v2/README.md#opting-in) | Multi-step approvals; requires the v2 plugin, worker API and inbox | App & Plugin |
| **Anchor Links** |https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/anchor-links/anchor-links.html | `tools/plugins/anchor-links` | Lightweight plugin to create anchor links  | Plugin |
| **Fragment Picker** |https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/fragments/fragments.html | `tools/plugins/fragments` | Browse and insert fragments with live preview  | Plugin |
| **Tags** |https://da.live/app/adobe-rnd/aem-apps/tools/apps/tags/tags | `tools/apps/tags` `tools/plugins/tags` | Manage tag taxonomy, publish it, and bulk-search pages by tag; pick tags while authoring  | App & Plugin |
| **Developer** |https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/developer/developer.html | `tools/plugins/developer` | Switch the preview branch (`?ref=`) for the current page  | Plugin |
| **Snapshots** |https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/snapshots/snapshots.html | [`tools/plugins/snapshots`](tools/plugins/snapshots/README.md) | Manage the current page's snapshots: sync, promote, review and add to a snapshot  | Plugin |
| **CUG** |https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/cug/cug.html | `tools/plugins/cug` | Apply or remove closed user group (page access) restrictions  | Plugin |
| **FindReplace Pro** |https://da.live/app/adobe-rnd/aem-apps/tools/apps/findreplace-pro/findreplace-pro | [FindReplace Pro](tools/apps/findreplace-pro/README.md) | Search site content, bulk-replace matches with version backups, and preview, publish, or unpublish selected files | App |
| **Workfront (PoC)** |https://main--aem-apps--adobe-rnd.aem.page/tools/apps/workfront/workfront.html | [Workfront](tools/apps/workfront/README.md) | Link pages to Workfront tasks and prepare task briefs for chat; tenant configuration required | Plugin |
| **Schema Editor** |https://da.live/app/adobe-rnd/aem-apps/tools/apps/schema-editor/schema-editor | [Schema Editor](tools/apps/schema-editor/README.md) | Build Structured Content schemas visually, with preview and the DA chat assistant | App |

## Developing

- All apps and plugins must work with EW and [nx2](https://github.com/adobe/da-nx/tree/main/nx2).
- When adding a new app or plugin, add it to the table above.
- When adding an app, add it to https://da.live/apps#/adobe-rnd/aem-apps

## Installation

```sh
npm i
```

## Linting

```sh
npm run lint
```

## License Headers

All source files must include Apache License 2.0 headers. This is enforced automatically via pre-commit hooks.

**Check license headers:**
```sh
npm run license:check
```

**Add license headers to new files:**
```sh
npm run license:add
```

**Remove license headers:**
```sh
npm run license:remove
```

## Releases

There are 14 independently versioned GitHub release targets. MSM, Tags, Request Publish v1, and Request Publish v2 each group their app and plugin into one target; changes to either side release the group together. The Request Publish setup app and the remaining standalone apps and plugins have separate targets. The Workfront Cloudflare and Adobe I/O proxies are examples, not release targets; changes only to these examples do not release the Workfront plugin.

Tags use the format `release/<target>/v<version>`, such as `release/group-msm/v1.0.0`, `release/group-tags/v1.0.0`, `release/group-request-publish/v1.0.0`, and `release/group-request-publish-v2/v1.0.0`. Releases record source snapshots; existing app URLs still serve main-branch code and are not version-pinned.

After checks pass on `main`, the release job creates missing 1.0.0 baselines. Later releases use conventional commit types: `fix` produces a patch, `feat` a minor version, and breaking changes a major version. Changes to shared runtime dependencies release each mapped consumer, with at least a patch bump, even when the commit has a `[skip release]` or `[release skip]` marker. Those markers still suppress non-shared changes. The dependency map and target IDs live in [`.github/scripts/releases/targets.mjs`](.github/scripts/releases/targets.mjs). Update the target paths, exclusions, dependency map, and tests when adding a target or changing shared imports.

If a run fails after creating a tag but before publishing its GitHub release, recreate the release for the existing tag with accurate notes, then retry the workflow. Do not move or delete the tag. A partially completed baseline run can result in different baseline snapshots if `main` advances before retry; each baseline describes the snapshot at its own tag. The release job also fails if `main` advances during a run; retry from a fresh checkout.

## Local development

1. Create a new repository based on the `aem-boilerplate` template
1. Add the [AEM Code Sync GitHub App](https://github.com/apps/aem-code-sync) to the repository
1. Install the [AEM CLI](https://github.com/adobe/helix-cli): `npm install -g @adobe/aem-cli`
1. Start AEM Proxy: `aem up` (opens your browser at `http://localhost:3000`)
1. Open the `{repo}` directory in your favorite IDE and start coding :)
