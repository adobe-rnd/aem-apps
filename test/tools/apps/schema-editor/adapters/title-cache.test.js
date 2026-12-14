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
import { expect } from '../expect.js';
import { createTitleCache } from '../../../../../tools/apps/schema-editor/adapters/title-cache.js';

const memoryStorage = () => {
  const items = new Map();
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: (key) => { items.delete(key); },
    key: (index) => [...items.keys()][index] ?? null,
    get length() { return items.size; },
  };
};

const PERSON = {
  org: 'acme', site: 'web', name: 'person', lastModified: 100,
};

describe('createTitleCache', () => {
  it('gives a title back for the same schema version only', () => {
    const storage = memoryStorage();
    const cache = createTitleCache(() => storage);
    cache.set(PERSON, 'Person');
    expect(cache.get(PERSON)).to.equal('Person');
    expect(cache.get({ ...PERSON, lastModified: 200 })).to.equal(undefined);
    expect(cache.get({ ...PERSON, site: 'other' })).to.equal(undefined);
    expect(createTitleCache(() => storage).get(PERSON)).to.equal('Person');
  });

  it('caches nothing without a version', () => {
    const cache = createTitleCache(memoryStorage);
    const storage = memoryStorage();
    const versionless = createTitleCache(() => storage);
    versionless.set({ ...PERSON, lastModified: undefined }, 'Person');
    expect(versionless.get({ ...PERSON, lastModified: undefined })).to.equal(undefined);
    expect(cache.get(PERSON)).to.equal(undefined);
  });

  it("forgets a site's titles of schemas it no longer lists, and nothing else", () => {
    const storage = memoryStorage();
    storage.setItem('other', 'kept');
    const cache = createTitleCache(() => storage);
    const place = { ...PERSON, name: 'place' };
    const elsewhere = { ...PERSON, site: 'web2' };
    [PERSON, place, elsewhere].forEach((item) => cache.set(item, item.name));
    cache.keepOnly({ org: 'acme', site: 'web' }, ['person']);
    expect([PERSON, place, elsewhere].map((item) => cache.get(item)))
      .to.deep.equal(['person', undefined, 'person']);
    expect(storage.getItem('other')).to.equal('kept');
    createTitleCache(() => { throw new Error('SecurityError'); }).keepOnly(PERSON, []);
  });

  it('works without storage, or with storage that throws or holds bad data', () => {
    const blocked = createTitleCache(() => { throw new Error('SecurityError'); });
    blocked.set(PERSON, 'Person');
    expect(blocked.get(PERSON)).to.equal(undefined);

    const full = createTitleCache(() => ({
      getItem: () => '{not json',
      setItem: () => { throw new Error('QuotaExceededError'); },
    }));
    full.set(PERSON, 'Person');
    expect(full.get(PERSON)).to.equal(undefined);
  });
});
