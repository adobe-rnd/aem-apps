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
import { expect } from '../../expect.js';
import {
  deriveKey,
  deriveSchemaName,
  deriveDefName,
  normalizeSchemaName,
  validateSchemaName,
  validateDefName,
} from '../../../../../../tools/apps/schema-editor/core/model/keys.js';

describe('schema model keys', () => {
  it('derives camelCase keys from titles', () => {
    expect(deriveKey('Publish date')).to.equal('publishDate');
    expect(deriveKey('URL')).to.equal('url');
    expect(deriveKey('H1 title')).to.equal('h1Title');
    expect(deriveKey('Café crème')).to.equal('cafeCreme');
  });

  it('handles leading digits, empty titles and duplicate keys', () => {
    expect(deriveKey('2nd line')).to.equal('field2ndLine');
    expect(deriveKey('  !! ')).to.equal('field');
    expect(deriveKey('Title', ['title', 'title2'])).to.equal('title3');
    expect(deriveKey('Metadata')).to.equal('metadataField');
  });

  it('derives schema and component names', () => {
    expect(deriveSchemaName('Product Page')).to.equal('product-page');
    expect(deriveSchemaName('Product Page', ['product-page'])).to.equal('product-page-2');
    expect(deriveSchemaName('')).to.equal('schema');
    expect(deriveDefName('contact person')).to.equal('ContactPerson');
    expect(deriveDefName('Contact', ['Contact'])).to.equal('Contact2');
  });

  it('normalizes typed schema names into valid ones', () => {
    expect(normalizeSchemaName('My Schema_v2')).to.equal('my-schema-v2');
    expect(normalizeSchemaName('Été 2024!')).to.equal('ete-2024');
    expect(normalizeSchemaName('2024 report')).to.equal('report');
    expect(normalizeSchemaName('-draft-')).to.equal('draft-');
    expect(normalizeSchemaName('!!')).to.equal('');
  });

  it('validates names', () => {
    expect(validateSchemaName('product-page')).to.equal(null);
    expect(validateSchemaName('Product')).to.be.a('string');
    expect(validateSchemaName('page', ['page'])).to.contain('already');
    expect(validateDefName('a/b')).to.be.a('string');
    expect(validateDefName('')).to.be.a('string');
    expect(validateDefName('Contact', ['Contact'])).to.contain('already');
  });
});
