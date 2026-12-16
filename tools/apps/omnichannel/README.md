# Omnichannel

Prototype of an [Experience Workspace](https://da.live) (EW, formerly DA) app that manages the relationship between a **web page** and the **channel content generated from it** (email, mobile app, …), and tells authors when that content is out of date.

Channel content is created by agent skills, e.g. in Coworker (`push-to-email`, `push-to-app`), which register their links through the `omni-link` skill. The app **starts** the skills (Create linked content), **stores the link** between page and channel doc, and **watches** both sides for changes.

```
 page /index.html ──(skill: push-to-email)──▶ /omnichannel/email/index.html
   hp-hero  ◀───────────── link (hash per block) ──────────────┘
   hp-stats
   hp-cta.banner
```

## Where to open it

| | URL | Shows |
|---|---|---|
| Full app | `https://da.live/app/adobe-rnd/aem-apps/tools/apps/omnichannel/omnichannel#/<org>/<site>` | All source pages and their channel docs |
| Editor panel | Library → **Omnichannel** while editing a page | The linked channel content of the open page; on a channel doc, its source and status |
| Demo (no site needed) | [full app](https://main--aem-apps--adobe-rnd.aem.live/tools/apps/omnichannel/omnichannel.html?mock=1) · [panel view](https://main--aem-apps--adobe-rnd.aem.live/tools/apps/omnichannel/omnichannel.html?mock=1&page=/) | Demo data in your browser; **Demo: simulate changes** shows every status |

Replace `<org>/<site>` with your EW site, e.g. `#/acme/website`. The hash selects the site. Without it, the app assumes it runs as the editor panel and uses the page open in the editor.

## Set up a site

What a site admin does once to use Omnichannel on an EW site (`<org>/<site>`). The app itself is already hosted; see *Hosting the app* only if you run your own copy.

**Quick setup** (it also adds the Apps card, editor panel and form editor rule when the agent can write the site config; otherwise it points you to **Settings → Add to Apps and editor** in the app): install [`omni-setup`](skills/omni-setup/SKILL.md) and [`omni-link`](skills/omni-link/SKILL.md) in your agent, connect the brand governance skill (see *Brand governance (Experience Context)*), and ask it to *"set up omnichannel"*.

You need an agent that can read and write EW content (e.g. Coworker in EW, or an external agent with the EW tools) and has the brand governance skill connected.

- **Site with channel skills**: it finds the channels from the installed `push-to-<channel>` skills and `channel-<name>` schemas, writes the channel settings (step 5) and creates the link sheet. No questions.
- **New site** (or *"add an sms channel"*): it asks two questions: which channels and which example page, then which blocks of that page go into each channel (e.g. `email: 1, 2, 3 · app: 1`). It then creates the schema `channel-<name>` from those blocks, writes the skill `push-to-<name>` from the template and offers it as a download (it is not saved on the site), adds the channel to the settings, and builds the first channel doc from the example page (with governance applied) and links it.
- It ends with what is left: install the new skills in the agent (it hands each one over as a `push-to-<name>/SKILL.md` download, or as a copyable block if the agent cannot attach files; review its field mapping), add the Apps card, editor panel and form editor (step 2) if it could not, and any permission problems.

Safe to run again: it only adds what is missing. The manual steps:

1. **Open the full app**: `https://da.live/app/adobe-rnd/aem-apps/tools/apps/omnichannel/omnichannel#/<org>/<site>`. It works right away; with no channel docs yet it shows none.
2. **Add the app to Apps and the editor** (optional, recommended). Easiest: open the full app. If rows are missing it shows **Add to Apps and editor** at the top (also under **Settings**); one click adds them. Opening it with `#/<org>/<site>/setup` (the **Finish setup** link from the quick setup) adds them right away (needs config rights on the site; it only adds what is missing). Or by hand, in the site's EW config (`https://da.live/config#/<org>/<site>/`):
   - **Apps card**: add an `apps` sheet (if there is none) with the columns `title | description | image | path` and this row:
     `title: Omnichannel`, `description: See which channel content (email, app, …) was generated from which page, and what is out of date.`, `image: https://main--aem-apps--adobe-rnd.aem.live/tools/apps/omnichannel/omnichannel-card.svg`, `path: https://da.live/app/adobe-rnd/aem-apps/tools/apps/omnichannel/omnichannel#/<org>/<site>`.
     The app then shows under **Your Apps** on `https://da.live/apps#/<org>/<site>`. Keep the `#/<org>/<site>` in `path`: it tells the app which site to open.
   - **Editor panel**: add a row to the `library` sheet:
   `title: Omnichannel`, `path: https://main--aem-apps--adobe-rnd.aem.live/tools/apps/omnichannel/omnichannel.html`, `experience: inline`.
   Authors then find it under Library → **Omnichannel** while editing a page.
   - **Form editor for channel docs**: in the **first** sheet of the config (usually `data` or `flags`; EW only reads `editor.path` there) add `key: editor.path`, `value: /<org>/<site>/omnichannel=https://da.live/form#`, plus one row per custom channel folder. Channel docs then open in the form editor from the file list.
3. **Add the omni-link skill**: install [`skills/omni-link/SKILL.md`](skills/omni-link/SKILL.md) in your agent (see *Where skills live*). It is the same for every site.
4. **Add a channel skill** per channel, e.g. `push-to-email`, built from the template (see *Getting started: add a channel* and *Building a channel skill*), plus its Structured Content schema `channel-<name>`.
5. **Configure the channels**: in the full app press **Settings**, add one row per channel (name, skill, folder, optional prompt) and **Save**. See *Channel settings*.
6. **Check permissions** (EW access control):

   | Who | Needs write on | For |
   |---|---|---|
   | Admins | `/.da/omni/channels.json` | Settings (the button is hidden otherwise) |
   | Authors | `/.da/omni/links.json` | Link, Keep current version, Unlink, Relink, Remove link, and the skills' link step |
   | Authors (via the agent) | the channel folders, e.g. `/omnichannel/**` | Skills saving channel docs |

7. **Try it**: open a page, Library → **Omnichannel** → **+ Create linked content** → pick a channel, send the prompt in the agent chat, then **Check again** (in the full app). The content shows *Up to date*.

## How it works

1. **Discover**: lists every Structured Content document in the channel folders (each channel's folder from Settings, plus `/omnichannel/**`) that names a `sourcePage` (written by the skills), and the page blocks it was generated from (`order` or `sourceBlock` in the doc).
2. **Link**: stores a snapshot (hash and text) of each of those source blocks and a hash of the channel doc in `/.da/omni/links.json`. The skills write this link (through the `omni-link` skill) when they save; docs found without a link can be linked by hand (**Link** / **Link all**).
3. **Check**: on every load and on **Check again**, compares the snapshot with the current page and doc.

Only the blocks a doc was generated from count: editing another block on the page (e.g. pricing) doesn't make the doc stale. A block counts as changed when its text, image or link targets change.

### Layout

The panel and the app follow the Experience Workspace multi-site (MSM) panel:

- **Editor panel, on a page**: one line with a sync pill (*Up to date* or *N need attention*), the last sync and a **…** menu (View in Omnichannel app, Preview / Publish page + linked content, or linked content only), then one card per channel doc and **+ Create linked content**. No page title or page details: the editor already shows them.
- **Editor panel, on a channel doc** (reverse view): the **source page** title, linking to it, then the status pill, last sync and publish status, and what needs attention. An unlinked doc says *This content doesn't receive updates from its source*; **Relink to source** is in the **…** menu.
- **Card**: channel badge, doc title (opens it in the form editor), a **…** menu, and two status dots: sync (*Up to date*, *Updates available*, …) and publish (*Published*, *Previewed*, *Unpublished*; click to open the live or preview URL).
- **Needs attention**: a box with the actions appears under the card or table row only when something needs a decision. In-sync content has no buttons.
- **Full app**: one table, one line per channel doc, with the columns Source page, Channel, Linked content (title and path), Status, Published, Last synced, Blocks (changed in orange, missing struck through) and one **…** menu per row. The source page is shown once for all the docs built from it, with its publish dot. Each row's menu also holds the page actions: Create linked content from this page, Preview / Publish page + linked content. The needs-attention box and Compare with source open as a row under the doc.
- Unlink, Relink and Replace with source ask for confirmation first. Success messages close on their own.

### Statuses and actions

| Status | Meaning | Actions in the attention box |
|---|---|---|
| Up to date | Nothing changed since the last sync. *Edited* is shown next to it when the doc was edited by hand or kept on purpose; edits don't need a decision until the page changes | — (menu: Update from source / Replace with source) |
| Updates available | A block the doc was built from changed on the page | **Accept updates**, Compare with source, Keep current version |
| Conflicts | The page changed and the doc was edited by hand | **Merge**, Replace with source, Compare with source |
| Linking | A skill just wrote the link; the app takes the snapshot on this check | Check again |
| Source missing | The page, or a block the doc uses, was deleted | Block deleted: **Replace with source** (rebuild from the page as it is now), Compare with source, Unlink. Page deleted: Unlink, Remove link |
| Content missing | The channel doc was deleted | **Create again**, Remove link |
| Independent | Unlinked on purpose; it no longer receives updates | — (menu: Relink to source, Remove link) |
| Not linked | Channel doc found, no link stored | **Link** |
| Sync failed | The check failed | **Try again** |

- **Accept updates** / **Update from source**: sends a prompt for the channel's skill to the EW chat (or copies it to the clipboard when the chat isn't available, e.g. for an external agent), e.g. `Use the push-to-email skill to update the email channel from page /. It overwrites /omnichannel/email/index.html. Save without asking.` Send it, then press **Check again**. The skill re-registers the link, so the content returns to *Up to date*.
- **Merge**: like Accept updates, but asks the skill to update the doc in place and keep the edits made in it where they don't conflict with the page changes.
- **Replace with source**: rebuilds the doc from the page; edits made in the doc are replaced (asks first).
- **Keep current version**: keeps the doc as it is and takes the current page and doc as the new reference. No content changes. It shows *Up to date · Edited* until the skill runs again.
- **Compare with source**: shows a word diff of each changed block (page text at the last sync vs. now) and lists blocks that are gone.
- **Unlink from source** / **Relink to source**: stop / resume updates; the link record is kept. **Remove link**: deletes the link record.

### Toolbar (full app)

- Counters (e.g. `2 up to date`, `1 needs attention`).
- Filter: **All**, **Needs attention** (updates available, conflicts, missing, not linked, linking, sync failed), or one channel.
- **Filter source pages**: shows pages whose path contains the text.
- **Link all** (when docs are not linked), **Check again**, **+ Create linked content**.

## Create linked content

**+ Create linked content** (panel, toolbar, and each source page's **…** menu) opens a dialog: the source page (asked in the toolbar only) and the channels, each marked *Create linked content* or *Update linked content* when the page already has a doc for it. New channels are preselected.

- One channel sends a prompt for that channel's skill: create, or update (overwrite) the existing doc.
- Several channels send one prompt that runs each channel's skill for the page, one after another, with one summary at the end.

The skills save without asking and register the link, so afterwards just press **Check again**.

### Preview and publish

The **…** menus have **Preview** and **Publish**:
- on a page (panel header, or the page section of a row's menu in the app): **page + linked content**, so the page and the content made from it go out together, or **linked content only**;
- on a card or table row: just that channel doc.

It uses the AEM admin API with your login, so you need preview / publish rights on the site. Publish previews first, so the latest version goes live. The publish dot then shows *Previewed* or *Published*; click it to open the preview or live URL (hover for the date).

### Channel settings

Press **Settings** in the full app to set up the channels. The button only shows for users who can write `/.da/omni/channels.json` (EW permission, read from the `x-da-actions` header). Each row is one channel:

| Field | Meaning | Default |
|---|---|---|
| Channel | Name, lowercase letters, digits and dashes (e.g. `sms`) | required |
| Skill | Agent skill that builds the doc (suggestions come from the `skills` sheet of the site config, if any) | `push-to-<channel>` |
| Folder | Where new docs for the channel are saved, any content folder (e.g. `/channels/sms`) | `/omnichannel/<channel>` |
| Prompt | Replaces the default prompt; placeholders `{skill}`, `{channel}`, `{page}`, `{folder}`, `{target}` (existing doc, empty when creating) | built-in |

**Save** writes the EW sheet `/.da/omni/channels.json` (you can also edit it at `https://da.live/sheet#/<org>/<site>/.da/omni/channels`; columns `name | skill | path | prompt`). The create prompt tells the skill the folder, e.g. `Use the push-to-sms skill to create the sms channel from page /. Save it in the folder /channels/sms. Save without asking.` Updates overwrite the existing doc wherever it is. Changing a folder or removing a channel doesn't move or delete existing docs; linked docs stay tracked.

Settings also shows **Find the app**: whether the Apps card, the editor panel and the form editor rule are in the site config. **Add to Apps and editor** adds the missing rows: `apps` and `library`, and an `editor.path` row (in the first sheet) for each channel folder that doesn't open in the form editor yet. Everything else in the config stays as it is. Saving the site config needs config rights; without them the app shows the error and a site admin can do it.

Without the sheet, channels found in existing docs are offered with the skill `push-to-<channel>` and folder `/omnichannel/<channel>`. Accept updates uses the same skill.

## Skills

Four kinds of agent skills work with the app. Templates are in [`skills/`](skills/).

| Skill | Does | Writes |
|---|---|---|
| `push-to-<channel>` (e.g. `push-to-app`, `push-to-email`) | Builds one channel Structured Content doc from a page: picks blocks, maps fields, applies brand governance, saves | `<channel folder>/<page>.html` |
| [`omni-link`](skills/omni-link/SKILL.md) | Owns the link store: `link`, `unlink`, `remove`, `list` | `/.da/omni/links.json` |
| [`omni-setup`](skills/omni-setup/SKILL.md) | Quick setup of a site (see *Set up a site*); on a new site it also creates schemas, channel skills (as downloads) and the first docs | `channels.json`, an empty `links.json`, new `channel-<name>` schemas, first channel docs (skills are offered as downloads, not saved) |
| brand governance (Experience Context) | Provides the brand's writing rules, Global and per channel (see below) | nothing |

A channel skill never writes `links.json` itself. After saving it calls **omni-link** with `link`, passing `target`, `channel`, `schema`, `source` and `sourceBlocks`. omni-link upserts the row (matched by `target`) with empty `snapshot` and `targetHash`, and resets `localEdits`. So the store format lives in one place, and a new channel needs no link logic.

On its next check the app sees the empty snapshot (*Linking*), takes the snapshot from the current page and doc, and saves it, so the link starts as *Up to date*. Caveat: the snapshot is taken when the app next opens, not when the skill ran, so an edit made in between is not detected.

omni-link can also be used directly in your agent, e.g. *"which channel docs are linked to /sell?"* or *"unlink /omnichannel/email/index.html"*.

### Where skills live

The skills are plain `SKILL.md` files. Where you install them depends on the agent harness that runs them (e.g. Coworker, or another agent with EW access); follow its docs. The app only needs the skill names (set in *Channel settings*) and sends its prompts to the agent chat, or copies them to the clipboard.

## Brand governance (Experience Context)

Channel skills don't invent a channel's tone. They read the brand's rules from **Experience Context**, where the brand's governance rules (brand voice, writing style) are kept, through the **brand governance** skill in your agent. One set of rules serves every channel and every agent.

- **Which rules**: every Active **Global** rule, plus the channel's own rules: ID ending in `<channel>-output` (e.g. `brand_voice.writing-style.email-output`) or a name or text that mentions the channel. Channel rules are usually *Manual* rules, so the skill reads the full rule list, not only the automated checks.
- **What they may change**: plain text only. Never URLs, images, the number or order of items, and never fields.
- **Always on**: a skill never skips this step. If the channel has no rule of its own, Global rules still apply; if nothing matches, the summary lists the Active rules it saw. If the brand governance skill isn't connected, the skill stops and asks you to connect it.
- **Recorded**: the applied rule IDs go into the doc's `governanceRules` field and the skill's summary (field: before → after).

Example from a demo site. One hero on `/`, two channel rules:

| | Rule | Title in the doc |
|---|---|---|
| Page | | The all-in-one platform |
| Email doc | `brand_voice.writing-style.email-output`: "The subject should always start with \"Email version: \"" | Email version: The all-in-one platform |
| App doc | `brand_voice.writing-style.app-output`: "The title should always start with \"App version: \"" | App version: The all-in-one platform |

Change a rule in Experience Context and press **Update from source** (card **…** menu) in the app: the skill applies the new rule to the doc. The page itself is never changed.

## Getting started: add a channel

Example: an `sms` channel built from a page's hero.

1. **Schema.** Create the Structured Content schema `channel-sms` in EW (it is stored at `/.da/forms/schemas/channel-sms.html`; copy `channel-app` as a starting point). Its fields are what the channel needs, e.g. `text` (max 160), `url`.
2. **Governance rule (optional).** Add a rule for the channel in Experience Context, e.g. ID `brand_voice.writing-style.sms-output`, "Keep it under 160 characters, no emoji". Without one, the skill still applies the brand's Global rules.
3. **Channel skill.** Copy [`skills/push-to-channel/SKILL.md`](skills/push-to-channel/SKILL.md) to `push-to-sms`, replace the `{placeholders}`, and write step 2 (which blocks, how each field is found). See *Building a channel skill* below.
4. **omni-link.** Already there if the site was set up (*Set up a site*, step 3); otherwise add [`skills/omni-link/SKILL.md`](skills/omni-link/SKILL.md) once.
5. **Install the skill.** Install `push-to-sms` in your agent, see *Where skills live*.
6. **Channel settings.** In the full app press **Settings** → **Add channel**: `sms`, skill `push-to-sms`, folder e.g. `/channels/sms` → **Save**. **+ Create linked content** now offers the channel. Or skip steps 1, 3, 5 and 6: ask the agent to *"add an sms channel"*. omni-setup asks for an example page and its blocks, then creates the schema and the channel settings (folder `/omnichannel/sms`) and offers the skill as a download; you install it and refine its mapping.
7. **Try it.** Open a page, Library → **Omnichannel** → **+ Create linked content** → *sms*. Send the prompt in the agent chat, then press **Check again** (in the full app): the content shows *Up to date*. Edit the hero on the page and check again: it shows *Updates available*.

## Building a channel skill

A channel skill can do whatever the channel needs, as long as it keeps this contract with the app:

| Must | Why |
|---|---|
| Save new docs as `<folder>/<page-slug>.html`, using the folder from the prompt ("Save it in the folder …", default `/omnichannel/<channel>`); on update overwrite the path the prompt names | The app lists docs in the channel folders; re-runs overwrite instead of duplicating |
| Write a `da-form` block with `x-schema-name`, `sourcePage` and `channel` | The app finds channel docs and their source page through it |
| Name the source blocks: `sourceBlock` (one block) or an `order` list in the root block (several); variants as `hp-cta.banner` (or a `variant` field in the block's item, as push-to-email does) | The app tracks exactly those blocks; edits elsewhere on the page are ignored |
| Call **omni-link** `link` after saving, with the same block names (`hp-cta.banner` for variants) | Registers the link so the app shows it right away |
| Save without asking; never edit the source page | The app starts skills with "Save without asking" prompts and expects the doc afterwards |

Recommended, as in the examples:

- Map fields by what the content is (an email address, a `.riv` link), not by position, so reordered pages still map.
- Copy text as written; let governance rules do channel-specific rewriting, and list the applied rule IDs in `governanceRules`.
- Run checks (required fields, lengths, URL formats) and stop with a question only when one fails.
- End with a short summary: saved URL, rules applied and what they changed, link registered or not.

Worked examples from a demo site: [`push-to-app`](examples/push-to-app/SKILL.md) (one block, `sourceBlock`) and [`push-to-email`](examples/push-to-email/SKILL.md) (five blocks, `order`, one quote out of many).

## Link store

`/.da/omni/links.json` in the content repo, as an EW sheet (open it at `https://da.live/sheet#/<org>/<site>/.da/omni/links`). One row per channel doc, all values strings:

| Column | |
|---|---|
| target | Channel doc path, e.g. `/omnichannel/email/index.html` (the key) |
| channel | `email`, `app`, … |
| source | Source page path, e.g. `/index.html` |
| sourceBlocks | Blocks the doc was generated from, e.g. `hp-hero, hp-stats, hp-cta.banner` (for reading) |
| unlinked | `true` when detached |
| localEdits | `true` after Keep current version, until the skill runs again |
| unlinkedAt, syncedAt, linkedAt | ISO timestamps |
| schema | Structured Content schema of the doc, e.g. `channel-email` |
| targetHash | Hash of the channel doc at the last sync |
| snapshot | JSON: `[{ key, name, variant, hash, text }]` per source block at the last sync (change detection and diff) |

An empty or unreadable `snapshot` makes the row *Linking*, and the app takes a fresh snapshot. Saves read the latest file first and change only the affected rows, so two open tabs don't overwrite each other's links. The older `{ version, links: [...] }` JSON format is still read.

**Why hashes and not the modified date?** The modified date only says that *something* in the page changed. The per-block hashes tell whether a block this doc uses changed, and the stored text makes the diff possible.

## Hosting the app

The app is served from this repo (`adobe-rnd/aem-apps`) at
`https://main--aem-apps--adobe-rnd.aem.live/tools/apps/omnichannel/omnichannel.html`, and opened on a site with
`https://da.live/app/adobe-rnd/aem-apps/tools/apps/omnichannel/omnichannel#/<org>/<site>`. Sites only need *Set up a site*.

A copy served from another repo (`main--<repo>--<owner>.aem.live`) points the `apps` and `library` rows it adds to itself
(**Add to Apps and editor** uses the host the app is served from).

## Demo / local development

From the repo root:

```sh
npm install
node --test test/tools/apps/omnichannel/   # model, parser and backend tests (node:test, linkedom)
npx -y @adobe/aem-cli up --no-open           # http://localhost:3000/tools/apps/omnichannel/omnichannel.html?mock=1
```

Outside of EW (or with `?mock=1`) the app runs on demo data kept in localStorage. Add `&page=/` to see the editor panel view. **Demo: simulate changes** edits the hero, edits a block no doc uses, hand-edits the email, re-runs the skills (including the link step) or deletes a block; **Reset demo** starts over. `?nx=<branch>` loads the EW SDK from a da-nx branch.

## Files

In `tools/apps/omnichannel/`:

| File | |
|---|---|
| `omnichannel.html`, `omnichannel.css` | Page shell and styles (a table in the app, cards in a single column in the narrow panel) |
| `omnichannel.js` | UI: loading, checks, actions, channel settings, rendering, EW SDK connection |
| `model.js` | Link store format, hashing, statuses, channel config, prompts, word diff, menu placement (no DOM, no network) |
| `parse.js` | Parses EW pages (blocks) and channel docs (schema, source page, used blocks) |
| `da.js` | EW admin API (admin.da.live) and AEM admin API (preview, publish, status) backend |
| `mock.js` | Demo backend with simulated edits |
| `skills/omni-link/SKILL.md` | The link skill (same for every site) |
| `skills/omni-setup/SKILL.md` | The quick setup skill (same for every site) |
| `skills/push-to-channel/SKILL.md` | Template for a new channel skill |
| `examples/push-to-{app,email}/SKILL.md` | Example channel skills from a demo site; replace `<org>` and `<site>` (also in `recipe.json`) before use |

Tests are in `test/tools/apps/omnichannel/`.

## Limitations / next steps

- Block identity is "first block with that name (+ variant) on the page". Stable block IDs would make this robust.
- A block counts as changed when any of its text, images or links change, even content the skill ignored.
- The snapshot of a skill-registered link is taken when the app next opens (see *Skills*). The skill could write the hashes itself.
- Keep current version is per doc. Per-field policies (`inherit` / `copy` / `channel`) and read-only copies until detached are not built.
- "Also preview/publish linked content?" when publishing the page.
- Approval (proposals) before a re-synced doc replaces the current one.
