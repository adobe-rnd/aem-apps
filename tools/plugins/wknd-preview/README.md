# WKND Preview

A live preview of WKND structured content records (`wknd-next`), shown as sections of the WKND Adventures site. Open an adventure, trail alert, field note or hero in the DA Live form editor and the section updates as you type, before you save.

It is built like [Kiosk Preview](../kiosk-preview/README.md) and only changes the content side: `content/config.js`, `content/record.js`, `ui/screens.js` and the CSS. Read that README for the extension design, the message contract and the behaviour worth copying.

## Set it up

Add a row to the site's `sc-library` sheet (**Config > Extensions > Structured content extensions** in DA Live):

| Column | Value |
|---|---|
| `title` | `WKND preview` |
| `path` | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/wknd-preview/wknd-preview.html` |
| `experience` | `split-view` |
| `schemas` | The schemas its `wknd-preview` sheet lists, e.g. `wknd-adventure, wknd-hero` |

Several preview apps can share a site: the editor offers each one only for the schemas in its `schemas` column. This app shows only the schemas its `wknd-preview` sheet lists (below); without the sheet, it previews nothing.

Opened on its own: `wknd-preview.html?org=<org>&site=<site>&path=/forms/adventures/costa-rica-surf`, optionally with `&page=adventure-card&device=phone`.

## Screens

The app renders WKND screens but doesn't decide which schemas they're for: the site does, in a `wknd-preview` sheet in the site config (**Config** in DA Live). The sheet is required.

| schema | page | label | device |
|---|---|---|---|
| wknd-adventure | adventures | Adventures section | desktop |
| wknd-adventure | adventure-card | Adventure card | phone |
| wknd-trail-alert | alerts | Trail alerts | desktop |
| wknd-field-note | field-notes | Field notes | desktop |
| wknd-hero | hero | Home hero | desktop |

- `schema` is the record's `metadata.schemaName`. Its rows win; `*` rows serve every other schema.
- `page` is one of the screens this app renders; other names are skipped, and the bar says so:
  - `adventures`: the adventures section, featured (image beside the text) or standard (a card), per the record's `layout`. Reads `pretitle`, `headline`, `detail`, `callToAction`, `ctaUrl`, `image`, `alert`.
  - `adventure-card`: the same section, laid out for a phone.
  - `alerts`: the trail alerts section. Reads `title`, `details`.
  - `field-notes`: a field-note card. Reads `headline`, `main`, `image`.
  - `hero`: the home hero. Reads `subtitle`, `title`, `description`, `ctaLabel`, `image`.
- `label` names the screen in the Screen select; `device` (`desktop`, `tablet`, `phone`) sets its shape. Both default per page.
- With two or more screens, the bar shows a Screen select, remembered per schema.

Uploaded images (`./media_…`) resolve against `https://main--{site}--{org}.aem.page/`. An adventure's linked trail alert shows as a chip named after the alert's path; the app doesn't fetch it.

## Files

| File | Role |
|---|---|
| `extension/` | Handshake, the DA SDK's actions, live data and the `wknd-preview` sheet reader. Same as Kiosk Preview. |
| `sources.js`, `content/delivery.js` | Where records come from. Same as Kiosk Preview. |
| `content/config.js` | Screens per schema from the sheet rows. Pure. |
| `content/record.js` | Maps each schema's data to what its screen shows, and resolves images. Pure, tolerant of half-typed data. |
| `ui/screens.js` | The WKND sections, with the site's class names. |
| `ui/wknd-app.js`, `ui/editor-bar.js`, `ui/guidance.js`, … | The shell, bar and guidance. |
| `wknd-preview.css` | The app chrome, and the site's styles scaled to the device: `--rem` is one site rem at the device's width. |

## Development

```sh
aem up                                                  # http://localhost:3000/tools/plugins/wknd-preview/wknd-preview.html
node --test "test/tools/plugins/wknd-preview/*.test.js"
```

Fonts: Instrument Sans and Syncopate, SIL Open Font License (`fonts/OFL-*.txt`).
