---
name: push-to-app
description: "Push the hero banner (`hp-hero` block) of a page to the app channel. Builds one structured-content document that follows the `channel-app` schema, applies the brand's app-channel governance rules first, and saves it in the channel folder (default /omnichannel/app), then registers the page → document link via the omni-link skill. Use for 'push this page to app', 'create / update / re-sync the app content from a page'."
status: approved
license: Apache-2.0
---

# Push to app

Copy the page's hero banner into one structured-content document for the **app** channel.

- Read only the `hp-hero` block. Ignore every other block.
- Never edit the source page or the schema. The only file you write is the output document; the link is registered by the omni-link skill.
- Never invent content. Leave out a field the page does not support.
- Do not preview or publish the output.

| What | Where |
| --- | --- |
| Schema | `/.da/forms/schemas/channel-app.html` |
| Output | `<folder>/<page-slug>.html`. `<folder>` is the folder named in the request ("Save it in the folder …"); when updating, overwrite the exact path the request names ("It overwrites …"); otherwise `/omnichannel/app`. E.g. `/` → `<folder>/index.html`, `/sell` → `<folder>/sell.html` |
| Site origin for absolute links | `https://main--<site>--<org>.aem.page` |
| Link | via the `omni-link` skill |
| Governance rules | Active rules whose ID ends in `app-output` or that apply to the `app` channel/segment |

## 1. Read

1. `content_read` the schema. The JSON Schema is inside the `<code>` element. Note the properties and which are `required`.
2. `content_read` the source page (default: the current page; `/` is `/index`).
3. Find the block `div.hp-hero`. If there is none, stop and ask for another page. If there are several, use the first and mention it in the summary.

## 2. Map the hero

Find each field by **what the content is**, not where it sits, so reordered paragraphs or images still map the same way. Use each element for one field only. Normalise whitespace. Copy text as written; do not rewrite, shorten or translate.

| Field | Rule |
| --- | --- |
| `title` | text of the first `h1` |
| `subtitle` | text of the first `h2` |
| `description` | the text paragraph in the same row as the `h1` |
| `cta-button` | `{ label, url }` of the first link that is not a privacy/terms/agreements link and not the animation link |
| `consent-text` | the paragraph mentioning consent or privacy (plain text, no link markup) |
| `email-placeholder` | the paragraph that is an email address, e.g. `name@company.com` |
| `email-field-label` | a short paragraph (40 characters or fewer) mentioning email |
| `email-help-text` | the remaining paragraph mentioning email |
| `trial-note` | the paragraph mentioning trial, free or no credit card (plain text) |
| `animation-description` | text of the link whose `href` ends in `.riv` or `-riv` |
| `animation-image` | the image in the same row as that animation link |
| `hero-image` | the first JPG/WebP image that is not the animation image |
| `homepage-screenshot` | the remaining PNG image |

- Images: use the `img` `src` exactly as it appears.
- Links: make root-relative `href`s absolute with the site origin (`/register` → `https://main--<site>--<org>.aem.page/register`). Keep absolute links as they are.

**Checks.** If one fails, stop, show it and ask the user. Do not fix the value yourself.

- Every `required` schema property is filled.
- `email-placeholder` is an email address.
- `cta-button.url` starts with `http` and its label has 40 characters or fewer.
- `title` has 120 characters or fewer.
- Image URLs end in an image file type (`.jpg`, `.jpeg`, `.png`, `.webp`, `.avif`, `.gif`).

## 3. Governance

Before building anything, apply the brand's rules for the app channel.

Run this step for the app channel on its own, even when other channels are pushed in the same request. Rules for another channel never apply here, and "no rules for the other channel" says nothing about this one.

1. Use the **brand governance** skill to get the brand's **governance rules** (brand voice / writing-style guidelines), including **Global** and **Manual** rules. The list of automated brand *checks* is not enough: channel rules are usually Manual rules and are not in it.
2. Find the rules for the app channel:
   - First look up the rule ID `brand_voice.writing-style.app-output` directly. It exists for this brand, e.g. "The title should always start with "App version: "". If you cannot find it, you are looking at the wrong list: fetch the governance rules again before going on.
   - Also include any other Active rule whose ID ends in `app-output`, or whose name or text mentions the app channel ("app output", "App version", …).
   - **Global** rules apply to every page and channel. Do not drop a rule because of its segment.
3. Apply each matching rule to the mapped data.
   - Change only plain text values.
   - Never change URLs, image URLs, the number of items or their order. Never add or remove fields.
   - Add nothing a rule does not require.
4. Compare the result with the data from step 2. If anything other than plain text changed, undo it.
5. Keep the list of applied rule IDs. If no rule matches, list every Active rule ID you received in the summary, so the user can see why nothing applied.

If the brand governance skill is not available, stop and ask the user to connect it. Do not guess rules.

## 4. Build the document

Check the data against the schema: required properties, types, enums and lengths.

Then write the EW structured-content HTML in exactly this shape:

```html
<body><header></header><main><div>
<div class="da-form">
  <div><div><h3>title</h3></div><div><p>{title}</p></div></div>
  <div><div><h3>x-schema-name</h3></div><div><p>channel-app</p></div></div>
  <div><div><h3>sourcePage</h3></div><div><p>{source page path, e.g. /}</p></div></div>
  <div><div><h3>sourceBlock</h3></div><div><p>hp-hero</p></div></div>
  <div><div><h3>channel</h3></div><div><p>app</p></div></div>
  <div><div><h3>governanceRules</h3></div><div><p>{rule IDs, comma-separated, or none}</p></div></div>
</div>
<div class="channel-app">
  <div><div><h3>title</h3></div><div><p>{title}</p></div></div>
  <div><div><h3>subtitle</h3></div><div><p>{subtitle}</p></div></div>
  … one row per filled field, in schema order …
  <div><div><h3>cta-button</h3></div><div><p>self://#cta-button-1</p></div></div>
</div>
<div class="cta-button cta-button-1">
  <div><div><h3>label</h3></div><div><p>{label}</p></div></div>
  <div><div><h3>url</h3></div><div><p>{url}</p></div></div>
</div>
</div></main><footer></footer></body>
```

- The root block class must be the schema name, `channel-app`.
- A text value is `<p>…</p>`. Escape `&`, `<` and `>`.
- An object value (such as `cta-button`) is a reference `<p>self://#{key}-{n}</p>`. Its fields go in their own block `<div class="{key} {key}-{n}">` after the root block. Each number `n` is used once per document.
- Leave out rows for empty fields.

## 5. Save

Save right away. Do not ask for confirmation.

1. `content_create` the output path, or `content_update` it if it already exists. The same source page always overwrites the same document.
2. `content_read` the saved document. Check that the `title` and `x-schema-name` rows are present and every value you wrote is there.

## 6. Link

Right after saving, register the page → document link so the Omnichannel app can tell when either side changes. Do not ask for confirmation.

Use the **omni-link** skill with operation `link`:

| Input | Value |
| --- | --- |
| `target` | the output path, e.g. `/omnichannel/app/index.html` (the path actually saved) |
| `channel` | `app` |
| `schema` | `channel-app` |
| `source` | the source page path with `.html`, e.g. `/index.html`, `/sell.html` |
| `sourceBlocks` | `hp-hero` |

Do not write `/.da/omni/links.json` yourself. If the omni-link skill is not available or reports an error, still finish: say in the summary that the link was not registered and the user should press **Link** in the Omnichannel app.

## 7. Summary

Give a short summary: where it was saved (`https://da.live/form#/<org>/<site><folder>/<page-slug>`), which rules were applied, and what governance changed (field: before → after); and whether the link was registered in the Omnichannel app.

## When to ask

Only ask when the skill cannot decide on its own: no `hp-hero` block, a failed check, or the brand governance skill is not available. Everything else runs without questions.

## Update from source

When the page changes, run this skill again. It reads the page fresh, applies governance again and overwrites the same document. The link step refreshes the link, so the Omnichannel app shows it as **Up to date** again.
