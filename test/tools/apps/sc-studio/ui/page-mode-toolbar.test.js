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
// Page mode sends from its own toolbar (#publish-btn). The record panel it shows beside the page
// reuses record mode's toolbar (<sc-form-toolbar>), which in page mode (`compact`) must not draw
// its Send or its "···" menu, or page mode shows two Send buttons. These checks read the
// sources; no browser needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../../../../tools/apps/sc-studio/sc-studio.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../../../../tools/apps/sc-studio/sc-studio.css', import.meta.url), 'utf8');
const toolbar = readFileSync(new URL('../../../../../tools/apps/sc-studio/ui/form/form-toolbar.js', import.meta.url), 'utf8');
const chrome = readFileSync(new URL('../../../../../tools/apps/sc-studio/ui/page/chrome.js', import.meta.url), 'utf8');

// the record toolbar's markup: from <sc-form-toolbar id="live-toolbar"> to its closing tag
const record = html.match(/<sc-form-toolbar\b[^>]*\bid="live-toolbar"[^>]*>([\s\S]*?)<\/sc-form-toolbar>/);

test('the record toolbar slots its Send, which the compact toolbar leaves out', () => {
  assert.ok(record, 'sc-studio.html has the record toolbar (<sc-form-toolbar id="live-toolbar">)');
  assert.match(record[1], /<sc-send\b[^>]*\bslot="send"[^>]*\bid="live-send"/, 'Send is in the toolbar\'s send slot');
  assert.match(toolbar, /this\.compact \? nothing : html`<slot name="send">/, 'compact draws no send slot');
});

test('page mode makes the record toolbar compact', () => {
  assert.match(chrome, /\$\('live-toolbar'\)\.compact = true/);
});

test('the "···" menu is drawn only for a record with a model to edit, and not when compact', () => {
  assert.match(toolbar, /if \(this\.compact \|\| !this\.editHref\) return nothing/);
});

test('page mode keeps its own Send', () => {
  assert.match(html, /id="publish-btn"/);
  assert.ok(!/\.page-mode #publish-btn/.test(css));
});

test('page mode has a back link to the site\'s files, like record mode\'s header', () => {
  // the bar is <sc-canvas-header> (ui/canvas-header): its start group, in page mode
  assert.match(html, /<sc-canvas-header\b[^>]*\bid="header"/);
  const header = readFileSync(new URL('../../../../../tools/apps/sc-studio/ui/canvas-header/canvas-header.js', import.meta.url), 'utf8');
  const start = header.slice(header.indexOf('renderStart()'), header.indexOf('data-action="undo"'));
  assert.match(start, /this\.mode === 'page'[\s\S]*<a class="back"[^>]*target="_top"/, 'the back link opens before Undo, in the top window, in page mode');
});
