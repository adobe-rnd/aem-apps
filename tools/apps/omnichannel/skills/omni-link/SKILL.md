---
name: omni-link
description: "Manage the Omnichannel app's link sheet (/.da/omni/links.json): link a channel document to the page it was generated from, unlink it, remove the link, or list the links of a page. Called by the push-to-<channel> skills after they save a document; can also be used directly, e.g. 'which channel docs are linked to /sell', 'unlink /omnichannel/email/index.html'."
status: approved
license: Apache-2.0
---

# Omnichannel link

The only skill that writes `/.da/omni/links.json`. Channel skills (`push-to-app`, `push-to-email`, …) call it after saving a document, so every skill writes links the same way.

- Never edit pages, channel documents or schemas. The only file you write is `/.da/omni/links.json`.
- Never compute `snapshot` or `targetHash`. The Omnichannel app fills them in.
- Save without asking. Only ask when an input is missing or invalid.

## Operations

| Operation | Inputs | Does |
| --- | --- | --- |
| `link` | `target`, `channel`, `schema`, `source`, `sourceBlocks` | Adds or refreshes the row for `target` |
| `unlink` | `target` | Stops tracking it, keeps the row (the app shows *Independent*; **Relink to source** there resumes) |
| `remove` | `target` | Deletes the row |
| `list` | `source` or `target` (optional) | Shows matching rows, does not write |

Inputs:

- `target`: the channel document path with `.html`, e.g. `/omnichannel/email/index.html`.
- `channel`: the channel name, e.g. `email`.
- `schema`: the document's schema name, e.g. `channel-email`.
- `source`: the source page path with `.html`. `/` is `/index.html`, `/sell` is `/sell.html`.
- `sourceBlocks`: the source block names the document was built from, comma-separated, in page order. Write variants with a dot: `hp-hero, hp-stats, hp-cta.banner`.

Check the inputs first: paths start with `/` and end in `.html`, and `sourceBlocks` is not empty. If one fails, stop and report it to the caller. Do not guess.

## 1. Read the sheet

`content_read` `/.da/omni/links.json`. It is an EW sheet:

```json
{ "total": 1, "limit": 1, "offset": 0, "data": [ { "target": "…", … } ], ":type": "sheet" }
```

- One row per link. Every value is a string.
- If the file does not exist, start from `{"total": 0, "limit": 0, "offset": 0, "data": [], ":type": "sheet"}`.
- Drop rows with an empty `target` (the EW sheet editor leaves one when all rows are deleted).
- Keep every other key (`:colWidths`, `:sheetname`) and every other row unchanged.

For `list`, show the matching rows (`target`, `channel`, `sourceBlocks`, `syncedAt`, and *unlinked* / *local edits* when `true`) and stop.

## 2. Change the row

Find the row whose `target` matches.

**`link`**: replace that row, or add a new one, with exactly these columns:

| Column | Value |
| --- | --- |
| `target` | `target` |
| `channel` | `channel` |
| `source` | `source` |
| `sourceBlocks` | `sourceBlocks` |
| `unlinked` | the existing value; otherwise `false` |
| `localEdits` | `false` (the doc was just regenerated, so earlier local edits are gone) |
| `unlinkedAt` | the existing value; otherwise `""` |
| `syncedAt` | now (ISO 8601, UTC) |
| `linkedAt` | the existing value; otherwise now |
| `schema` | `schema` |
| `targetHash` | `""` |
| `snapshot` | `""` |

Empty `snapshot` and `targetHash` mean *just linked by a skill*. The next time the Omnichannel app checks, it records the current page blocks and document and shows the link as **Up to date**.

**`unlink`**: set `unlinked` to `true` and `unlinkedAt` to now. Leave the rest. If there is no row, report it and stop.

**`remove`**: delete the row. If there is no row, report it and stop.

## 3. Write the sheet

1. Set `total` and `limit` to the number of rows and `offset` to `0`.
2. `content_update` `/.da/omni/links.json` (`content_create` if it did not exist).
3. `content_read` it again and check that the row is there (or gone, for `remove`).

## 4. Report

Reply in one line, e.g. `Linked /omnichannel/email/index.html to /index.html (hp-hero, hp-stats, hp-cta.banner).`

If the sheet cannot be read or written, say so and tell the user to press **Link** in the Omnichannel app. Do not retry in a loop.
