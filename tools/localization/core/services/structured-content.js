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
import {
  readBlocks, readMetadata, hasRules, applyRules,
} from '../structure/extract.js';

// The same build the DA form editor uses, so documents round-trip in the editor.
export const SDK_URL = 'https://da.live/deps/da-sc-sdk/dist/index.js';

const browserParseHtml = (text) => new DOMParser().parseFromString(text, 'text/html');
const importUrl = (url) => import(url);

const wanted = (only, name) => only.includes('*') || only.includes(name);

export default function createStructuredContentService({
  parseHtml = browserParseHtml,
  loadSdk = () => importUrl(SDK_URL),
} = {}) {
  let sdk;
  const getSdk = () => {
    sdk ??= loadSdk();
    return sdk;
  };

  /**
   * Splits a page into rule-mapped data and elements that still need the assistant.
   * Elements keep their page position through `order` (`name/index` per entry).
   */
  function extract({
    html, schemas, only = ['*'], mapping = 'auto',
  }) {
    const doc = parseHtml(html);
    const metadata = readMetadata(doc);
    const subject = metadata.title || doc.querySelector('main h1')?.textContent?.trim();
    const data = { order: [] };
    if (subject) data.subject = subject;
    if (metadata.description) data.preheader = metadata.description;
    const pending = [];
    const skipped = [];
    readBlocks(doc).forEach(({ name, element }) => {
      if (!wanted(only, name)) return;
      const schema = schemas[name];
      if (!schema) {
        skipped.push({ name, reason: 'no-schema' });
        return;
      }
      const ruled = mapping !== 'ai' && hasRules(schema);
      if (!ruled && mapping === 'rules') {
        skipped.push({ name, reason: 'no-rules' });
        return;
      }
      data[name] = data[name] ?? [];
      const index = data[name].length;
      data.order.push(`${name}/${index}`);
      if (ruled) {
        data[name].push(applyRules(schema, element));
      } else {
        data[name].push({});
        pending.push({ name, index, html: element.outerHTML });
      }
    });
    return { data, pending, skipped };
  }

  async function render({ schemaName, schema, data }) {
    const { createEngine, convertJsonToHtml } = await getSdk();
    const document = { metadata: { schemaName }, data };
    const { model, validation, schemaIssues } = createEngine({ schema, document }).getState();
    if (schemaIssues?.length) return { error: `schema-issues: ${schemaIssues[0].message}` };
    const converted = convertJsonToHtml({ json: document, model });
    if (converted.error) return { error: converted.error };
    return { html: converted.html, invalid: Object.keys(validation?.errors ?? {}) };
  }

  return { extract, render };
}
