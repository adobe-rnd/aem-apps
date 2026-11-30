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
import { listAll, requestFailed } from './da-admin.js';

export const SCHEMA_FOLDER = '/.da/forms/schemas';

const ENTITIES = {
  '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&',
};
const unescape = (text) => text.replace(/&(lt|gt|quot|#39|amp);/g, (entity) => ENTITIES[entity]);
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function parseSchemaDocument(html) {
  const code = /<code[^>]*>([\s\S]*?)<\/code>/.exec(html ?? '');
  if (!code) return null;
  try {
    return JSON.parse(unescape(code[1]));
  } catch {
    return null;
  }
}

export const schemaDocument = (schema) => `<body><header></header><main><div><pre><code>${
  escape(JSON.stringify(schema, null, 2))
}</code></pre></div></main><footer></footer></body>`;

export default function createSchemasProvider({ org, api }) {
  const target = (site, name) => ({ org, site, path: `${SCHEMA_FOLDER}/${name}.html` });

  async function read(site, name) {
    const response = await api.source.get(target(site, name));
    if (response.status === 404) return null;
    if (!response.ok) throw requestFailed(`Reading schema ${name}`, response);
    return parseSchemaDocument(await response.text());
  }

  async function list(site) {
    let items;
    try {
      items = await listAll(api, { org, site, path: SCHEMA_FOLDER }, `Listing ${org}/${site}${SCHEMA_FOLDER}`);
    } catch (error) {
      if (error.status === 404) return {};
      throw error;
    }
    const names = items.filter((item) => item.ext === 'html').map((item) => item.name);
    const schemas = await Promise.all(names.map((name) => read(site, name)));
    return Object.fromEntries(names
      .map((name, index) => [name, schemas[index]])
      .filter(([, schema]) => schema));
  }

  async function save(site, name, schema) {
    const response = await api.source.save({ ...target(site, name), body: schemaDocument(schema) });
    if (!response.ok) throw requestFailed(`Saving schema ${name}`, response);
  }

  return { list, read, save };
}
