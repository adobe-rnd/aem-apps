# SC Studio: recipes

Follow these recipes to extend SC Studio without breaking its layering (see
[rules](README.md#rules)). Put pure logic in `core/` with tests in
`test/tools/apps/sc-studio/core/`, and keep views in `ui/` thin.

## Add a tool panel view

The right tool panel is `<sc-tool-panel>` (`ui/tool-panel/`), managed by
`ui/tool-panel/controller.js`. Views stay in light DOM and slot into the panel
when active.

1. Build the view as a Lit element in `ui/<view>/<view>.js` with
   `ui/<view>/<view>.css` loaded through `loadStyle(import.meta.url)`. Name the
   element `sc-<view>` and guard `customElements.define`.
2. Register the view in tab order:
   - Page mode: `views` in `ui/page/panels.js`
   - Record mode: the views returned by `ui/info/controller.js` or `startTools`
     in `sc-studio.js`

   Each entry is `{ id, label, el, onShow }`, where `onShow` refreshes the view
   when opened.
3. Put pure rules in `core/model/<view>.js` with unit tests in
   `test/tools/apps/sc-studio/core/model/`.

## Add a field annotation

A model annotation changes how a field is edited, not how it is stored.

1. Parse it in `annotatedFields` (`core/model/annotations.js`) and test it in
   `test/tools/apps/sc-studio/core/model/annotations.test.js`.
2. Render it in `<sc-form-fields>` (`ui/form/form-fields.js`), inside
   `_renderPrimitive` or `_renderArray`, using Experience Workspace form
   elements and `this._mutate(...)`.
3. Load supporting data once in `<sc-form>` (`ui/form/form.js`) through
   `adapters/site-data.js` and pass it down as a property.
4. Document the annotation in [spec.md](spec.md#model-annotations).

Check the SC SDK and `<ew-form-fields>` first so you do not duplicate built-in
field types.

## Add a bus channel

1. Add the channel in `createRecordBus` (`core/session/bus.js`) with a JSDoc
   comment describing its payload. Use `createChannel({ replay: true })` for
   `*State` channels.
2. Emit it from `RecordStore` (`core/session/store.js`) and test it in
   `test/tools/apps/sc-studio/core/session/store.test.js`.
3. Subscribe in `ui/form/live.js` and store the unsubscribe function so
   `close()` cleans it up.

## Add a bridge message

`bridge.js` runs inside external apps, so its `v: 1` protocol is additive: do
not rename or remove existing message types or fields.

1. Send or handle the message in `bridge.js` (keep it a dependency-free classic
   script).
2. Handle it in `ui/page/bridge.js`.
3. Document it at the top of `bridge.js` and in
   [spec.md](spec.md#the-bridge-page-mode).

## Add a channel URL token

1. Fill the token in `fillChannel` (`core/model/channels.js`) and test it in
   `test/tools/apps/sc-studio/core/model/channels.test.js`.
2. Document it in [spec.md](spec.md#site-config) and in [README.md](../README.md).

## Before you commit

```sh
npm test
npm run lint
npm run license:check
```

Then verify both record mode and page mode on your branch with `?ref=<branch>`.
