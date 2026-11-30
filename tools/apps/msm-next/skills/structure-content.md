---
name: structure-content
description: Turn the blocks of a page that MSM could not map with rules into structured content that matches their schemas, so MSM can save the page as one structured-content document for a channel such as email.
version: 1
status: approved
license: Apache-2.0
---

# Structure content for an MSM channel

MSM Next sends you a **job** when a channel location (for example `/omnichannel/email`) needs
structured content for blocks that have no `x-msm-select` rules. You answer by writing one JSON
file. MSM then merges your answer with the blocks it mapped itself and saves the page.

- Only write the result file named in the job. Never edit the page, the schemas or the job.
- Do not preview or publish anything. MSM does that when the location asks for it.

## 1. Read the job

`content_read` the job file from the prompt, e.g. `/.da/loc/jobs/<id>.json`. Its `request` has:

- `page` and `source`: the channel page and the page it comes from.
- `channel`: the channel name, e.g. `email`.
- `result`: the file you write.
- `elements`: one entry per block to structure, with `name` (the block and schema name),
  `index` (its position among blocks of that name), `schema` (the schema document) and
  `html` (the block markup).

## 2. Map each element

For each element:

1. `content_read` its `schema`. The JSON Schema is inside the `<code>` element of the document.
2. Read the element `html` and fill every property the content supports:
   - copy the text as written; do not rewrite, shorten or translate it;
   - use link `href` and image `src` values exactly as they appear;
   - for arrays, add one item per repeated row or card, in order;
   - for rich-text properties keep simple inline HTML (`strong`, `em`, `a`, `br`);
   - leave a property out rather than inventing content for it.
3. Make the data valid against the schema: required properties, types and enums.

Fill `subject` and `preheader` only when the job's `partial` data has none and the page clearly
offers one (a headline and a short summary). For email, the subject should stay under 60
characters and the preheader under 120.

## 3. Write the result

`content_create` (or `content_update` if it exists) the `result` path with:

```json
{
  "elements": [
    { "name": "hp-faq", "index": 0, "data": { "items": [{ "q": "…", "a": "…" }] } }
  ],
  "subject": "optional",
  "preheader": "optional"
}
```

Return exactly one entry per element in the job, with the same `name` and `index`. MSM ignores
anything else.

## 4. Confirm

Tell the user in two lines which blocks you structured, anything you could not map, and to press
**Check status** in MSM Next to save the page.
