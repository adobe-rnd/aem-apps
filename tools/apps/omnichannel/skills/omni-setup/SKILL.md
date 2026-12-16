---
name: omni-setup
description: "Set up the Omnichannel app on an EW site with almost no input. On a site with channel skills it finds them and writes the channel settings. On a new site (or for 'add an sms channel') it asks for channels, an example page and which parts of it to use, then creates the channel schema, writes the push-to-<channel> skill and offers it as a download, configures the channel and builds the first channel document. Use for 'set up omnichannel', 'quick setup', 'add a <name> channel', 'is omnichannel ready here'."
status: approved
license: Apache-2.0
---

# Omnichannel quick setup

Sets up the [Omnichannel app](https://github.com/adobe-rnd/aem-apps/tree/main/tools/apps/omnichannel) on one Experience Workspace (EW, formerly DA) site. Safe to run again: it only adds what is missing and never removes or changes existing channels, schemas, skills or documents.

- Save without asking. Ask only the questions in step 4, and only what the request does not already say.
- You may write: `/.da/omni/channels.json`, `/.da/omni/links.json` (only when missing), new schemas `/.da/forms/schemas/channel-<name>.html`, and the first channel document. Do not save skills on the site; hand them over as downloads. Never edit pages or anything that already exists (except adding rows to `channels.json`).
- Never invent content. Schemas and skills are built from what is on the example page.

## 1. Site

Use the site you are working on (`<org>/<site>`, from the open page or the session). Ask only if you cannot tell. The site origin is `https://main--<site>--<org>.aem.page`.

## 2. Read what is there

| Read | How | Missing means |
| --- | --- | --- |
| Channel settings | `content_read` `/.da/omni/channels.json` | First setup |
| Link sheet | `content_read` `/.da/omni/links.json` | No links yet |
| Schemas | List `/.da/forms/schemas/` and keep `channel-<name>.html` | No channel schemas yet |
| Skills | Your installed skills: keep `push-to-<name>` (not `push-to-channel`, the template); note whether `omni-link` is installed | |

`channels.json` is an EW sheet: `{"total": n, "limit": n, "offset": 0, "data": [ {"name", "skill", "path", "prompt"} ], ":type": "sheet"}`. Every value is a string. Drop rows with an empty `name`. If you cannot list a folder, check `channel-<name>` for each `push-to-<name>` skill instead.

## 3. Sort the channels

Collect every `<name>` from the `push-to-<name>` skills, the `channel-<name>` schemas, and channels the user names in the request.

| Skill | Schema | Status | Next |
| --- | --- | --- | --- |
| yes | yes | **Ready** | Step 5 |
| yes | no | **Needs a schema** | Step 5; report the missing schema |
| no | yes | **New skill** | Step 4: draft the skill for the existing schema |
| no | no, but the user named it | **New channel** | Step 4: schema and skill |

`<name>`: lowercase letters, digits and dashes, starting with a letter or digit. Skip and report any other.

If there are no channels at all (new site), every channel the user wants is a **New channel**: go to step 4.

## 4. New channels

Skip this step when there is no **New skill** or **New channel**.

**Question 1** (only what the request does not say), e.g.:

> Which channels do you want (e.g. *email*, *app*), and which page should I start from? Default: `<current page>`.

Then `content_read` the page and list its blocks: each `div` with a class directly inside a section. The first class is the block name, the others are variants (write them with a dot: `hp-cta.banner`). Number them in page order with a short preview:

```
1. hp-hero — "The all-in-one platform" (heading, 2 paragraphs, 1 link, 1 image)
2. hp-stats — 4 items ("98% satisfaction", …)
3. hp-cta.banner — "Start your free trial" (heading, 1 link)
```

**Question 2**:

> Which parts go into each channel? E.g. `email: 1, 2, 3 · app: 1`

Then, for each channel, using only the picked blocks:

### 4a. Schema (New channel only)

Build a JSON Schema from what the picked blocks contain. Name fields by what they are, not where they sit.

| Content | Field |
| --- | --- |
| First heading | `title` (string), always `required` |
| Next heading | `subtitle` (string) |
| Paragraph text | `description` (string, `"x-semantic-type": "long-text"`) |
| Image | `image` (string) |
| Link or button | `cta` (object with `label` and `url`, both strings) |
| Repeated items (rows or cards of the same shape) | `items` (array of objects; the fields of one item) |

- With several blocks, prefix each block's fields with the block name (`hp-hero-title`, `hp-stats-items`) and add `title` for the document (the first heading).
- Give every property a readable `title` (`"Hero Title"`). Set `"title"` of the schema to `<Name> channel`.

Save it with `content_create` at `/.da/forms/schemas/channel-<name>.html`:

```html
<body><header></header><main><div><pre><code>{ …the JSON Schema, pretty-printed, & < > escaped… }</code></pre></div></main><footer></footer></body>
```

For **New skill**, `content_read` the existing schema instead and map to its fields.

### 4b. Skill draft

Write `push-to-<name>` from the *Channel skill template* below:

- Replace `{channel}` with `<name>`, `{org}` and `{repo}` with the site, `{which blocks}` with the picked block names.
- Fill the mapping table in step 2 with one row per schema field: the block and how to find the value by what it is (e.g. "the first `h1`/`h2`", "the link whose text is a call to action", "the `img` `src`").
- One picked block: the document uses `sourceBlock`. Several: `order`. Delete the other option from step 4 of the draft.
- Add a check for each `required` field and each URL field.

Do not save it on the site. Keep it for step 7 and hand it over in *Download*.

### 4c. Folder

New channels use `/omnichannel/<name>` unless the user named another folder.

## 5. Channel settings

Keep the existing rows exactly as they are. Add a row for each channel that is not there yet (all statuses except skipped names):

| Column | Value |
| --- | --- |
| `name` | `<name>` |
| `skill` | `push-to-<name>` |
| `path` | `/omnichannel/<name>` (or the folder from 4c) |
| `prompt` | `""` |

If rows were added: set `total` and `limit` to the row count and `offset` to `0`, keep other `:` keys, `content_update` the file (`content_create` if missing), then `content_read` it and check the rows.

## 6. Link sheet

If `/.da/omni/links.json` does not exist, `content_create` it with `{"total": 0, "limit": 0, "offset": 0, "data": [], ":type": "sheet"}`. Never change an existing one.

## 7. First document (new channels only)

For each channel drafted in step 4, follow the draft's own steps once for the example page: apply governance (its step 3; never skip it, even when no `<name>-output` rule exists, because Global rules still apply), build the document, save it in the channel folder, and register the link with **omni-link** (if omni-link is not available, skip the link and say the user should press **Link** in the app). This proves the skill works and gives the Omnichannel app something to show.

If a check in the draft fails (e.g. a required field is empty), fix the draft's mapping once and retry; if it still fails, report it and continue.

## 7b. Apps card, editor panel and form editor

These rows in the site config (`https://da.live/config#/<org>/<site>/`) make the app easy to find and open channel docs in the form editor:

| Sheet | Row | Shows |
| --- | --- | --- |
| `apps` | `title: Omnichannel`, `description: See which channel content (email, app, …) was generated from which page, and what is out of date.`, `image: https://main--aem-apps--adobe-rnd.aem.live/tools/apps/omnichannel/omnichannel-card.svg`, `path: https://da.live/app/adobe-rnd/aem-apps/tools/apps/omnichannel/omnichannel#/<org>/<site>` | A card on `https://da.live/apps#/<org>/<site>` (Your Apps) |
| `library` | `title: Omnichannel`, `path: https://main--aem-apps--adobe-rnd.aem.live/tools/apps/omnichannel/omnichannel.html`, `experience: inline` | The editor panel (Library → Omnichannel) |
| the **first** sheet in `:names` (usually `data` or `flags`) | `key: editor.path`, `value: /<org>/<site>/omnichannel=https://da.live/form#`; one row per channel folder (e.g. `/<org>/<site>/channels/sms=…` for a custom folder) | Channel docs open in the form editor from the file list. EW only reads `editor.path` from the first sheet; the longest matching prefix wins |

The site config is not a content file, so `content_*` tools cannot change it. Only if you have a config tool (e.g. `da_get_config` / `da_update_config`):

1. Read the config. It is a multi-sheet JSON: `:names` lists the sheets, each sheet is `{total, limit, offset, data: [rows]}`.
2. For `apps` and `library`, add the row only if no row has `title` `Omnichannel` or a `path` containing `/omnichannel/omnichannel`. For `editor.path`, add a row only for a folder no existing `editor.path` prefix already sends to `/form#`. Create a missing sheet and add its name to `:names` (with no sheets at all, create `data` first so it is the first sheet). Set `total` and `limit` to the row count.
3. Keep every other sheet, row and key exactly as it is, then save and read back.

Otherwise do not try. The Omnichannel app adds them for the user: opening `https://da.live/app/adobe-rnd/aem-apps/tools/apps/omnichannel/omnichannel#/<org>/<site>/setup` adds every missing row right away (with the user's own login; needs config rights on the site). Give that link as **Finish setup** in step 9.

## 8. What you cannot set

Report these with the exact fix; do not try to change them.

- **Install the drafted skills** in the user's agent, so the app's **+ Create linked content** can run them. Hand each one over as a download (see *Download* below).
- **omni-link** not installed: give the download link [`omni-link/SKILL.md`](https://raw.githubusercontent.com/adobe-rnd/aem-apps/main/tools/apps/omnichannel/skills/omni-link/SKILL.md) (source: [GitHub](https://github.com/adobe-rnd/aem-apps/tree/main/tools/apps/omnichannel/blob/main/skills/omni-link/SKILL.md)).
- **Apps card, editor panel and form editor**, only if step 7b could not add them: the **Finish setup** link `https://da.live/app/adobe-rnd/aem-apps/tools/apps/omnichannel/omnichannel#/<org>/<site>/setup` adds them when opened (needs config rights; the app then confirms *Added the Apps card, editor panel …*). Without config rights, a site admin can do it, or add the rows from step 7b by hand in `https://da.live/config#/<org>/<site>/`.
- **Permissions**: if a write failed, the user needs write access there (authors: `/.da/omni/links.json` and the channel folders; admins: `/.da/omni/channels.json`).

## 9. Report

```
Omnichannel is set up on <org>/<site>.
Channels: email (push-to-email → /omnichannel/email), app (push-to-app → /omnichannel/app)
Created: schema channel-app, skill push-to-app (download below), first doc /omnichannel/app/index.html (linked to /index.html)
Governance on the first doc: brand_voice.writing-style.app-output, <global rule IDs> (or: none matched; Active rules seen: …)

To do:
- Install the skill push-to-app (download below) and review its field mapping
- Finish setup (adds the Apps card and editor panel): https://da.live/app/adobe-rnd/aem-apps/tools/apps/omnichannel/omnichannel#/<org>/<site>/setup  (only if step 7b could not)

Open the app: https://da.live/app/adobe-rnd/aem-apps/tools/apps/omnichannel/omnichannel#/<org>/<site>
```

Leave out lines that do not apply.

### Download

After the report, hand over every skill drafted in this run as a file the user can add to their agent:

- If you can attach or write files, attach it as `push-to-<name>/SKILL.md` (a folder with one `SKILL.md`, the usual skill layout).
- Otherwise print the whole file in one fenced `markdown` block headed `push-to-<name>/SKILL.md`, so it can be copied as is.

This is the only copy, so always hand it over. When no channel was created, end with a *Try it* prompt for the first ready channel: `Use the push-to-<name> skill to create the <name> channel from page /index.html. Save it in the folder /omnichannel/<name>. Save without asking.`

---

## Channel skill template

Copy everything between the lines, replacing the `{placeholders}`.

````markdown
---
name: push-to-{channel}
description: "Push {which blocks} of a page to the {channel} channel. Builds one structured-content document that follows the `channel-{channel}` schema, applies the brand's {channel}-channel governance rules when available, saves it in the channel folder (default /omnichannel/{channel}), then registers the page → document link via the omni-link skill. Use for 'push this page to {channel}', 'create / update / re-sync the {channel} content from a page'."
status: approved
license: Apache-2.0
---

# Push to {channel}

Build one structured-content {channel} document from a page. Drafted by omni-setup; review the mapping in step 2.

- Never edit the source page or the schema. The only file you write is the output document; the link is registered by the omni-link skill.
- Never invent content. Leave out a field the page does not support.
- Save without asking. Do not preview or publish the output.

| What | Where |
| --- | --- |
| Schema | `/.da/forms/schemas/channel-{channel}.html` |
| Output | `<folder>/<page-slug>.html`. `<folder>` is the folder named in the request ("Save it in the folder …"); when updating, overwrite the exact path the request names ("It overwrites …"); otherwise `/omnichannel/{channel}`. `/` → `<folder>/index.html`, `/sell` → `<folder>/sell.html` |
| Site origin | `https://main--{repo}--{org}.aem.page` |

## 1. Read

1. `content_read` the schema (the JSON Schema is inside `<code>`). Note the properties and which are `required`.
2. `content_read` the source page (default: the current page; `/` is `/index`).
3. List the blocks: each `div` with a class directly inside a section. The first class is the block name, the others are variants.

## 2. Pick and map

Blocks: {block names, in page order}. Use the first block with that name (and variant) on the page.

| Field | Block | How to find it |
| --- | --- | --- |
| `{field}` | `{block}` | {by what the content is} |

- Copy text as written; do not rewrite, shorten or translate here (governance in step 3 changes text where a rule requires it). Images: the `img` `src` as it appears. Links: make root-relative `href`s absolute with the site origin.

**Checks.** If one fails, stop, show it and ask the user.

- {one line per required field and URL field}

## 3. Governance

Always run this step; a document without it is not done.

1. Use the **brand governance** skill to get the brand's **governance rules** (brand voice / writing-style guidelines), including **Global** and **Manual** rules. The list of automated brand *checks* is not enough: channel rules are usually Manual rules and are not in it.
2. Keep the Active rules for the {channel} channel (ID ends in `{channel}-output`, or the name or text mentions the channel) **plus every Global rule**. A missing `{channel}-output` rule does not mean "no rules": Global rules still apply.
3. Apply them to plain text values only. Never change URLs, images, the number or order of items, and never add or remove fields.
4. Keep the list of applied rule IDs for the document and the summary. Use `none` only when no rule matches, and then list every Active rule ID you received in the summary, so the user can see why nothing applied.

If the brand governance skill is not available, stop and ask the user to connect it. Do not guess rules and do not skip this step.

## 4. Build the document

```html
<body><header></header><main><div>
<div class="da-form">
  <div><div><h3>title</h3></div><div><p>{title}</p></div></div>
  <div><div><h3>x-schema-name</h3></div><div><p>channel-{channel}</p></div></div>
  <div><div><h3>sourcePage</h3></div><div><p>{source page path, e.g. /}</p></div></div>
  <div><div><h3>sourceBlock</h3></div><div><p>{block; one-block channels only}</p></div></div>
  <div><div><h3>channel</h3></div><div><p>{channel}</p></div></div>
  <div><div><h3>governanceRules</h3></div><div><p>{rule IDs or none}</p></div></div>
</div>
<div class="channel-{channel}">
  <div><div><h3>title</h3></div><div><p>{title}</p></div></div>   ← same value as in da-form; the form editor shows this one
  <div><div><h3>order</h3></div><div><ul><li>{block}</li>…</ul></div></div>   ← several-block channels only
  … one row per filled field, in schema order …
</div>
</div></main><footer></footer></body>
```

- `title` goes in **both** blocks with the same value: `da-form` (document metadata) and the root block (the form editor only shows the root block, so without it the Title field is empty).
- A text value is `<p>…</p>`; escape `&`, `<`, `>`.
- An object is `<p>self://#{key}-{n}</p>`; an array of objects is `<ul><li>self://#{key}-{n}</li>…</ul>`. Each object's fields go in a block `<div class="{key} {key}-{n}">` after the root block, one row per field. Each `n` is used once per document.
- Leave out empty fields.

## 5. Save

`content_create` the output path (`content_update` if it exists), then `content_read` it and check every value is there, including `title` in the root block.

## 6. Link

Use **omni-link** `link` with `target` (the saved path with `.html`), `channel` `{channel}`, `schema` `channel-{channel}`, `source` (the page path with `.html`, `/` → `/index.html`) and `sourceBlocks` (the block names, comma-separated, page order). Do not write `/.da/omni/links.json` yourself. If omni-link is not available, say the user should press **Link** in the Omnichannel app.

## 7. Summary

Saved URL (`https://da.live/form#/{org}/{repo}<folder>/<page-slug>`), blocks used, rules applied, link registered or not.
````
