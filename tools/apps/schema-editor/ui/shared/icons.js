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
import { nothing } from 'da-lit';

// Semantic icon name → S2 icon file in ui/img/icons. nx2 components load icons from there by file
// name too (see `codeBase` in schema-editor.js): nx-menu the `iconFile`s it is given, nx-search
// its search and close icons. Element descriptors use the semantic names only.
const FILES = {
  text: 'text',
  textArea: 'textparagraph',
  richText: 'textsize',
  choice: 'radiobutton',
  number: 'textdecimal',
  integer: 'textnumbers',
  boolean: 'toggle',
  calendar: 'calendar',
  clock: 'clock',
  dateTime: 'clockpending',
  image: 'image',
  file: 'file',
  group: 'group',
  list: 'listbulleted',
  component: 'layers',
  add: 'add',
  moveUp: 'arrowup',
  moveDown: 'arrowdown',
  alert: 'alerttriangle',
  info: 'infocircle',
  check: 'checkmarkcircle',
  checkmark: 'checkmark',
  close: 'close',
  chevronDown: 'chevrondown',
  chevronRight: 'chevronright',
  chevronLeft: 'chevronleft',
  chevronUp: 'chevronup',
  copy: 'copy',
  delete: 'delete',
  drag: 'draghandle',
  duplicate: 'duplicate',
  edit: 'edit',
  lock: 'lock',
  more: 'more',
  panel: 'splitright',
  properties: 'properties',
  redo: 'redo',
  settings: 'settings',
  sort: 'sort',
  sortUp: 'sortup',
  sortDown: 'sortdown',
  undo: 'undo',
  code: 'code',
  ai: 'aigenerate',
  schema: 'filetext',
  unlink: 'unlink',
};

const iconUrl = (file) => new URL(`../img/icons/s2-icon-${file}-20-n.svg`, import.meta.url).href;

async function loadSvg(href) {
  try {
    const resp = await fetch(href);
    if (!resp.ok) return null;
    const doc = new DOMParser().parseFromString(await resp.text(), 'image/svg+xml');
    return doc.querySelector('svg');
  } catch {
    return null;
  }
}

const NODES = Object.fromEntries(
  (await Promise.all(
    Object.entries(FILES).map(async ([name, file]) => [name, await loadSvg(iconUrl(file))]),
  )).filter(([, svg]) => svg),
);

export function icon(name, className) {
  const svg = NODES[name];
  if (!svg) return nothing;
  const node = svg.cloneNode(true);
  node.setAttribute('aria-hidden', 'true');
  node.setAttribute('class', `icon${className ? ` ${className}` : ''}`);
  return node;
}

const SEVERITY_ICON = { error: 'alert', warning: 'alert', info: 'info' };

/** The icon of an issue's severity. */
export const severityIcon = (severity) => icon(SEVERITY_ICON[severity] ?? 'info');

/** The icon file of a semantic name, for components that take icon file names (nx-menu). */
export const iconFile = (name) => FILES[name];

/** The icon URL of a semantic name, for components that take icon URLs (nx-segmented-btn). */
export const iconHref = (name) => iconUrl(FILES[name]);
