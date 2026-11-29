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
// Schemas stored as Helix 6 `.json` files: the document schema of the SDK, which describes the
// whole file, `{ metadata, data }`. The core edits the `data` schema inside it.
import { toDocumentSchema, fromDocumentSchema } from '../../../deps/da-sc-sdk/dist/index.js';

/** Returns `{ json, raw, file }`, or `{ raw?, error }` when the file is not a document schema. */
function parse(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch (e) {
    return { raw: text, error: `The schema is not valid JSON: ${e.message}` };
  }
  const unwrapped = fromDocumentSchema(file);
  if (!unwrapped) return { raw: text, error: 'The schema file has no metadata and data schema.' };
  return { json: unwrapped.schema, raw: text, file };
}

// `name` is the file name; it becomes the `schemaName` of the documents of the schema.
const serialize = (json, name) => JSON.stringify(toDocumentSchema({ name, schema: json }), null, 2);

/** The `.json` schema file format of the schema repository (adapters/schemas.js). */
// eslint-disable-next-line import/prefer-default-export
export const jsonFormat = Object.freeze({ ext: 'json', serialize, parse });
