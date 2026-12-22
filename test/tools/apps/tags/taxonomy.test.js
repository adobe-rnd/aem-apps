/*
 * Copyright 2026 Adobe Systems Incorporated
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTaxonomyTree,
  serializeTaxonomyTree,
  flattenTaxonomyTags,
  buildTaxonomySheet,
  fetchTaxonomySheet,
  saveTaxonomySheet,
  parseDaSourceUrl,
  resolveTaxonomyLocation,
  invalidLocationMessage,
  taxonomyAdminUrl,
  INVALID_TAXONOMY_LOCATION,
  INVALID_SITE,
} from '../../../../tools/apps/tags/taxonomy.js';

// Sparse rows (only the keys relevant to that row) — parsing must tolerate
// this legacy/hand-authored shape even though serialize always emits fully
// keyed rows now. A namespace with a direct tag, a namespace mixing a
// direct tag with a categorized one (in either order), and a nested
// category — each Tag row carries its own Category, so order doesn't matter.
const rows = [
  { Namespace: 'Article Types' },
  { Tag: 'Race Recap', Description: 'A recap of a race' },
  { Namespace: 'Tag Driven' },
  { Tag: 'Race Recap' },
  { Category: 'catlev1', Tag: 'Alpha' },
  { Category: 'catlev1/catlev2', Tag: 'Beta', Description: 'Beta desc' },
];

describe('parseTaxonomyTree', () => {
  it('builds a namespace/category/tag tree from flat rows', () => {
    const tree = parseTaxonomyTree(rows);

    assert.equal(tree.namespaces.length, 2);
    const [articleTypes, tagDriven] = tree.namespaces;

    assert.equal(articleTypes.name, 'Article Types');
    assert.equal(articleTypes.children.length, 1);
    assert.equal(articleTypes.children[0].name, 'Race Recap');
    assert.equal(articleTypes.children[0].description, 'A recap of a race');
    assert.equal(articleTypes.children[0].children.length, 0);

    assert.equal(tagDriven.name, 'Tag Driven');
    assert.equal(tagDriven.children.length, 2);
    const [directTag, catlev1] = tagDriven.children;
    assert.equal(directTag.name, 'Race Recap');
    assert.equal(catlev1.name, 'catlev1');
    assert.equal(catlev1.children.length, 2);
    const [alpha, catlev2] = catlev1.children;
    assert.equal(alpha.name, 'Alpha');
    assert.equal(catlev2.name, 'catlev2');
    assert.equal(catlev2.children[0].name, 'Beta');
    assert.equal(catlev2.children[0].description, 'Beta desc');
  });

  it('does not let a Category row bleed into unrelated Tag rows that follow it', () => {
    // Regression: Category used to be inherited statefully, so a direct tag
    // placed after a categorized one would incorrectly attach to that
    // category. Category is now read directly off each Tag row instead.
    const mixedRows = [
      { Namespace: 'NS' },
      { Tag: 'DirectA' },
      { Category: 'Reviews', Tag: 'InReviews' },
      { Tag: 'DirectB' },
    ];
    const tree = parseTaxonomyTree(mixedRows);
    const ns = tree.namespaces[0];
    const [directA, reviews, directB] = ns.children;
    assert.equal(directA.name, 'DirectA');
    assert.equal(directB.name, 'DirectB');
    assert.equal(reviews.name, 'Reviews');
    assert.equal(reviews.children[0].name, 'InReviews');
  });

  it('reads Description on Namespace/Category rows too, not just Tag', () => {
    const describedRows = [
      { Namespace: 'NS', Description: 'ns desc' },
      { Category: 'Cat', Tag: 'Leaf', Description: 'leaf desc' },
    ];
    const tree = parseTaxonomyTree(describedRows);
    assert.equal(tree.namespaces[0].description, 'ns desc');
    assert.equal(tree.namespaces[0].children[0].name, 'Cat');
    assert.equal(tree.namespaces[0].children[0].children[0].description, 'leaf desc');
  });

  it('treats an empty string the same as a missing key', () => {
    // serializeTaxonomyTree emits every column on every row (empty string
    // where it doesn't apply) — parsing must not treat that empty string as
    // a real value.
    const fullyKeyedRows = [
      {
        Namespace: 'NS', Category: '', Tag: '', Description: '',
      },
      {
        Namespace: '', Category: '', Tag: 'DirectTag', Description: '',
      },
    ];
    const tree = parseTaxonomyTree(fullyKeyedRows);
    assert.equal(tree.namespaces[0].children[0].name, 'DirectTag');
    assert.equal(tree.namespaces[0].children[0].children.length, 0);
  });
});

describe('flattenTaxonomyTags', () => {
  it('produces the tags plugin\'s exact path convention for every leaf', () => {
    const tree = parseTaxonomyTree(rows);
    const paths = flattenTaxonomyTags(tree).map((t) => t.path);
    assert.deepEqual(paths, [
      'Article Types:Race Recap',
      'Tag Driven:Race Recap',
      'Tag Driven:catlev1',
      'Tag Driven:catlev1/Alpha',
      'Tag Driven:catlev1/catlev2',
      'Tag Driven:catlev1/catlev2/Beta',
    ]);
  });

  it('also flattens categories themselves as selectable tags, not just their leaves', () => {
    // A category (a node with children) can be applied as a tag in its own
    // right, alongside anything nested under it.
    const tree = parseTaxonomyTree(rows);
    const tagDriven = flattenTaxonomyTags(tree).filter((t) => t.namespace === 'Tag Driven');
    const catlev1 = tagDriven.find((t) => t.tag === 'catlev1');
    assert.equal(catlev1.category, '');
    assert.equal(catlev1.path, 'Tag Driven:catlev1');

    const catlev2 = tagDriven.find((t) => t.tag === 'catlev2');
    assert.equal(catlev2.category, 'catlev1');
    assert.equal(catlev2.path, 'Tag Driven:catlev1/catlev2');
  });
});

describe('serializeTaxonomyTree', () => {
  const ALL_COLUMNS = ['Namespace', 'Category', 'Tag', 'Description'];

  it('emits all four columns on every row, matching a real spreadsheet\'s rectangular shape', () => {
    // Regression: rows used to only carry the keys relevant to that row
    // (e.g. a Tag row had no Namespace/Category key at all). AEM/DA's
    // column detection didn't reliably pick up a column that was simply
    // absent from a row's keys, so publishing silently dropped Category
    // and Tag as columns even though `columns` declared them.
    const tree = parseTaxonomyTree(rows);
    serializeTaxonomyTree(tree).forEach((row) => {
      assert.deepEqual(Object.keys(row), ALL_COLUMNS);
    });
  });

  it('round-trips a tree, reconstructing an equivalent structure', () => {
    const tree = parseTaxonomyTree(rows);
    const reparsed = parseTaxonomyTree(serializeTaxonomyTree(tree));
    assert.deepEqual(reparsed, tree);
  });

  it('round-trips a tree to the exact expected fully-keyed rows', () => {
    const tree = parseTaxonomyTree(rows);
    assert.deepEqual(serializeTaxonomyTree(tree), [
      {
        Namespace: 'Article Types', Category: '', Tag: '', Description: '',
      },
      {
        Namespace: '', Category: '', Tag: 'Race Recap', Description: 'A recap of a race',
      },
      {
        Namespace: 'Tag Driven', Category: '', Tag: '', Description: '',
      },
      {
        Namespace: '', Category: '', Tag: 'Race Recap', Description: '',
      },
      {
        Namespace: '', Category: '', Tag: 'catlev1', Description: '',
      },
      {
        Namespace: '', Category: 'catlev1', Tag: 'Alpha', Description: '',
      },
      {
        Namespace: '', Category: 'catlev1', Tag: 'catlev2', Description: '',
      },
      {
        Namespace: '', Category: 'catlev1/catlev2', Tag: 'Beta', Description: 'Beta desc',
      },
    ]);
  });

  it('represents a category node as an ordinary Tag row, not a distinct shape', () => {
    // A category is just a tag that has children — its own row (Tag: its
    // name, Category: its ancestors' path) looks exactly like a leaf tag's.
    const tree = parseTaxonomyTree(rows);
    const tagDriven = tree.namespaces.find((n) => n.name === 'Tag Driven');
    const catlev1 = tagDriven.children.find((n) => n.name === 'catlev1');
    assert.ok(catlev1.children.length > 0);

    const catlev1Row = serializeTaxonomyTree(tree).find((row) => row.Tag === 'catlev1');
    assert.deepEqual(catlev1Row, {
      Namespace: '', Category: '', Tag: 'catlev1', Description: '',
    });
  });

  it('round-trips a category description alongside its tags', () => {
    // The input still uses the old Category-only row shape (no Tag) —
    // parseTaxonomyTree keeps accepting that (Postel's law), even though
    // serializeTaxonomyTree no longer produces it.
    const describedRows = [
      { Namespace: 'NS' },
      { Category: 'Cat', Description: 'cat desc' },
      { Category: 'Cat', Tag: 'Leaf' },
    ];
    const tree = parseTaxonomyTree(describedRows);
    assert.equal(tree.namespaces[0].children[0].description, 'cat desc');
    assert.deepEqual(serializeTaxonomyTree(tree), [
      {
        Namespace: 'NS', Category: '', Tag: '', Description: '',
      },
      {
        Namespace: '', Category: '', Tag: 'Cat', Description: 'cat desc',
      },
      {
        Namespace: '', Category: 'Cat', Tag: 'Leaf', Description: '',
      },
    ]);
  });

  it('preserves order when a direct tag is interleaved between categorized tags', () => {
    const mixedRows = [
      { Namespace: 'NS' },
      { Tag: 'DirectA' },
      { Category: 'Reviews', Tag: 'InReviews' },
      { Tag: 'DirectB' },
    ];
    const tree = parseTaxonomyTree(mixedRows);
    assert.deepEqual(serializeTaxonomyTree(tree), [
      {
        Namespace: 'NS', Category: '', Tag: '', Description: '',
      },
      {
        Namespace: '', Category: '', Tag: 'DirectA', Description: '',
      },
      {
        Namespace: '', Category: '', Tag: 'Reviews', Description: '',
      },
      {
        Namespace: '', Category: 'Reviews', Tag: 'InReviews', Description: '',
      },
      {
        Namespace: '', Category: '', Tag: 'DirectB', Description: '',
      },
    ]);
  });
});

describe('buildTaxonomySheet', () => {
  it('wraps rows in AEM\'s required single-sheet envelope', () => {
    const sheet = buildTaxonomySheet([{ Namespace: 'NS' }]);
    assert.equal(sheet[':type'], 'sheet');
    assert.deepEqual(sheet.columns, ['Namespace', 'Category', 'Tag', 'Description']);
    assert.equal(sheet.total, 1);
    assert.equal(sheet.limit, 1);
    assert.equal(sheet.offset, 0);
    assert.deepEqual(sheet.data, [{ Namespace: 'NS' }]);
  });
});

describe('extra columns', () => {
  // A site-specific `label`/`url` pair alongside the core four, the way a
  // site might map each tag to a display label and a landing page.
  const extraRows = [
    {
      Namespace: 'topic', Category: '', Tag: '', Description: 'Article topics', label: '', url: '',
    },
    {
      Namespace: '', Category: '', Tag: 'savings', Description: '', label: 'Savings', url: 'https://example.com/savings/',
    },
    {
      Namespace: '', Category: 'savings', Tag: 'accounts', Description: '', label: 'Savings Accounts', url: 'https://example.com/accounts/',
    },
  ];

  it('keeps extra cells on each node and lists the extra columns on the tree', () => {
    const tree = parseTaxonomyTree(extraRows);
    assert.deepEqual(tree.extraColumns, ['label', 'url']);
    const [savings] = tree.namespaces[0].children;
    assert.deepEqual(savings.extra, { label: 'Savings', url: 'https://example.com/savings/' });
    assert.deepEqual(savings.children[0].extra, { label: 'Savings Accounts', url: 'https://example.com/accounts/' });
  });

  it('does not add extra fields to sheets that have only the core columns', () => {
    const tree = parseTaxonomyTree(rows);
    assert.equal(tree.extraColumns, undefined);
    assert.equal(tree.namespaces[0].extra, undefined);
  });

  it('round-trips extra columns unchanged', () => {
    assert.deepEqual(serializeTaxonomyTree(parseTaxonomyTree(extraRows)), extraRows);
  });

  it('keeps extra cells through a rename and a move', () => {
    const tree = parseTaxonomyTree(extraRows);
    const [savings] = tree.namespaces[0].children;
    const accounts = savings.children.pop();
    accounts.name = 'savings-accounts';
    tree.namespaces[0].children.push(accounts);

    const row = serializeTaxonomyTree(tree).find((r) => r.Tag === 'savings-accounts');
    assert.deepEqual(row, {
      Namespace: '', Category: '', Tag: 'savings-accounts', Description: '', label: 'Savings Accounts', url: 'https://example.com/accounts/',
    });
  });

  it('writes empty extra cells for nodes added in the app', () => {
    const tree = parseTaxonomyTree(extraRows);
    tree.namespaces[0].children.push({ name: 'new-tag', description: '', children: [] });
    const row = serializeTaxonomyTree(tree).at(-1);
    assert.deepEqual(row, {
      Namespace: '', Category: '', Tag: 'new-tag', Description: '', label: '', url: '',
    });
  });

  it('keeps extra cells from a Category-only row on that category', () => {
    const tree = parseTaxonomyTree([
      { Namespace: 'NS' },
      { Category: 'Cat', url: 'https://example.com/cat/' },
      { Category: 'Cat', Tag: 'Leaf' },
    ]);
    assert.deepEqual(tree.namespaces[0].children[0].extra, { url: 'https://example.com/cat/' });
  });

  it('does not let blank cells on a Category-only row overwrite existing values', () => {
    // DA rows carry every column, so a Category-only row after the category's
    // own Tag row has empty cells for anything it doesn't set.
    const tree = parseTaxonomyTree([
      {
        Namespace: 'NS', Category: '', Tag: '', Description: '', url: '',
      },
      {
        Namespace: '', Category: '', Tag: 'cat', Description: '', url: 'https://example.com/cat/',
      },
      {
        Namespace: '', Category: 'cat', Tag: '', Description: 'cat desc', url: '',
      },
    ]);
    const [cat] = tree.namespaces[0].children;
    assert.equal(cat.description, 'cat desc');
    assert.deepEqual(cat.extra, { url: 'https://example.com/cat/' });
  });

  it('lists extra columns after the core columns in the sheet envelope', () => {
    const sheet = buildTaxonomySheet(serializeTaxonomyTree(parseTaxonomyTree(extraRows)));
    assert.deepEqual(sheet.columns, ['Namespace', 'Category', 'Tag', 'Description', 'label', 'url']);
  });
});

describe('parseDaSourceUrl', () => {
  it('splits a DA source URL into org, repo and path', () => {
    assert.deepEqual(
      parseDaSourceUrl('https://admin.da.live/source/org/site/shared/taxonomy.json'),
      { org: 'org', repo: 'site', path: '/shared/taxonomy.json' },
    );
  });

  it('ignores a query string and hash', () => {
    assert.deepEqual(
      parseDaSourceUrl('https://admin.da.live/source/org/site/taxonomy.json?x=1#y'),
      { org: 'org', repo: 'site', path: '/taxonomy.json' },
    );
  });

  it('splits a Helix 6 source bus URL into org, repo and path', () => {
    assert.deepEqual(
      parseDaSourceUrl('https://api.aem.live/org/sites/site/source/shared/taxonomy.json'),
      { org: 'org', repo: 'site', path: '/shared/taxonomy.json' },
    );
  });

  it('returns null for URLs that are not DA source URLs, or not URLs', () => {
    assert.equal(parseDaSourceUrl('https://example.com/taxonomy.json'), null);
    assert.equal(parseDaSourceUrl('https://example.invalid/source/org/site/taxonomy.json'), null);
    assert.equal(parseDaSourceUrl('https://admin.da.live/source/org/site'), null);
    assert.equal(parseDaSourceUrl('/taxonomy.json'), null);
    assert.equal(parseDaSourceUrl(undefined), null);
  });
});

describe('resolveTaxonomyLocation', () => {
  it('defaults to /taxonomy.json on the current site', () => {
    assert.deepEqual(resolveTaxonomyLocation('org', 'site', ''), {
      org: 'org', repo: 'site', path: '/taxonomy.json', sourceUrl: 'https://admin.da.live/source/org/site/taxonomy.json',
    });
  });

  it('resolves a bare path on the current site', () => {
    assert.deepEqual(resolveTaxonomyLocation('org', 'site', 'docs/taxonomy.json'), {
      org: 'org', repo: 'site', path: '/docs/taxonomy.json', sourceUrl: 'https://admin.da.live/source/org/site/docs/taxonomy.json',
    });
  });

  it('targets the site named in a DA source URL, without its query string', () => {
    const url = 'https://admin.da.live/source/other/shared/taxonomy.json?x=1';
    assert.deepEqual(resolveTaxonomyLocation('org', 'site', url), {
      org: 'other', repo: 'shared', path: '/taxonomy.json', sourceUrl: url,
    });
  });

  it('rejects unsupported destinations without falling back to the default', () => {
    const invalid = [
      'https://example.invalid/taxonomy.json',
      'https://example.invalid/source/org/site/taxonomy.json',
      'http://admin.da.live/source/org/site/taxonomy.json',
      'https://admin.da.live/list/org/site',
      '//admin.da.live/source/org/site/taxonomy.json',
      '../other/taxonomy.json',
      '%2e%2e/other/taxonomy.json',
      'https://admin.da.live@example.invalid/source/org/site/taxonomy.json',
      'https://user@admin.da.live/source/org/site/taxonomy.json',
      'https:admin.da.live/source/org/site/taxonomy.json',
      'https://admin.da.live/source/%2e%2e/other/taxonomy.json',
      'https://admin.da.live/source/org/site/shared%2ftaxonomy.json',
      'http://api.aem.live/org/sites/site/source/taxonomy.json',
      'https://api.aem.live/org/site/source/taxonomy.json',
      'https://api.aem.live/org/sites/site/preview/taxonomy.json',
      'https://api.aem.live/org/sites/site/source/',
    ];
    invalid.forEach((input) => assert.equal(resolveTaxonomyLocation('org', 'site', input), null));
  });

  it('targets the site a DA source URL resolves to, not the one it names first', () => {
    const url = 'https://admin.da.live/source/a/b/../../other/shared/taxonomy.json';
    assert.deepEqual(resolveTaxonomyLocation('org', 'site', url), {
      org: 'other', repo: 'shared', path: '/taxonomy.json', sourceUrl: 'https://admin.da.live/source/other/shared/taxonomy.json',
    });
  });

  it('uses the source bus for the default and bare paths on a Helix 6 site', () => {
    assert.deepEqual(resolveTaxonomyLocation('org', 'site', '', true), {
      org: 'org', repo: 'site', path: '/taxonomy.json', sourceUrl: 'https://api.aem.live/org/sites/site/source/taxonomy.json',
    });
    assert.deepEqual(resolveTaxonomyLocation('org', 'site', 'docs/taxonomy.json', true), {
      org: 'org', repo: 'site', path: '/docs/taxonomy.json', sourceUrl: 'https://api.aem.live/org/sites/site/source/docs/taxonomy.json',
    });
  });

  it('targets the site named in a source bus URL', () => {
    const url = 'https://api.aem.live/other/sites/shared/source/taxonomy.json';
    assert.deepEqual(resolveTaxonomyLocation('org', 'site', url), {
      org: 'other', repo: 'shared', path: '/taxonomy.json', sourceUrl: url,
    });
  });

  it('rejects an org or site that is not a single path segment', () => {
    assert.equal(resolveTaxonomyLocation('org/sub', 'site', ''), null);
    assert.equal(resolveTaxonomyLocation('org', 'site?x=1', ''), null);
    assert.equal(resolveTaxonomyLocation('org', '', ''), null);
  });
});

describe('invalidLocationMessage', () => {
  it('points at the taxonomy path when the org and site are valid', () => {
    assert.equal(invalidLocationMessage('org', 'site'), INVALID_TAXONOMY_LOCATION);
  });

  it('points at the org and site when they are the problem', () => {
    assert.equal(invalidLocationMessage('org/sub', 'site'), INVALID_SITE);
    assert.equal(invalidLocationMessage('org', ''), INVALID_SITE);
  });
});

describe('fetchTaxonomySheet', () => {
  it('does not call the authenticated client for a non-DA source', async () => {
    const daFetch = () => {
      assert.fail('should not call the authenticated client for an unsupported destination');
    };
    assert.deepEqual(await fetchTaxonomySheet(daFetch, 'https://example.invalid/taxonomy.json'), {
      ok: false, status: 400, sheet: null,
    });
  });

  it('loads a valid DA source without following redirects', async () => {
    const url = 'https://admin.da.live/source/org/site/taxonomy.json';
    const sheet = { data: [] };
    const daFetch = async (target, opts) => {
      assert.equal(target, url);
      assert.equal(opts.redirect, 'error');
      return Response.json(sheet);
    };
    assert.deepEqual(await fetchTaxonomySheet(daFetch, url), { ok: true, status: 200, sheet });
  });
});

describe('saveTaxonomySheet', () => {
  it('does not call the authenticated client for a non-DA source', async () => {
    const daFetch = () => {
      assert.fail('should not call the authenticated client for an unsupported destination');
    };
    assert.deepEqual(await saveTaxonomySheet(daFetch, 'https://example.invalid/taxonomy.json', { data: [] }), {
      success: false, status: 400,
    });
  });

  it('saves to the URL it checked, without following redirects', async () => {
    const sheet = { data: [{ Namespace: 'Topics' }] };
    const daFetch = async (target, opts) => {
      assert.equal(target, 'https://admin.da.live/source/other/shared/taxonomy.json');
      assert.equal(opts.method, 'PUT');
      assert.equal(opts.redirect, 'error');
      assert.equal(await opts.body.get('data').text(), JSON.stringify(sheet));
      return new Response(null, { status: 201 });
    };
    const url = 'https://admin.da.live/source/a/b/../../other/shared/taxonomy.json#x';
    assert.deepEqual(await saveTaxonomySheet(daFetch, url, sheet), { success: true, status: 201 });
  });

  it('saves to the source bus as plain JSON', async () => {
    const sheet = { data: [{ Namespace: 'Topics' }] };
    const daFetch = async (target, opts) => {
      assert.equal(target, 'https://api.aem.live/org/sites/site/source/taxonomy.json');
      assert.equal(opts.method, 'PUT');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.headers['Content-Type'], 'application/json');
      assert.equal(opts.body, JSON.stringify(sheet));
      return new Response(null, { status: 201 });
    };
    const url = 'https://api.aem.live/org/sites/site/source/taxonomy.json';
    assert.deepEqual(await saveTaxonomySheet(daFetch, url, sheet), { success: true, status: 201 });
  });
});

describe('taxonomyAdminUrl', () => {
  it('previews and publishes a DA source on admin.hlx.page', () => {
    const location = resolveTaxonomyLocation('org', 'site', 'docs/taxonomy.json');
    assert.equal(taxonomyAdminUrl('preview', location), 'https://admin.hlx.page/preview/org/site/main/docs/taxonomy.json');
    assert.equal(taxonomyAdminUrl('live', location), 'https://admin.hlx.page/live/org/site/main/docs/taxonomy.json');
  });

  it('previews and publishes a source bus taxonomy on api.aem.live', () => {
    const location = resolveTaxonomyLocation('org', 'site', 'docs/taxonomy.json', true);
    assert.equal(taxonomyAdminUrl('preview', location), 'https://api.aem.live/org/sites/site/preview/docs/taxonomy.json');
    assert.equal(taxonomyAdminUrl('live', location), 'https://api.aem.live/org/sites/site/live/docs/taxonomy.json');
  });
});
