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
  normalizePath,
  parseSheetRef,
  matchesPath,
  resolveSheetRules,
} from '../../../../tools/localization-core/translate/dnt/sheet-rules.js';

describe('sheetRules normalizePath', () => {
  it('adds a leading slash', () => {
    assert.equal(normalizePath('products/prices'), '/products/prices');
  });

  it('strips .json and .html extensions', () => {
    assert.equal(normalizePath('/products/prices.json'), '/products/prices');
    assert.equal(normalizePath('/products/prices.html'), '/products/prices');
  });

  it('strips trailing slashes and surrounding whitespace', () => {
    assert.equal(normalizePath('  /products/prices//  '), '/products/prices');
  });

  it('keeps other extensions', () => {
    assert.equal(normalizePath('/products/prices.csv'), '/products/prices.csv');
  });
});

describe('sheetRules parseSheetRef', () => {
  it('returns a bare tab name unchanged', () => {
    assert.deepEqual(parseSheetRef('data'), { sheet: 'data' });
    assert.deepEqual(parseSheetRef('*'), { sheet: '*' });
  });

  it('passes non-string values through as the sheet', () => {
    assert.deepEqual(parseSheetRef(undefined), { sheet: undefined });
    assert.deepEqual(parseSheetRef(5), { sheet: 5 });
  });

  it('splits /path:tab', () => {
    assert.deepEqual(parseSheetRef('/products/prices:data'), { path: '/products/prices', sheet: 'data' });
  });

  it('treats /path as all tabs', () => {
    assert.deepEqual(parseSheetRef('/products/prices'), { path: '/products/prices', sheet: '*' });
  });

  it('treats an empty tab after the colon as all tabs', () => {
    assert.deepEqual(parseSheetRef('/products/prices:'), { path: '/products/prices', sheet: '*' });
    assert.deepEqual(parseSheetRef('/products/prices:  '), { path: '/products/prices', sheet: '*' });
  });

  it('splits at the last colon', () => {
    assert.deepEqual(parseSheetRef('/a:b/c:data'), { path: '/a:b/c', sheet: 'data' });
  });

  it('trims whitespace and normalizes the path', () => {
    assert.deepEqual(parseSheetRef('  /products/prices.json : data '), { path: '/products/prices', sheet: 'data' });
  });
});

describe('sheetRules matchesPath', () => {
  it('returns false when no document path is supplied', () => {
    assert.equal(matchesPath('/products/prices'), false);
    assert.equal(matchesPath('/products/prices', ''), false);
  });

  it('matches regardless of extension, leading slash, or trailing slash', () => {
    assert.equal(matchesPath('/products/prices', '/products/prices.json'), true);
    assert.equal(matchesPath('/products/prices', '/products/prices.html'), true);
    assert.equal(matchesPath('/products/prices', 'products/prices'), true);
  });

  it('is anchored', () => {
    assert.equal(matchesPath('/products/prices', '/products/prices-old.json'), false);
    assert.equal(matchesPath('/products/prices', '/en/products/prices.json'), false);
  });

  it('is case sensitive', () => {
    assert.equal(matchesPath('/products/prices', '/Products/Prices.json'), false);
  });

  it('expands * to any characters, including slashes', () => {
    assert.equal(matchesPath('/products/*', '/products/a/b.json'), true);
    assert.equal(matchesPath('/*/prices', '/products/prices.json'), true);
    assert.equal(matchesPath('/products/*', '/other/a.json'), false);
  });

  it('treats regex characters in the rule literally', () => {
    assert.equal(matchesPath('/a.b', '/aXb.json'), false);
    assert.equal(matchesPath('/a.b', '/a.b.json'), true);
    assert.equal(matchesPath('/a+b(1)', '/a+b(1).json'), true);
    assert.equal(matchesPath('/a+b(1)', '/aab(1).json'), false);
    assert.equal(matchesPath('/[x]', '/x.json'), false);
  });
});

describe('sheetRules resolveSheetRules', () => {
  const base = {
    dntSheets: ['global-tab'],
    dntSheetToColumns: new Map([['data', ['sku']]]),
    dntUniversalColumns: ['id'],
    dntPathRules: [],
  };

  it('returns empty rules for an undefined config', () => {
    assert.deepEqual(resolveSheetRules({ path: '/a' }), {
      sheets: [],
      sheetToColumns: new Map(),
      universalColumns: [],
      allSheets: false,
    });
  });

  it('returns the global rules when no path rule matches', () => {
    const config = { ...base, dntPathRules: [{ path: '/other', sheet: '*', columns: '*' }] };
    const result = resolveSheetRules({ dntConfig: config, path: '/a.json' });
    assert.deepEqual(result.sheets, ['global-tab']);
    assert.deepEqual(result.sheetToColumns, new Map([['data', ['sku']]]));
    assert.deepEqual(result.universalColumns, ['id']);
    assert.equal(result.allSheets, false);
  });

  it('does not mutate the parsed config', () => {
    const config = {
      ...base,
      dntPathRules: [{ path: '/a', sheet: 'data', columns: ['title'] }],
    };
    resolveSheetRules({ dntConfig: config, path: '/a.json' });
    assert.deepEqual(config.dntSheetToColumns.get('data'), ['sku']);
    assert.deepEqual(config.dntSheets, ['global-tab']);
  });

  it('sets allSheets for a path rule with all tabs and all columns', () => {
    const config = { ...base, dntPathRules: [{ path: '/a', sheet: '*', columns: '*' }] };
    assert.equal(resolveSheetRules({ dntConfig: config, path: '/a.json' }).allSheets, true);
  });

  it('sets allSheets for a bare * tab with all columns', () => {
    const config = { ...base, dntSheets: ['*'] };
    assert.equal(resolveSheetRules({ dntConfig: config }).allSheets, true);
  });

  it('adds a named tab for a path rule with all columns', () => {
    const config = { ...base, dntPathRules: [{ path: '/a', sheet: 'other', columns: '*' }] };
    assert.deepEqual(resolveSheetRules({ dntConfig: config, path: '/a.json' }).sheets, ['global-tab', 'other']);
  });

  it('adds universal columns for a path rule with a column list on all tabs', () => {
    const config = { ...base, dntPathRules: [{ path: '/a', sheet: '*', columns: ['name'] }] };
    assert.deepEqual(resolveSheetRules({ dntConfig: config, path: '/a.json' }).universalColumns, ['id', 'name']);
  });

  it('appends path columns to an existing global entry for the same tab', () => {
    const config = { ...base, dntPathRules: [{ path: '/a', sheet: 'data', columns: ['title'] }] };
    assert.deepEqual(resolveSheetRules({ dntConfig: config, path: '/a.json' }).sheetToColumns.get('data'), ['sku', 'title']);
  });

  it('combines several path rules that match one document', () => {
    const config = {
      ...base,
      dntPathRules: [
        { path: '/a', sheet: 'data', columns: ['title'] },
        { path: '/*', sheet: 'data', columns: ['desc'] },
        { path: '/b', sheet: 'data', columns: ['nope'] },
      ],
    };
    assert.deepEqual(resolveSheetRules({ dntConfig: config, path: '/a.json' }).sheetToColumns.get('data'), ['sku', 'title', 'desc']);
  });

  it('tolerates a config without dntPathRules', () => {
    const rest = { ...base, dntPathRules: undefined };
    assert.deepEqual(resolveSheetRules({ dntConfig: rest, path: '/a.json' }).sheets, ['global-tab']);
  });

  it('maps path rules for the single tab name to default', () => {
    const config = {
      ...base,
      dntPathRules: [
        { path: '/a', sheet: 'data', columns: ['title'] },
        { path: '/a', sheet: 'data', columns: '*' },
      ],
    };
    const result = resolveSheetRules({ dntConfig: config, path: '/a.json', singleTabName: 'data' });
    assert.deepEqual(result.sheetToColumns.get('default'), ['title']);
    assert.deepEqual(result.sheets, ['global-tab', 'default']);
  });

  it('leaves global rules for the single tab name unchanged', () => {
    const result = resolveSheetRules({ dntConfig: base, path: '/a.json', singleTabName: 'data' });
    assert.deepEqual(result.sheetToColumns, new Map([['data', ['sku']]]));
  });
});
