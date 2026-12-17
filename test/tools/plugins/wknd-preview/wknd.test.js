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
import { pagesFor, supportsSchema } from '../../../../tools/plugins/wknd-preview/content/config.js';
import {
  contentBase, imageOf, isShowable, paragraphs, toView,
} from '../../../../tools/plugins/wknd-preview/content/record.js';
import { configNoteFor, guidanceFor } from '../../../../tools/plugins/wknd-preview/ui/guidance.js';

const ids = ({ pages }) => pages.map((p) => `${p.page}:${p.device}`);

describe('wknd preview screens', () => {
  const rows = [
    { schema: 'wknd-adventure', page: 'adventures' },
    { schema: 'wknd-adventure', page: 'adventure-card', device: 'phone' },
    { schema: 'wknd-adventure', page: 'menu' },
    { schema: '*', page: 'hero', label: 'Hero' },
  ];

  it('shows nothing without sheet rows: the app knows no schemas itself', () => {
    assert.deepEqual(pagesFor([], 'wknd-adventure'), { pages: [], match: 'none', unknown: [] });
  });

  it('takes a schema\'s rows first, then * rows, and names screens it cannot render', () => {
    const adventure = pagesFor(rows, 'wknd-adventure');
    assert.deepEqual(ids(adventure), ['adventures:desktop', 'adventure-card:phone']);
    assert.equal(adventure.match, 'schema');
    assert.deepEqual(adventure.unknown, ['menu']);
    assert.deepEqual(ids(pagesFor(rows, 'roast')), ['hero:desktop']);
    assert.equal(pagesFor(rows, 'roast').match, 'any');
  });

  it('answers previewSupport from the sheet only, and waits while it loads', () => {
    const only = [{ schema: 'wknd-adventure', page: 'adventures' }];
    assert.equal(supportsSchema({ state: 'ready', rows: only }, 'wknd-adventure'), true);
    assert.equal(supportsSchema({ state: 'ready', rows: only }, 'wknd-hero'), false);
    assert.equal(supportsSchema({ state: 'error', error: { reason: 'no-sheet' } }, 'wknd-adventure'), false);
    assert.equal(supportsSchema({ state: 'loading' }, 'wknd-hero'), undefined);
  });

  it('says in the bar when the sheet is missing or has no row for the schema', () => {
    const noSheet = { state: 'error', error: { reason: 'no-sheet' }, match: 'none' };
    assert.equal(configNoteFor({ config: noSheet }).text, 'No wknd-preview sheet in the site config');
    assert.equal(configNoteFor({ config: { state: 'ready', match: 'none' }, schemaName: 'roast' }).text, 'No WKND screens for roast');
    assert.equal(configNoteFor({ config: { state: 'ready', match: 'schema', unknown: [] } }), null);
    assert.equal(configNoteFor({ config: { state: 'loading' } }).tone, 'wait');
  });
});

describe('wknd record mapping', () => {
  const base = contentBase({ org: 'exp-workspace', site: 'frescopa6' });

  it('maps an adventure, resolving uploaded images against the site', () => {
    const view = toView('adventure', {
      pretitle: ' Surf · 7 days ',
      headline: 'Find your line',
      detail: 'Warm water.\nDawn sessions.\n\nRainforest <b>afternoons</b>.',
      callToAction: 'Book a spot',
      ctaUrl: 'data:text/html,hi',
      image: { src: './media_abc123.jpg', alt: 'Surfer' },
      layout: 'featured',
      alert: '/forms/alerts/leave-no-trace',
    }, base);
    assert.equal(view.pretitle, 'Surf · 7 days');
    assert.deepEqual(view.detail, [['Warm water.', 'Dawn sessions.'], ['Rainforest <b>afternoons</b>.']]);
    assert.equal(view.ctaUrl, '');
    assert.equal(view.image, 'https://main--frescopa6--exp-workspace.aem.page/media_abc123.jpg');
    assert.equal(view.imageAlt, 'Surfer');
    assert.equal(view.featured, true);
    assert.equal(view.alert, 'Leave no trace');
  });

  it('reads older URL images with imageAlt, and drops non-https ones', () => {
    assert.deepEqual(imageOf('http://example.com/a.jpg'), { src: '', alt: '' });
    const view = toView('note', { headline: 'Wind', image: 'https://example.com/a.jpg', imageAlt: 'Peaks' });
    assert.equal(view.image, 'https://example.com/a.jpg');
    assert.equal(view.imageAlt, 'Peaks');
  });

  it('tolerates mid-edit data and shows a screen once its main field is filled in', () => {
    assert.equal(isShowable('hero', toView('hero', null)), false);
    assert.equal(isShowable('alert', toView('alert', { title: 'Permit' })), true);
    assert.deepEqual(paragraphs(42), []);
  });
});

describe('wknd guidance', () => {
  const record = { metadata: { schemaName: 'wknd-adventure' }, data: {} };

  it('asks for the field the screen needs', () => {
    const page = { page: 'adventures', label: 'Adventures section', device: 'desktop' };
    const guidance = guidanceFor({ status: 'live', record, page });
    assert.equal(guidance.title, 'Add a headline to show the adventures section');
  });

  it('asks for the sheet, or a row, when the schema has no screen', () => {
    const roast = { metadata: { schemaName: 'roast' }, data: { name: 'Decaf' } };
    const noSheet = guidanceFor({
      status: 'live', record: roast, config: { state: 'error', error: { reason: 'no-sheet' } },
    });
    assert.equal(noSheet.title, 'Add a wknd-preview sheet');
    assert.match(noSheet.steps.join(' '), /roast \| adventures/);
    const noRow = guidanceFor({ status: 'live', record: roast, config: { state: 'ready' } });
    assert.equal(noRow.title, 'No WKND screen for roast');
    const loading = guidanceFor({ status: 'live', record: roast, config: { state: 'loading' } });
    assert.equal(loading.tone, 'wait');
  });
});
