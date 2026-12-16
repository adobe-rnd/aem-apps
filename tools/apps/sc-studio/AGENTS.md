# SC Studio: agent notes

Before you change this app, read [docs/README.md](docs/README.md). It covers
the layering rules, the store, and the bus. [docs/spec.md](docs/spec.md)
describes the data and message contracts, and [docs/recipes.md](docs/recipes.md)
shows how to extend the app.

- Put pure logic in `core/` and test it with `node --test`. Views in `ui/`
  dispatch through `RecordStore` and never call `fetch` directly.
- Keep `bridge.js` as a dependency-free classic script with its `v: 1`
  `postMessage` protocol intact.
- Do not change record storage paths, metadata paths, or site config sheet
  shapes without updating [docs/spec.md](docs/spec.md).
- Verify each change with `npm test`, `npm run lint`, and
  `npm run license:check`.
