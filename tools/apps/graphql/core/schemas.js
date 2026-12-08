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
import { unwrapCodeblock } from './codeblock.js';

const STATUS_ISSUES = {
  'invalid-json': 'The schema document does not contain valid JSON.',
  'load-failed': 'The schema document could not be loaded.',
  'not-document': 'This site only supports schemas with the shared Metadata and a Data group. This file uses an older format.',
};

// How a site stores its schemas: Helix 6 sites as JSON files, DA sites as codeblock documents.
export const SCHEMA_FORMATS = ['html', 'json'];

const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const SHARED_METADATA = /^https:\/\/headless\.adobe\.net\/schemas\/shared\/metadata\/versions\/\d+\.\d+\.\d+$/;

// A document schema, `{ metadata, data }`, whose `metadata` is the SDK's shared metadata schema.
export const isDocumentSchema = (schema) => isPlainObject(schema?.properties)
  && SHARED_METADATA.test(schema.properties.metadata?.$ref ?? '');

function describeIssues(issues = []) {
  const lines = issues.map((issue) => {
    const where = issue.schemaPath && issue.schemaPath !== '/' ? `#${issue.schemaPath}` : 'the schema root';
    const what = (issue.message || issue.reason || '').replace(/\.$/, '');
    return `${what} (at ${where})`;
  });
  return [...new Set(lines)];
}

// Adds `valid` and readable `issues` to each { id, status, schema? } entry.
export function annotateSchemas({ schemas = [], validate }) {
  return schemas.map((entry) => {
    if (entry.status !== 'loaded') {
      return { ...entry, valid: false, issues: [STATUS_ISSUES[entry.status] ?? 'Unknown error.'] };
    }
    if (!validate) return { ...entry, valid: true, issues: [] };
    const { valid, schemaIssues = [] } = validate(entry.schema);
    return { ...entry, valid, issues: valid ? [] : describeIssues(schemaIssues) };
  });
}

// A `json` schema file is the schema itself and must be a document schema, as the schema
// editor requires on Helix 6; an `html` one holds it in a code block.
export function parseSchemaDocument({ id, text, format = 'html' }) {
  let schema;
  try {
    schema = JSON.parse(format === 'json' ? text : unwrapCodeblock(text) ?? '');
  } catch {
    return { id, status: 'invalid-json' };
  }
  if (format === 'json' && !isDocumentSchema(schema)) return { id, status: 'not-document' };
  return { id, status: 'loaded', schema };
}
