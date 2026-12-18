# Site Search Configurator (DA.live Library Plugin)

Visual configurator for `site-search` that lets authors configure search tiers, curated/custom-HTML dropdown suggestions, and promoted banners/fragments without hand-editing JSON.

## Register in DA.live (Library & Marketplace)

Add a row to the **`library`** sheet in `https://da.live/config#/<org>/<repo>/`:

| title | path |
| --- | --- |
| Search Config | `https://main--<repo>--<org>.aem.page/tools/search-config/index.html` |

When opened inside DA (**Open library → Search Config**), `DA_SDK` automatically loads and auto-saves `search-suggestions.json` and `search-featured.json` (or per-config `search-<name>-*.json` sheets) and enables 1-click **Insert Block into Page**.

When opened standalone, it prompts with instructions to open in DA.live (append `?standalone=1` to bypass for testing).
