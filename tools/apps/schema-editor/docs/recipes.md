# Schema Editor: recipes

How to extend the editor without breaking its layering (see the
[rules](README.md#rules)). Put the logic in `core/` and test it with
`node --test`. Keep the views in `ui/` thin.

## Add an element

1. **Describe it** in `ELEMENTS` (`core/model/elements.js`):
   - `kind`, and for strings a `variant`.
   - `palette` section, `icon`, `label`, `description`.
   - `sections`: the Properties sections it shows.

   The palette and new nodes read this table.
2. **Map a new variant or keyword** both ways:
   - JSON → model: `stringVariant` and `modelledKeywords` in `parse.js`.
   - Model → JSON: `serialize.js`.
   - Keyword missing from `modelledKeywords`? It survives as an extra but
     can't be edited.
3. **A text variant?** Add it to `TEXT_ELEMENTS` (`elements.js`) so Properties
   can switch it with Text, Long text and Rich text (`changeElement`).
4. **Map its icon** in `FILES` (`ui/shared/icons.js`). The S2 SVG goes in
   `ui/img/icons/`.
5. **Test the round trip** in `core/model/parse-serialize.test.js`:
   JSON → model → JSON must give back the same JSON.
6. **Check it against the SDK**: add its settings and sample values to the
   value table in `core/model/sdk-conformance.test.js`. The random editing
   test there picks up new elements on its own.

An asset type the SDK adds as a shared schema only needs an element of kind
`shared` with the SDK's `variant` (name) and `version`; `core/model/shared.js`
reads the schema from the SDK's `getSharedSchema`, and parse, serialize and the
Asset section pick it up from there.

Check the [SC schema spec](https://github.com/adobe/da-sc-sdk/blob/main/docs/schema-spec.md)
first: the editor must not write anything the SDK rejects.

## Add a setting to Properties

1. **Write a section** in `ui/panel/sections/`, a function
   `(ctx) => section(id, label, template)`.
   - Build it from the controls in `controls.js`.
   - `ctx.update(patch)` dispatches `updateNode` and gives you undo.
   - `ctx.error(field)` and `ctx.warning(field)` show that field's issue
     inline (`.error` / `.warning` on the control). Issues no section shows
     stay in the callout at the top.
2. **Register it** in `SECTIONS` (`sections/index.js`) and list its id in the
   elements that show it.
3. **Don't validate in the control.** Values are applied and the SDK flags
   what it rejects; map its issue to your field in `ISSUE_FIELDS`
   (`core/model/sdk.js`) to show it inline.

## Add an editor check

Prefer the SDK: if a schema or value should be rejected everywhere, change
[da-sc-sdk](https://github.com/adobe/da-sc-sdk) and bump the pin. Add a rule to
`core/model/lint.js` only for what the SDK accepts but authors shouldn't do,
and never for something the SDK already reports.

1. **Report it** from `lintNode` or `lintDefs` with a `code`, a `severity`
   (errors block saving) and the `field` that shows it inline.
2. **Test it** in `core/model/lint.test.js`; if the SDK starts reporting the
   same thing, `sdk-conformance.test.js` should tell you to remove the rule.

## Add an edit (command)

1. **Write a pure function** in `core/model/commands.js`:
   `(model, args) → { model, label, coalesceKey? }`.
   - Copy only the path you change.
   - Return the same `model` when nothing changes.
   - Throw `CommandError` to refuse the edit, with a message for the author.
2. **Call it** from `ui/shared/actions.js`, which holds the user intents shared
   by the canvas, the panel and the keyboard, or from a section through
   `ctx.dispatch`.
3. **Offer it on a card** (optional): add a menu item in `cardMenuItems`
   (`ui/author/card-menu.js`) or a shortcut in `cardKeyCommand`
   (`ui/author/navigation.js`). Then handle its id in the canvas's `_runAction`.
4. **Test it** in `core/model/commands.test.js`.

## Add a drop rule

- **Where a drop may land** (targets, cycles, component boundaries):
  `core/dnd/targets.js`, a pure function.
- **Finding the zone under the pointer:** `ui/author/drop-target.js`.

## Add an event

1. **Add a channel** to `createSchemaBus` (`core/session/bus.js`), with a
   JSDoc comment describing its payload.
2. **Name it by what it carries:**
   - `fooState` is a broadcast: `createChannel({ replay: true })`.
   - `fooRequest` is a command: `createChannel()`.
3. **Emit it** from the store or an action.
4. **Subscribe** in Lit views through `BusController`. Its subscribe function
   returns the unsubscribe handles.

Don't add DOM `CustomEvent`s or a second observable for in-session signals.

## Add a panel view

1. **Create the view:** a Lit element that extends `PanelView`
   (`ui/panel/panel-view.js`). It receives `.store` and gets `model`, `issues`,
   `selection` and `page` from the bus.
2. **Register it** in `VIEWS` (`ui/panel/views.js`):
   - Give it a lazy `load`.
   - Use `hiddenIn` for the pages it doesn't apply to.
   - Implement `applyRequest(request)` if a `panelRequest` should configure it.

## Before you commit

```sh
node --test "test/tools/apps/schema-editor/**/*.test.js"
npx eslint tools/apps/schema-editor test/tools/apps/schema-editor
npx stylelint "tools/apps/schema-editor/**/*.css"
npm run license:check
```

Then check the change in the running app (`aem up`, then `?ref=local&nxver=2`),
both with the chat open and with it closed.
