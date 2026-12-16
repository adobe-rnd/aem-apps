---
name: push-to-email
description: "Push a page (e.g. the homepage) to the email channel. Picks the email-worthy blocks (hero, stats, teaser, one customer quote, CTA banner), applies the brand's email-channel governance rules, and saves one structured-content document that follows the `channel-email` schema in the channel folder (default /omnichannel/email), then registers the page → document link via the omni-link skill. Use for 'push this page to email', 'create / update / re-sync the email from a page'."
status: approved
license: Apache-2.0
---

# Push to email

Build one structured-content email document from a page.

- Never edit the source page or the schema. The only file you write is the output document; the link is registered by the omni-link skill.
- Never invent content. Leave out what the page does not have.
- Do not preview or publish the output.

| What | Where |
| --- | --- |
| Schema | `/.da/forms/schemas/channel-email.html` |
| Output | `<folder>/<page-slug>.html`. `<folder>` is the folder named in the request ("Save it in the folder …"); when updating, overwrite the exact path the request names ("It overwrites …"); otherwise `/omnichannel/email`. E.g. `/` → `<folder>/index.html`, `/sell` → `<folder>/sell.html` |
| Site origin for absolute links | `https://main--<site>--<org>.aem.page` |
| Link | via the `omni-link` skill |
| Governance rules | Active rules whose ID ends in `email-output` or that apply to the `email` channel/segment |

## 1. Read

1. `content_read` the schema. The JSON Schema is inside the `<code>` element. Each block property (`hp-hero`, `hp-stats`, …) is an array of items defined in `$defs`.
2. `content_read` the source page (default: the current page; `/` is `/index`).
3. List the blocks: each `div` with a class directly inside a section. The first class is the block name and the others are variants (`hp-cta banner`).

## 2. Pick the blocks

| Schema field | Source block | Required | Take |
| --- | --- | --- | --- |
| `hp-hero` | `hp-hero` | yes | the first one |
| `hp-stats` | `hp-stats` | no | every stat row |
| `hp-teaser` | `hp-teaser` | no | the first one |
| `hp-quotes` | `hp-quotes` | no | the first quote only |
| `hp-cta` | `hp-cta` with the `banner` class | yes | the first one; a plain `hp-cta` does not count |

- Skip everything else (logos, pillars, bl-hero, rll, aifirst, duo, split, res, faq, the pricing CTA). It is interactive, heavy or not useful in an inbox.
- If a required block is missing, stop and ask for another page or for which block to use instead.
- If there are several teasers or banner CTAs, use the first and mention it in the summary.
- `order` lists the picked block names in the order they appear on the page.

## 3. Map each block

Find fields by **what the content is**, not where it sits. Normalise whitespace. Copy text as written; do not rewrite, shorten or translate.

- Images: use the `img` `src` exactly as it appears.
- Links: `{ label, url }`. Make root-relative `href`s absolute with the site origin (`/register` → `https://main--<site>--<org>.aem.page/register`).
- A "stat value" looks like a number: `20K+`, `5M`, `1.2B`, `36%`, `30-40%`.

| Item | Fields |
| --- | --- |
| `hp-hero` | `title` = first `h1`; `subtitle` = first `h2`; `description` = the text paragraph in the `h1` row; `hero-image` = the first JPG/WebP image; `cta-button` = the first link that is not privacy/terms/agreements and not the `.riv`/`-riv` animation link. Nothing else: no form, consent or animation. |
| `hp-stats` | one item per row: the cell that is a stat value is `value`, the other cell is `label` |
| `hp-teaser` | `image` = first image; `heading` = first `h1`–`h4`; `description` = first text paragraph; `cta` = first link |
| `hp-quotes` | from the first row that has a paragraph starting with a quotation mark: `quote` = that paragraph; `name` / `role` = the next two paragraphs; `link` = first link; `logo` = PNG/SVG image; `portrait` = JPG/WebP image; `stats` = anywhere in the row, pairs of consecutive paragraphs where a stat value is followed by its label |
| `hp-cta` | `variant` = `banner`; `heading` = first `h1`–`h3`; `description` = first text paragraph, if any; `primary-cta` = the bold link (`strong > a`), or the first link; `secondary-cta` = the italic link (`em > a`), or the other link |

Then:

- `subject` = the hero `title`.
- `preheader` = the hero `subtitle`.

**Checks.** If one fails, stop, show it and ask the user. Do not fix the value yourself.

- Every `required` schema property is filled.
- Link URLs start with `http`, and link labels have 40 characters or fewer.
- Image URLs end in an image file type.
- `subject` has 120 characters or fewer, and `preheader` has 200 or fewer.

## 4. Governance

Before building anything, apply the brand's rules for the email channel.

Run this step for the email channel on its own, even when other channels are pushed in the same request. Rules for another channel never apply here, and "no rules for the other channel" says nothing about this one.

1. Use the **brand governance** skill to get the brand's **governance rules** (brand voice / writing-style guidelines), including **Global** and **Manual** rules. The list of automated brand *checks* is not enough: channel rules are usually Manual rules and are not in it.
2. Find the rules for the email channel:
   - First look up the rule ID `brand_voice.writing-style.email-output` directly. It exists for this brand, e.g. "The subject should always start with "Email version: "". If you cannot find it, you are looking at the wrong list: fetch the governance rules again before going on.
   - Also include any other Active rule whose ID ends in `email-output`, or whose name or text mentions the email channel ("email output", "Email version", …).
   - **Global** rules apply to every page and channel. Do not drop a rule because of its segment.
3. Apply each matching rule to the mapped data.
   - Change only plain text values.
   - Never change URLs, image URLs, `order`, the number of items or their order. Never add or remove fields.
   - Add nothing a rule does not require.
4. Compare the result with the data from step 3. If anything other than plain text changed, undo it.
5. Keep the list of applied rule IDs. If no rule matches, list every Active rule ID you received in the summary, so the user can see why nothing applied.

If the brand governance skill is not available, stop and ask the user to connect it. Do not guess rules.

## 5. Build the document

Check the data against the schema: required properties, types, enums and lengths.

Then write the EW structured-content HTML in this shape:

```html
<body><header></header><main><div>
<div class="da-form">
  <div><div><h3>title</h3></div><div><p>{subject}</p></div></div>
  <div><div><h3>x-schema-name</h3></div><div><p>channel-email</p></div></div>
  <div><div><h3>sourcePage</h3></div><div><p>{source page path, e.g. /}</p></div></div>
  <div><div><h3>channel</h3></div><div><p>email</p></div></div>
  <div><div><h3>governanceRules</h3></div><div><p>{rule IDs, comma-separated, or none}</p></div></div>
</div>
<div class="channel-email">
  <div><div><h3>subject</h3></div><div><p>{subject}</p></div></div>
  <div><div><h3>preheader</h3></div><div><p>{preheader}</p></div></div>
  <div><div><h3>order</h3></div><div><ul><li>hp-hero</li><li>hp-stats</li>…</ul></div></div>
  <div><div><h3>hp-hero</h3></div><div><ul><li>self://#hp-hero-2</li></ul></div></div>
  <div><div><h3>hp-stats</h3></div><div><ul><li>self://#hp-stats-3</li><li>self://#hp-stats-4</li></ul></div></div>
  …
</div>
<div class="cta-button cta-button-1">
  <div><div><h3>label</h3></div><div><p>Try for free</p></div></div>
  <div><div><h3>url</h3></div><div><p>https://…/register</p></div></div>
</div>
<div class="hp-hero hp-hero-2">
  <div><div><h3>title</h3></div><div><p>…</p></div></div>
  <div><div><h3>cta-button</h3></div><div><p>self://#cta-button-1</p></div></div>
</div>
<div class="hp-stats hp-stats-3">
  <div><div><h3>value</h3></div><div><p>20K+</p></div></div>
  <div><div><h3>label</h3></div><div><p>Customers</p></div></div>
</div>
…
</div></main><footer></footer></body>
```

- The root block class must be the schema name, `channel-email`.
- A text value is `<p>…</p>`. Escape `&`, `<` and `>`. A list of texts (`order`) is `<ul><li>…</li></ul>`.
- An object value is a reference `self://#{key}-{n}`: `<p>` for a single object, `<li>` items in a `<ul>` for an array of objects. The object's fields go in their own block `<div class="{key} {key}-{n}">` after the root block. `{key}` is the property name (`hp-hero`, `cta-button`, `cta`, `link`, `stats`, `primary-cta`, `secondary-cta`, …). Each number `n` is used once per document.
- Leave out rows for empty fields and for optional blocks that are not on the page.

## 6. Save

Save right away. Do not ask for confirmation.

1. `content_create` the output path, or `content_update` it if it already exists. The same source page always overwrites the same document.
2. `content_read` the saved document. Check that the `title` and `x-schema-name` rows are present, every `self://` reference has its block, and every value you wrote is there.

## 7. Link

Right after saving, register the page → document link so the Omnichannel app can tell when either side changes. Do not ask for confirmation.

Use the **omni-link** skill with operation `link`:

| Input | Value |
| --- | --- |
| `target` | the output path, e.g. `/omnichannel/email/index.html` (the path actually saved) |
| `channel` | `email` |
| `schema` | `channel-email` |
| `source` | the source page path with `.html`, e.g. `/index.html`, `/sell.html` |
| `sourceBlocks` | the picked block names from `order`, comma-separated, e.g. `hp-hero, hp-stats, hp-cta.banner` |

Do not write `/.da/omni/links.json` yourself. If the omni-link skill is not available or reports an error, still finish: say in the summary that the link was not registered and the user should press **Link** in the Omnichannel app.

## 8. Summary

Give a short summary: where it was saved (`https://da.live/form#/<org>/<site><folder>/<page-slug>`), which blocks were picked and skipped, which rules were applied, and what governance changed (field: before → after); and whether the link was registered in the Omnichannel app.

## When to ask

Only ask when the skill cannot decide on its own: a required block is missing, a check fails, or the brand governance skill is not available. Everything else runs without questions.

## Update from source

When the page changes, run this skill again. It reads the page fresh, applies governance again and overwrites the same document. Reordering blocks on the page updates `order`. The link step refreshes the link, so the Omnichannel app shows it as **Up to date** again.
