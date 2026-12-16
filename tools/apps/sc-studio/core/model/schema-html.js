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
// A model stored as an `.html` document keeps its JSON in one `<pre><code>` block, as
// Experience Workspace's form editor and schema editor write it. Read without a DOM, as
// schema-editor's adapters/legacy/schema-html.js reads it, so it runs under node --test.

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
};
const MAX_CODE_POINT = 0x10ffff;

const decodeEntities = (text) => text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
  if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? match;
  const code = entity[1].toLowerCase() === 'x'
    ? parseInt(entity.slice(2), 16)
    : parseInt(entity.slice(1), 10);
  return Number.isNaN(code) || code > MAX_CODE_POINT ? match : String.fromCodePoint(code);
});

/** The text of the document's first `<code>` block, decoded; '' when there is none. */
// eslint-disable-next-line import/prefer-default-export
export function codeBlockText(html) {
  const match = /<code\b[^>]*>([\s\S]*?)<\/code>/i.exec(html ?? '');
  return match ? decodeEntities(match[1].replace(/<[^>]+>/g, '')) : '';
}
