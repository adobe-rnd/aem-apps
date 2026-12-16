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
/*
 * Models in the Structured Content standard (the SC SDK's document schema, as Engineering's Schema
 * Editor writes it) and the metadata fields a model adds to it.
 *
 * A document schema describes the whole record file, { metadata, data }: `metadata` is the SDK's
 * shared metadata schema (schemaName, title; locked), `data` the content. SC Studio's form and
 * annotations read a data schema, so a document schema is unwrapped first (dataSchemaOf).
 *
 * The standard has no place for a model's own metadata fields (owner, review status, job code…).
 * A model adds them as a component of its $defs, named on the root with "x-metadata". The SDK and
 * the Schema Editor keep x- keywords as they are, so the model stays a valid document schema.
 * Each field is either:
 *   delivered  stored in the record's own `metadata` (published with it; the shared metadata
 *              schema allows other properties)
 *   internal   "x-internal": true. Stored beside the record at /.metadata/<path>, never
 *              previewed, published or delivered (the standard has no "not delivered" yet)
 */

const METADATA_REF = 'https://headless.adobe.net/schemas/shared/metadata/versions/';
/** The shared metadata's own properties: a model's metadata fields can't reuse their keys. */
export const SHARED_METADATA_KEYS = Object.freeze(['schemaName', 'title']);

/** Whether a schema is a document schema (its root `metadata` is the SDK's shared metadata). */
export function isDocumentSchema(schema) {
  const ref = schema?.properties?.metadata?.$ref;
  return typeof ref === 'string' && ref.startsWith(METADATA_REF);
}

const annotationsOf = (schema) => Object.fromEntries(Object.entries(schema).filter(([k]) => k.startsWith('x-')));
const defName = (ref) => (typeof ref === 'string' && ref.startsWith('#/$defs/') ? ref.slice('#/$defs/'.length) : null);

/**
 * A document schema as a data schema: data's fields, with the root's $defs and x- annotations
 * (x-governance, x-metadata), so the form engine and annotations read it as before. A data
 * schema is returned as it is.
 */
export function dataSchemaOf(schema) {
  if (!isDocumentSchema(schema)) return schema;
  const { properties: { data }, $defs, title } = schema;
  // `data` may be a reference to a component (the standard allows it)
  const target = defName(data?.$ref) && $defs?.[defName(data.$ref)];
  const body = target ? { ...target, ...(data.title && { title: data.title }) } : data;
  return {
    ...(schema.$schema && { $schema: schema.$schema }),
    ...body,
    // the model's name is the root's title; `data` is usually just "Data"
    title: title ?? body?.title,
    ...($defs && { $defs }),
    ...annotationsOf(schema),
  };
}

const SHARED_METADATA = `${METADATA_REF}1.0.0`;

/**
 * A data schema as a document schema, the Structured Content standard: the shared metadata and
 * the data, with $schema, $defs and the x- annotations on the root. A document schema is
 * returned as it is. The inverse of dataSchemaOf.
 */
export function documentSchemaOf(schema) {
  if (!schema || typeof schema !== 'object' || isDocumentSchema(schema)) return schema;
  const {
    $schema, $id, $defs, title, ...rest
  } = schema;
  const annotations = annotationsOf(rest);
  const data = Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith('x-')));
  return {
    ...($schema && { $schema }),
    ...($id && { $id }),
    ...(title && { title }),
    type: 'object',
    properties: {
      metadata: { title: 'Metadata', $ref: SHARED_METADATA },
      data: { title: 'Data', ...data },
    },
    required: ['metadata', 'data'],
    additionalProperties: false,
    ...($defs && { $defs }),
    ...annotations,
  };
}

/**
 * The model's metadata fields, from the component its root names with "x-metadata", or null
 * when it names none: { name, schema, fields: [{ key, title, internal }] }. `schema` is a data
 * schema of those fields, for the form engine.
 */
export function metadataFieldsOf(schema) {
  const name = schema?.['x-metadata'];
  const def = typeof name === 'string' ? schema.$defs?.[name] : null;
  if (!def || def.type !== 'object' || !def.properties) return null;
  const fields = Object.entries(def.properties)
    .filter(([key]) => !SHARED_METADATA_KEYS.includes(key))
    .map(([key, p]) => ({ key, title: p?.title ?? key, internal: p?.['x-internal'] === true }));
  const properties = Object.fromEntries(fields.map(({ key }) => [key, def.properties[key]]));
  return {
    name,
    schema: {
      ...def,
      title: def.title ?? 'Metadata',
      properties,
      ...(def.required && { required: def.required.filter((k) => k in properties) }),
      ...(schema.$defs && { $defs: schema.$defs }),
    },
    fields,
  };
}

/**
 * The values the Metadata tab shows: delivered ones from the record's metadata, internal ones
 * from the record's /.metadata/<path> file.
 */
export function metadataValues(fields, recordMetadata = {}, internalData = {}) {
  return Object.fromEntries(fields
    .map(({ key, internal }) => [key, (internal ? internalData : recordMetadata)?.[key]])
    .filter(([, v]) => v !== undefined));
}

/** The tab's values split by where they're kept: { delivered, internal }. */
export function splitMetadata(fields, values = {}) {
  const pick = (internal) => Object.fromEntries(fields
    .filter((f) => f.internal === internal && values[f.key] !== undefined)
    .map(({ key }) => [key, values[key]]));
  return { delivered: pick(false), internal: pick(true) };
}

/**
 * The delivered fields whose values differ from the record's metadata, by content: a list
 * equal to the record's is no change, so opening the tab never saves the record.
 */
export function changedMetadata(delivered, recordMetadata = {}) {
  return Object.keys(delivered)
    .filter((key) => JSON.stringify(delivered[key]) !== JSON.stringify(recordMetadata[key]));
}
