---
name: push-to-{channel}
description: "Push {which blocks} of a page to the {channel} channel. Builds one structured-content document that follows the `channel-{channel}` schema, applies the brand's {channel}-channel governance rules, saves it in the channel folder (default /omnichannel/{channel}), then registers the page → document link via the omni-link skill. Use for 'push this page to {channel}', 'create / update / re-sync the {channel} content from a page'."
status: approved
license: Apache-2.0
---

<!--
  Template for a channel skill used with the Omnichannel app.
  Replace every {placeholder}, fill in steps 2 and 4, and delete this comment.
  Worked examples: push-to-app (one block) and push-to-email (several blocks)
  in the examples/ folder.
-->

# Push to {channel}

Build one structured-content {channel} document from a page.

- Never edit the source page or the schema. The only file you write is the output document; the link is registered by the omni-link skill.
- Never invent content. Leave out a field the page does not support.
- Do not preview or publish the output.

| What | Where |
| --- | --- |
| Schema | `/.da/forms/schemas/channel-{channel}.html` |
| Output | `<folder>/<page-slug>.html`. `<folder>` is the folder named in the request ("Save it in the folder …"); when updating, overwrite the exact path the request names ("It overwrites …"); otherwise `/omnichannel/{channel}`. E.g. `/` → `<folder>/index.html`, `/sell` → `<folder>/sell.html` |
| Site origin for absolute links | `https://main--{repo}--{org}.aem.page` |
| Link | via the `omni-link` skill |
| Governance rules | Active rules whose ID ends in `{channel}-output` or that apply to the `{channel}` channel |

## 1. Read

1. `content_read` the schema. The JSON Schema is inside the `<code>` element. Note the properties and which are `required`.
2. `content_read` the source page (default: the current page; `/` is `/index`).
3. List the blocks: each `div` with a class directly inside a section. The first class is the block name, the others are variants.

## 2. Pick and map

<!-- Which blocks go into this channel, and how each schema field is found. -->

| Field | Source block | Rule |
| --- | --- | --- |
| `{field}` | `{block}` | {how to find it: by what the content is, not where it sits} |

- Copy text as written; do not rewrite, shorten or translate (governance does that in step 3).
- Images: use the `img` `src` exactly as it appears.
- Links: make root-relative `href`s absolute with the site origin.
- Remember the picked block names in page order (variants with a dot, e.g. `hp-cta.banner`). The link step needs them.

**Checks.** If one fails, stop, show it and ask the user. Do not fix the value yourself.

- Every `required` schema property is filled.
- {channel-specific limits, e.g. title length, URL format}

## 3. Governance

Always run this step; a document without it is not done.

1. Use the **brand governance** skill to get the brand's **governance rules** (brand voice / writing-style guidelines), including **Global** and **Manual** rules. The list of automated brand *checks* is not enough: channel rules are usually Manual rules and are not in it.
2. Keep the Active rules for the {channel} channel (ID ends in `{channel}-output`, or the name or text mentions the channel) **plus every Global rule**. A missing `{channel}-output` rule does not mean "no rules": Global rules still apply.
3. Apply them to plain text values only. Never change URLs, images, the number or order of items, and never add or remove fields.
4. Keep the list of applied rule IDs for the document and the summary. Use `none` only when no rule matches, and then list every Active rule ID you received in the summary, so the user can see why nothing applied.

If the brand governance skill is not available, stop and ask the user to connect it. Do not guess rules and do not skip this step.

## 4. Build the document

Write the EW structured-content HTML:

```html
<body><header></header><main><div>
<div class="da-form">
  <div><div><h3>title</h3></div><div><p>{title}</p></div></div>
  <div><div><h3>x-schema-name</h3></div><div><p>channel-{channel}</p></div></div>
  <div><div><h3>sourcePage</h3></div><div><p>{source page path, e.g. /}</p></div></div>
  <div><div><h3>sourceBlock</h3></div><div><p>{block name; only for a one-block channel}</p></div></div>
  <div><div><h3>channel</h3></div><div><p>{channel}</p></div></div>
  <div><div><h3>governanceRules</h3></div><div><p>{rule IDs, comma-separated, or none}</p></div></div>
</div>
<div class="channel-{channel}">
  <div><div><h3>title</h3></div><div><p>{title}</p></div></div>   ← same value as in da-form; the form editor shows this one
  … one row per filled field, in schema order …
</div>
</div></main><footer></footer></body>
```

- The Omnichannel app finds the document through `sourcePage` and its source blocks through either `sourceBlock` (one block) or an `order` row in the root block listing the block names (`<ul><li>hp-hero</li><li>hp-stats</li></ul>`, several blocks). One of the two is required.
- The root block class must be the schema name.
- `title` goes in **both** blocks with the same value: `da-form` (document metadata) and the root block (the form editor only shows the root block, so without it the Title field is empty).
- A text value is `<p>…</p>`. Escape `&`, `<` and `>`.
- An object value is a reference `<p>self://#{key}-{n}</p>` with its fields in a block `<div class="{key} {key}-{n}">` after the root block. Each `n` is used once per document.
- Leave out rows for empty fields.

## 5. Save

Save right away. Do not ask for confirmation.

1. `content_create` the output path, or `content_update` it if it exists. The same source page always overwrites the same document.
2. `content_read` it and check that every value you wrote is there.

## 6. Link

Use the **omni-link** skill with operation `link`:

| Input | Value |
| --- | --- |
| `target` | the output path, e.g. `/omnichannel/{channel}/index.html` (the path actually saved) |
| `channel` | `{channel}` |
| `schema` | `channel-{channel}` |
| `source` | the source page path with `.html`, e.g. `/index.html` |
| `sourceBlocks` | the picked block names from step 2, comma-separated |

Do not write `/.da/omni/links.json` yourself. If omni-link is not available or fails, still finish and say in the summary that the user should press **Link** in the Omnichannel app.

## 7. Summary

Where it was saved (`https://da.live/form#/{org}/{repo}<folder>/<page-slug>`), which blocks were used, which rules were applied and what they changed (field: before → after), and whether the link was registered.

## When to ask

Only when the skill cannot decide on its own: a required block is missing, a check fails, or the brand governance skill is not available.
