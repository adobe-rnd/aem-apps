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

export const CHANNEL_KEY = 'x-msm-channel';
export const META_FIELDS = ['subject', 'preheader', 'order'];

export const pageSchemaName = (channel) => `${channel}-page`;

export const isPageSchema = (schema) => Boolean(schema?.[CHANNEL_KEY]);

const capitalize = (value) => value.charAt(0).toUpperCase() + value.slice(1);

// Element schemas are embedded under $defs, so their own $defs are hoisted with a prefix.
function embed(name, schema) {
  const { $defs = {}, ...rest } = schema;
  const rewrite = (node) => JSON.parse(JSON.stringify(node)
    .replace(/"#\/\$defs\/([^"]+)"/g, (_, key) => `"#/$defs/${name}--${key}"`));
  const defs = { [name]: rewrite(rest) };
  Object.entries($defs).forEach(([key, value]) => { defs[`${name}--${key}`] = rewrite(value); });
  return defs;
}

export function buildPageSchema(channel, schemas) {
  const elements = Object.entries(schemas)
    .filter(([name, schema]) => !isPageSchema(schema) && !META_FIELDS.includes(name))
    .sort(([a], [b]) => a.localeCompare(b));
  const properties = {
    subject: { type: 'string', title: 'Subject' },
    preheader: { type: 'string', title: 'Preheader', 'x-semantic-type': 'long-text' },
    order: {
      type: 'array', title: 'Element order', items: { type: 'string', title: 'Element' },
    },
  };
  const $defs = {};
  elements.forEach(([name, schema]) => {
    properties[name] = {
      type: 'array',
      title: schema.title ?? name,
      items: { $ref: `#/$defs/${name}` },
    };
    Object.assign($defs, embed(name, schema));
  });
  return {
    type: 'object',
    title: `${capitalize(channel)} page`,
    [CHANNEL_KEY]: channel,
    properties,
    $defs,
  };
}
