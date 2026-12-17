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
  it('shows the built-in screens of the WKND schemas without a sheet', () => {
    assert.deepEqual(ids(pagesFor([], 'wknd-adventure')), ['adventures:desktop', 'adventure-card:phone']);
    assert.equal(pagesFor([], 'wknd-hero').match, 'built-in');
    assert.deepEqual(pagesFor([], 'wknd-persona'), { pages: [], match: 'none', unknown: [] });
  });

  it('lets the sheet replace a schema\'s screens and add other schemas through * rows', () => {
    const rows = [
      { schema: 'wknd-adventure', page: 'adventures', device: 'tablet' },
      { schema: 'wknd-adventure', page: 'menu' },
      { schema: '*', page: 'hero', label: 'Hero' },
    ];
    const adventure = pagesFor(rows, 'wknd-adventure');
    assert.deepEqual(ids(adventure), ['adventures:tablet']);
    assert.deepEqual(adventure.unknown, ['menu']);
    assert.deepEqual(ids(pagesFor(rows, 'wknd-trail-alert')), ['alerts:desktop']);
    assert.deepEqual(pagesFor(rows, 'roast').match, 'any');
  });

  it('answers previewSupport for WKND schemas only, and waits while the sheet loads', () => {
    const noSheet = { state: 'error', error: { reason: 'no-sheet' } };
    assert.equal(supportsSchema(noSheet, 'wknd-field-note'), true);
    assert.equal(supportsSchema(noSheet, 'roast'), false);
    assert.equal(supportsSchema({ state: 'ready', rows: [{ schema: 'roast', page: 'hero' }] }, 'roast'), true);
    assert.equal(supportsSchema({ state: 'loading' }, 'wknd-hero'), undefined);
  });

  it('keeps the bar quiet for built-in screens and names a schema it cannot show', () => {
    const builtIn = { state: 'error', error: { reason: 'no-sheet' }, match: 'built-in' };
    assert.equal(configNoteFor({ config: builtIn, schemaName: 'wknd-hero' }), null);
    assert.equal(configNoteFor({ config: { state: 'ready', match: 'none' }, schemaName: 'roast' }).text, 'No WKND screens for roast');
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

  it('says when the record is not a WKND record', () => {
    const roast = { metadata: { schemaName: 'roast' }, data: { name: 'Decaf' } };
    const guidance = guidanceFor({ status: 'live', record: roast, unsupported: true });
    assert.equal(guidance.title, 'Not a WKND record');
    assert.match(guidance.body, /roast schema/);
  });
});
