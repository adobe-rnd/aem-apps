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
import test from 'node:test';
import assert from 'node:assert/strict';
import { blockName, translationRules } from '../../../../../../tools/apps/sc-studio/core/model/translation-rules.js';

const IMAGE = 'https://headless.adobe.net/schemas/shared/image/versions/1.1.0';
const rulesOf = (rows) => Object.fromEntries([...new Set(rows.map((r) => r.block))]
  .map((b) => [b, rows.filter((r) => r.block === b).map((r) => r.rule)]));

test('blockName: as the SDK names a block', () => {
  assert.equal(blockName('heroImage'), 'heroimage');
  assert.equal(blockName('Call to action'), 'call-to-action');
  assert.equal(blockName('metadata'), 'x-metadata');
});

test('translationRules: metadata, field names and non-text fields are not translated', () => {
  const schema = {
    type: 'object',
    properties: {
      headline: { type: 'string' },
      layout: { type: 'string', enum: ['featured', 'card'] },
      alert: { type: 'string', 'x-reference': { schemas: ['alert'] } },
      starts: { type: 'string', format: 'date' },
      url: { type: 'string', pattern: '^https://' },
      perks: { type: 'array', items: { type: 'string' } },
      image: { $ref: IMAGE },
      cta: { type: 'object', properties: { label: { type: 'string' }, href: { type: 'string', format: 'uri' } } },
      sections: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['a'] }, text: { type: 'string' } } } },
    },
  };
  assert.deepEqual(rulesOf(translationRules('offer', schema)), {
    'da-form': ['do not translate'],
    offer: ['dnt col 1', 'dnt col 2 if col 1 equals "layout", "alert", "starts", "url", "image", "cta", "sections"'],
    image: ['dnt col 1', 'dnt col 2 if col 1 equals "src"'],
    cta: ['dnt col 1', 'dnt col 2 if col 1 equals "href"'],
    sections: ['dnt col 1', 'dnt col 2 if col 1 equals "kind"'],
  });
});

test('translationRules: when the model marks fields x-translatable, only those translate', () => {
  const schema = {
    type: 'object',
    properties: {
      headline: { type: 'string', 'x-translatable': true },
      code: { type: 'string' },
      image: { $ref: IMAGE },
    },
  };
  const rules = rulesOf(translationRules('promo', schema));
  assert.deepEqual(rules.promo, ['dnt col 1', 'dnt col 2 if col 1 equals "code", "image"']);
  assert.deepEqual(rules.image, ['dnt col 1', 'dnt col 2 if col 1 equals "src", "alt"']);
});

test('translationRules: components in $defs are followed, and one inside itself stops', () => {
  const schema = {
    type: 'object',
    properties: { author: { $ref: '#/$defs/Person' } },
    $defs: {
      Person: {
        type: 'object',
        properties: { name: { type: 'string' }, role: { type: 'string', enum: ['x'] }, mentor: { $ref: '#/$defs/Person' } },
      },
    },
  };
  const rules = rulesOf(translationRules('post', schema));
  assert.deepEqual(rules.post, ['dnt col 1', 'dnt col 2 if col 1 equals "author"']);
  assert.deepEqual(rules.author, ['dnt col 1', 'dnt col 2 if col 1 equals "role", "mentor"']);
});

test('translationRules: a model with only text fields marks only the field names', () => {
  assert.deepEqual(translationRules('note', { type: 'object', properties: { body: { type: 'string' } } }), [
    { block: 'da-form', rule: 'do not translate' },
    { block: 'note', rule: 'dnt col 1' },
  ]);
});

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

test('translatableTexts: the title, then each text value in the model\'s order', async () => {
  const { translatableTexts } = await import('../../../../../../tools/apps/sc-studio/core/model/translation-rules.js');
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

test('translatableTexts: x-translatable limits it to marked fields; a key with / is escaped', async () => {
  const { translatableTexts } = await import('../../../../../../tools/apps/sc-studio/core/model/translation-rules.js');
  const schema = {
    type: 'object',
    properties: { 'a/b': { type: 'string', 'x-translatable': true }, code: { type: 'string' }, image: { $ref: IMAGE } },
  };
  const doc = { metadata: { title: 'T' }, data: { 'a/b': 'Hi', code: 'X1', image: { alt: 'Alt' } } };
  assert.deepEqual(translatableTexts(doc, schema).map((t) => t.pointer), ['/metadata/title', '/data/a~1b']);
});

test('withTranslations: puts each text back at its pointer, leaving the record unchanged', async () => {
  const { translatableTexts, withTranslations } = await import('../../../../../../tools/apps/sc-studio/core/model/translation-rules.js');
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

test('translatableTexts and translationRules: tags, references and asset URLs are not text', async () => {
  const { translatableTexts } = await import('../../../../../../tools/apps/sc-studio/core/model/translation-rules.js');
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
  assert.deepEqual(rulesOf(translationRules('page', schema)).page, ['dnt col 1', 'dnt col 2 if col 1 equals "areas", "related", "hero", "link"']);
});

test('translationRules: a key a rule can\'t name keeps the block\'s whole value column', () => {
  const schema = { type: 'object', properties: { title: { type: 'string' }, 'start date': { type: 'string', format: 'date' } } };
  assert.deepEqual(rulesOf(translationRules('event', schema)).event, ['dnt col 1', 'dnt col 2']);
});

test('blockName: matches the blocks the SDK writes', async () => {
  const { createEngine, convertJsonToHtml } = await import('../../../../../../tools/deps/da-sc-sdk/dist/index.js');
  const keys = ['heroImage', 'Call to action', 'metadata'];
  const schema = {
    type: 'object',
    properties: Object.fromEntries(keys.map((k) => [k, { type: 'object', properties: { a: { type: 'string' } } }])),
  };
  const data = Object.fromEntries(keys.map((k) => [k, { a: 'x' }]));
  const st = createEngine({ schema, document: { metadata: { schemaName: 'page' }, data }, onChange() {} }).getState();
  const { html } = convertJsonToHtml({ json: st.document, model: st.model });
  keys.forEach((k) => assert.match(html, new RegExp(`class="${blockName(k)}[ "]`), k));
});
