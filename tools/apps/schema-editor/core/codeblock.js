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
// Where the schemas of a site are stored. The file extension depends on the format the storage
// uses (adapters/storage.js).
// LEGACY(step 1): nothing here is removed: the code block functions that step 1 removes are in
// adapters/legacy/schema-html.js, and both backends use these paths — see
// compatibility-and-retirement.md

const SCHEMAS_DIR = '.da/forms/schemas';

export const schemasFolder = (org, site) => `/${org}/${site}/${SCHEMAS_DIR}`;

export const schemaPath = (org, site, name, ext) => `${schemasFolder(org, site)}/${name}.${ext}`;
