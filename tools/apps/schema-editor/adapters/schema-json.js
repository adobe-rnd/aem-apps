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
// whole file, `{ metadata, data }`. The core edits that file as is (`document`), so what the
// editor shows is what is stored.
import { isDocumentSchema } from '../core/model/sdk.js';

/** Returns `{ json, raw }`, or `{ raw?, error }` when the file is not a document schema. */
function parse(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { raw: text, error: `The schema is not valid JSON: ${e.message}` };
  }
  if (!isDocumentSchema(json)) {
    return {
      raw: text,
      error: 'This site only supports schemas with the shared Metadata and a Data group. '
        + 'This file uses an older format.',
    };
  }
  return { json, raw: text };
}

// The model is the whole document schema (core/model/document.js).
const serialize = (json) => JSON.stringify(json, null, 2);

/** The `.json` schema file format of the schema repository (adapters/schemas.js). */
// eslint-disable-next-line import/prefer-default-export
export const jsonFormat = Object.freeze({
  ext: 'json', document: true, serialize, parse,
});
