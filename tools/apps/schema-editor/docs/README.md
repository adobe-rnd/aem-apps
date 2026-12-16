# Schema Editor: developer guide

Read this before changing the schema editor. The [app README](../README.md)
describes what authors can do. These pages explain how the editor works.

| Page | Read it when you |
|---|---|
| [spec.md](spec.md) | change what gets saved: the model, the JSON mapping, validation or storage |
| [recipes.md](recipes.md) | add an element, a setting, a panel view or an event |

## Mental model

Each open schema has one `SchemaStore` (`core/session/store.js`).

- The store does not hold JSON. It holds an **authoring model**: a tree of
  nodes with session ids.
- Views get the model from bus broadcasts.
- Views change the model only by dispatching pure **commands**.
- Every change is linted and can be undone. The model is saved as plain JSON
  Schema.

![Architecture: views dispatch to the SchemaStore, which runs pure commands and reaches DA through adapters](diagrams/architecture.svg)

## Rules

1. **`core/` is pure.** It has no DOM, no network and no Lit, and it runs
   under `node --test`. ESLint fails any import from outside `core/`. Any
   rule that decides *what* an edit does belongs
   here: drop targets, insertion points, page membership and lint. The `ui/`
   layer only renders the result and passes the intent on.
2. **The store is the only gateway.** Views call `dispatch(command, args)`,
   `undo`, `redo`, `select`, `setMode` and `save`. They never assign
   `store.model` and never change a node in place.
3. **Commands are pure.** A command is `(model, args) → { model, label }` and
   reuses every subtree it does not touch.
   - Returning the same model means nothing changed, so nothing goes into
     history.
   - Throw `CommandError` to refuse an edit. The store shows its message as a
     toast.
4. **State goes out on the bus** (`core/session/bus.js`).
   - `*State` channels broadcast. All but `dragState` replay the last value
     to late subscribers such as lazily loaded panel views.
   - `*Request` channels carry one-off commands.
   - Lit views subscribe through `BusController`.
5. **I/O is injected.** The store receives `repository` and `bus`, and tests
   pass fakes. Only `adapters/` talk to DA and the shell. The bundled SC SDK is
   pure, so `core/` imports it directly.
6. **The saved format is a contract.** The da.live form editor and content
   delivery read the same document. Saved keys are locked because renaming one
   would orphan existing content. See [spec.md](spec.md#storage).
7. **The SC SDK decides what is valid.**
   - `parseSchema` never throws and never reports problems. It records what it
     found.
   - `core/model/sdk.js` runs the SDK on every edit: `validateSchema` on the
     serialized schema, `validateData` on defaults and pattern samples. Its
     issues are mapped back onto nodes.
   - `lint` adds authoring rules the SDK doesn't have (keys, labels, choices,
     ranges, components) and never repeats one it does. Never copy an SDK
     rule into the app.
   - `breakingChanges` warns about changes that content saved with the last
     saved schema may not survive. Save asks to confirm them. See
     [spec.md](spec.md#breaking-changes).

## One edit, one save

![Edit and save sequence: dispatch, command, history and the SDK and editor checks, then the DA write](diagrams/edit-flow.svg)

**Edit.** When a command returns a new model:

1. The result goes into history. Typing in one field is merged into one undo
   step through `coalesceKey`.
2. The result becomes the current model.
3. The SDK and `lint` check the model again, and it is broadcast as
   `modelState`.

**Save.** Save is refused while there are errors; otherwise the schema is
written.

Saves never overlap. A save requested during another one waits for it, then
runs if there are still unsaved changes.

## Working on it

```sh
node --test "test/tools/apps/schema-editor/**/*.test.js"
npx eslint tools/apps/schema-editor test/tools/apps/schema-editor
npx stylelint "tools/apps/schema-editor/**/*.css"
```

- **Tests** mirror the source tree in
  `test/tools/apps/schema-editor/{core,adapters,ui}`. New logic goes in `core/`
  with a test next to its peers. Tests of legacy code (`adapters/legacy/` and
  the storage switch) go in `test/tools/apps/schema-editor/legacy/`, one
  retirement step per file (`// LEGACY(step N)` after the license);
  `npm run test:no-legacy` runs the others without the legacy folders, and
  `npm run test:no-legacy-step1` without the step 1 files.
- **SDK conformance**: `core/model/sdk-conformance.test.js` checks the editor
  against the real SC SDK (the pinned `@adobe/da-sc-sdk` devDependency): exact
  output, value checks, imports, and seeded random editing.
  The app ships the SDK as a bundle in `tools/deps/da-sc-sdk`.
  To move to a new SDK, bump the pin, run `npm run build:da-sc-sdk`, commit
  the bundle and run the tests. `adapters/sc-sdk.test.js` fails on a stale
  bundle.
- **To run the app**, start `aem up` and open it with `?ref=local&nxver=2`. See
  [Development](../README.md#development).
- **The diagrams** in `diagrams/` are SVGs drawn with
  [diagram-design](https://cathrynlavery.github.io/diagram-design/). When the
  architecture changes, update them in the same change.
