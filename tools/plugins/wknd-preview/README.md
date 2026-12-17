# WKND Preview

A live preview of WKND structured content records (`wknd-next`), shown as sections of the WKND Adventures site. Open an adventure, trail alert, field note or hero in the DA Live form editor and the section updates as you type, before you save.

It is built like [Kiosk Preview](../kiosk-preview/README.md) and only changes the content side: `content/config.js`, `content/record.js`, `ui/screens.js` and the CSS. Read that README for the extension design, the message contract and the behaviour worth copying.

## Set it up

Add a row to the site's `library` sheet (**Config > Plugins** in DA Live):

| Column | Value |
|---|---|
| `title` | `WKND preview` |
| `path` | `https://main--aem-apps--adobe-rnd.aem.page/tools/plugins/wknd-preview/wknd-preview.html` |
| `experience` | `sc-live-preview` |

Several preview apps can share a site. Each answers `previewSupport` for the open document's schema, and the editor's Preview menu lists only the apps that can show it. This app says yes for the WKND schemas below, and for schemas its own sheet adds.

Opened on its own: `wknd-preview.html?org=<org>&site=<site>&path=/forms/adventures/costa-rica-surf`, optionally with `&page=adventure-card&device=phone`.

## Screens

Without config, the WKND schemas show these screens:

| schema | page | device | shows |
|---|---|---|---|
| `wknd-adventure` | `adventures` | desktop | The adventures section: featured (image beside the text) or standard (a card), per the record's `layout` |
| `wknd-adventure` | `adventure-card` | phone | The same section on a phone |
| `wknd-trail-alert` | `alerts` | desktop | The trail alerts section |
| `wknd-field-note` | `field-notes` | desktop | A field-note card |
| `wknd-hero` | `hero` | desktop | The home hero |

To change them, add a `wknd-preview` sheet to the site config, with the columns `schema | page | label | device`. A schema's rows replace its built-in screens; `*` rows serve any other schema. `device` is `desktop`, `tablet` or `phone`. With two or more screens, the bar shows a Screen select, remembered per schema.

Uploaded images (`./media_…`) resolve against `https://main--{site}--{org}.aem.page/`. An adventure's linked trail alert shows as a chip named after the alert's path; the app doesn't fetch it.

## Files

| File | Role |
|---|---|
| `extension/` | Handshake, live data and the `wknd-preview` sheet reader. Same as Kiosk Preview. |
| `sources.js`, `content/delivery.js` | Where records come from. Same as Kiosk Preview. |
| `content/config.js` | Screens per schema: built-in map, sheet rows, `supportsSchema`. Pure. |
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
