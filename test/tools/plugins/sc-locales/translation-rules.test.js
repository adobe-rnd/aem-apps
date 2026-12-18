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
// Ported from SC Studio (AEMXSC/sc-studio test/core/model), by Courtney Remekie.
import test from 'node:test';
import assert from 'node:assert/strict';
import { translatableTexts, withTranslations } from '../../../../tools/plugins/sc-locales/core/translation-rules.js';

const IMAGE = 'https://headless.adobe.net/schemas/shared/image/versions/1.1.0';

const OFFER = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    body: { type: 'string', 'x-semantic-type': 'rich-text' },
    layout: { type: 'string', enum: ['featured', 'card'] },
    url: { type: 'string', pattern: '^https://' },
    perks: { type: 'array', items: { type: 'string' } },
    image: { $ref: IMAGE },
    cta: { type: 'object', properties: { label: { type: 'string' }, href: { type: 'string', format: 'uri' } } },
    sections: { type: 'array', items: { $ref: '#/$defs/Section' } },
  },
  $defs: { Section: { type: 'object', properties: { kind: { type: 'string', enum: ['a'] }, text: { type: 'string' } } } },
};
const RECORD = {
  metadata: { schemaName: 'offer', title: 'Spring offer' },
  data: {
    headline: 'Spring sale',
    body: '<p>Save <strong>20%</strong></p>',
    layout: 'card',
    url: 'https://x.test',
    perks: ['Breakfast', ''],
    image: { src: 'https://x.test/a.jpg', alt: 'A suite' },
    cta: { label: 'Book now', href: 'https://x.test/book' },
    sections: [{ kind: 'a', text: 'First' }],
  },
};

test('translatableTexts: the title, then each text value in the model\'s order', () => {
  assert.deepEqual(translatableTexts(RECORD, OFFER), [
    { pointer: '/metadata/title', text: 'Spring offer', rich: false },
    { pointer: '/data/headline', text: 'Spring sale', rich: false },
    { pointer: '/data/body', text: '<p>Save <strong>20%</strong></p>', rich: true },
    { pointer: '/data/perks/0', text: 'Breakfast', rich: false },
    { pointer: '/data/image/alt', text: 'A suite', rich: false },
    { pointer: '/data/cta/label', text: 'Book now', rich: false },
    { pointer: '/data/sections/0/text', text: 'First', rich: false },
  ]);
});

test('translatableTexts: x-translatable limits it to marked fields; a key with / is escaped', () => {
  const schema = {
    type: 'object',
    properties: { 'a/b': { type: 'string', 'x-translatable': true }, code: { type: 'string' }, image: { $ref: IMAGE } },
  };
  const doc = { metadata: { title: 'T' }, data: { 'a/b': 'Hi', code: 'X1', image: { alt: 'Alt' } } };
  assert.deepEqual(translatableTexts(doc, schema).map((t) => t.pointer), ['/metadata/title', '/data/a~1b']);
});

test('withTranslations: puts each text back at its pointer, leaving the record unchanged', () => {
  const before = structuredClone(RECORD);
  const texts = translatableTexts(RECORD, OFFER).map((t) => ({ ...t, text: `fr:${t.text}` }));
  const fr = withTranslations(RECORD, texts);
  assert.deepEqual(RECORD, before);
  assert.equal(fr.metadata.title, 'fr:Spring offer');
  assert.deepEqual(fr.data.perks, ['fr:Breakfast', '']);
  assert.deepEqual(fr.data.image, { src: 'https://x.test/a.jpg', alt: 'fr:A suite' });
  assert.deepEqual(fr.data.sections, [{ kind: 'a', text: 'fr:First' }]);
  assert.equal(fr.data.layout, 'card');
  assert.deepEqual(fr.data.cta, { label: 'fr:Book now', href: 'https://x.test/book' });
  assert.equal(withTranslations({ data: { 'a/b': 'x' } }, [{ pointer: '/data/a~1b', text: 'y' }]).data['a/b'], 'y');
});

test('translatableTexts: tags, references and asset URLs are not text', () => {
  const schema = {
    type: 'object',
    properties: {
      headline: { type: 'string' },
      areas: { type: 'array', 'x-taxonomy': { category: 'areas' }, items: { type: 'string' } },
      related: { type: 'array', 'x-reference': { schemas: ['offer'] }, items: { type: 'string' } },
      hero: { type: 'string', 'x-semantic-type': 'asset' },
      link: { type: 'string', 'x-semantic-type': 'reference' },
    },
  };
  const doc = {
    data: {
      headline: 'Hi', areas: ['surf'], related: ['/en/offers/a'], hero: 'https://x.test/a.jpg', link: '/en/b',
    },
  };
  assert.deepEqual(translatableTexts(doc, schema).map((t) => t.pointer), ['/data/headline']);
});
