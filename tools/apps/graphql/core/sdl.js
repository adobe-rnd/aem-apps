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
  Kind, parse, print, visit, buildASTSchema, validateSchema,
} from '../../../deps/graphql/dist/index.js';
import {
  collides, describeCollision, firstFree, freeName, pascal, singular, toFieldName, toTypeName,
} from './naming.js';
import checkLimits from './limits.js';
import { isDocumentSchema } from './schemas.js';

// SC JSON Schema → graphql-js document → SDL that follows Content AI's GraphQL
// contract; unsupported content becomes JSON with a warning. Names follow
// naming.js; the result is checked against Content AI's limits (limits.js).

const RESERVED_KEYS = new Set(['metadata', 'section-metadata']);
const FORMAT_SCALARS = new Map([['date', 'Date'], ['time', 'Time'], ['date-time', 'DateTime']]);
const MAX_INT = 2 ** 31 - 1;
const MIN_INT = -(2 ** 31);

// Scalars shared by every endpoint; unused ones are dropped.
const SCALARS = parse(`
scalar JSON
scalar Date
scalar Time
scalar DateTime
`, { noLocation: true }).definitions;

// Content AI provides the directives and the Query type, so the SDL must not
// declare them; they are only added to validate it with graphql-js.
const PROVIDED = parse(`
directive @contentType(id: String!) on OBJECT
directive @source(key: String!) on FIELD_DEFINITION
type Query { _: Boolean }
`, { noLocation: true }).definitions;

const toName = (value) => ({ kind: Kind.NAME, value });
const named = (value) => ({ kind: Kind.NAMED_TYPE, name: toName(value) });
const nonNull = (type) => ({ kind: Kind.NON_NULL_TYPE, type });
const listOf = (type) => ({ kind: Kind.LIST_TYPE, type });

const applyDirective = ({ name, arg, value }) => ({
  kind: Kind.DIRECTIVE,
  name: toName(name),
  arguments: [{
    kind: Kind.ARGUMENT, name: toName(arg), value: { kind: Kind.STRING, value },
  }],
});

const fieldDef = ({ name, type, directives = [] }) => ({
  kind: Kind.FIELD_DEFINITION,
  name: toName(name),
  arguments: [],
  type,
  directives,
});

const objectDef = ({ name, fields, directives = [] }) => ({
  kind: Kind.OBJECT_TYPE_DEFINITION,
  name: toName(name),
  interfaces: [],
  directives,
  fields,
});

const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

const byId = (a, b) => {
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
};

const escapePointer = (key) => String(key).replace(/~/g, '~0').replace(/\//g, '~1');
const unescapePointer = (seg) => seg.replace(/~1/g, '/').replace(/~0/g, '~');

const hasEnum = (node) => Array.isArray(node.enum) && node.enum.length > 0;

const isNumber = (value) => typeof value === 'number';

// GraphQL Int is 32-bit, so integers that may not fit are Floats.
const exceedsInt = ({
  minimum, maximum, exclusiveMinimum, exclusiveMaximum,
}) => (isNumber(maximum) && maximum > MAX_INT)
  || (isNumber(exclusiveMaximum) && exclusiveMaximum > MAX_INT + 1)
  || (isNumber(minimum) && minimum < MIN_INT)
  || (isNumber(exclusiveMinimum) && exclusiveMinimum < MIN_INT - 1);

// Content AI ids and keys name one level of a document.
const isReadableKey = (key) => !!String(key).trim() && !String(key).includes('.');

const usableProperties = (node) => (isPlainObject(node?.properties)
  ? Object.keys(node.properties).filter((key) => !RESERVED_KEYS.has(key) && isReadableKey(key))
  : []);

// What a schema describes as a document's `data`: a document schema's `data`, else the schema.
const dataOf = (schema) => (isDocumentSchema(schema)
  ? { data: schema.properties.data, dataPointer: '/properties/data' }
  : { data: schema, dataPointer: '' });

function registerRoots({ schemas, errors, warn }) {
  const owners = new Map();
  return [...schemas].filter((entry) => entry?.id).sort(byId).reduce((acc, { id, schema }) => {
    const { data, dataPointer } = dataOf(schema);
    if (data?.type !== 'object' && data?.type !== 'array') {
      const what = dataPointer ? 'The schema\'s data' : 'The schema root';
      warn(id, dataPointer, `${what} must be an object or an array. The schema was skipped.`);
      return acc;
    }
    if (!isReadableKey(id)) {
      warn(id, '', 'A Content AI content type id cannot be blank or contain a dot. The schema was skipped.');
      return acc;
    }
    const root = toTypeName(id);
    const names = data.type === 'object' ? [root, `${root}Data`] : [root];
    const clash = names.flatMap((name) => [...owners.keys()].map((other) => [name, other]))
      .find(([name, other]) => collides(name, other));
    if (clash) {
      const [name, other] = clash;
      errors.push({
        schemaId: id,
        pointer: '',
        message: `Schemas "${owners.get(other)}" and "${id}" ${describeCollision(name, other)}. Rename one of them or leave one out of the endpoint.`,
      });
      return acc;
    }
    names.forEach((name) => owners.set(name, id));
    acc.push({
      id, schema, data, dataPointer, root, names,
    });
    return acc;
  }, []);
}

const json = () => named('JSON');

// The node that a local $ref ("#/…") points to in the schema, if any.
const resolvePointer = (schema, ref) => {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined;
  return ref.slice(2).split('/').map(unescapePointer)
    .reduce((node, seg) => (isPlainObject(node) ? node[seg] : undefined), schema);
};

// Keys that only differ in characters a GraphQL name can't hold get _2, _3…
const uniqueFieldName = (base, used) => (used.has(base)
  ? firstFree({ isTaken: (candidate) => used.has(candidate), make: (i) => `${base}_${i}` })
  : base);

// The GraphQL scalar for a JSON Schema scalar node; undefined for other types.
function scalarType(node, warnHere) {
  switch (node.type) {
    case 'string': return named((!hasEnum(node) && FORMAT_SCALARS.get(node.format)) || 'String');
    case 'integer':
      if (!exceedsInt(node)) return named('Int');
      warnHere('The integer range exceeds GraphQL Int (32-bit); mapped to Float.');
      return named('Float');
    case 'number': return named('Float');
    case 'boolean': return named('Boolean');
    default: return undefined;
  }
}

const documentType = ({ id, root, dataType }) => objectDef({
  name: root,
  directives: [applyDirective({ name: 'contentType', arg: 'id', value: id })],
  fields: [
    fieldDef({ name: 'path', type: nonNull(named('String')) }),
    fieldDef({ name: 'title', type: named('String') }),
    fieldDef({ name: 'data', type: dataType }),
  ],
});

function buildSchemaTypes({ entry, types, warn }) {
  const {
    id, schema, data, dataPointer, root,
  } = entry;
  const order = [];
  const defs = new Map();
  const refCache = new Map();
  const resolving = new Set();

  const reserve = (base, pointer) => {
    const name = toTypeName(base);
    const free = freeName(name, types);
    if (free !== name) {
      const reason = types.has(name) ? 'is already used' : 'is reserved by Content AI';
      warn(id, pointer, `The type name "${name}" ${reason}; generated "${free}" instead.`);
    }
    types.add(free);
    order.push(free);
    return free;
  };

  // Assigned below: the object, reference and array types recurse through it.
  let typeExpr;

  // Nested type names start with the prefix: the root for the data type, else the type itself.
  const objectType = (node, name, pointer, prefix = name) => {
    const used = new Set();
    const fields = Object.entries(node.properties).map(([key, child]) => {
      const childPointer = `${pointer}/properties/${escapePointer(key)}`;
      if (RESERVED_KEYS.has(key)) {
        warn(id, childPointer, `"${key}" is a reserved key and was skipped.`);
        return undefined;
      }
      if (!isReadableKey(key)) {
        warn(id, childPointer, `Content AI cannot read the key "${key}": keys cannot be blank or contain a dot. The property was skipped.`);
        return undefined;
      }
      const base = toFieldName(key);
      const field = uniqueFieldName(base, used);
      if (field !== base) {
        warn(id, childPointer, `The field name "${base}" is already used; generated "${field}" instead.`);
      }
      used.add(field);
      const type = typeExpr(child, `${prefix}${pascal(key)}`, childPointer);
      return fieldDef({
        name: field,
        type,
        directives: field === key ? [] : [applyDirective({ name: 'source', arg: 'key', value: key })],
      });
    }).filter(Boolean);
    return objectDef({ name, fields });
  };

  // Cached by pointer, so an inline object and a $ref to it share one type.
  const namedObject = (node, base, pointer) => {
    const key = `#${pointer}`;
    if (refCache.has(key)) return refCache.get(key);
    const name = reserve(base, pointer);
    refCache.set(key, named(name));
    defs.set(name, objectType(node, name, pointer));
    return named(name);
  };

  const refType = (ref, pointer) => {
    if (refCache.has(ref)) return refCache.get(ref);
    const target = resolvePointer(schema, ref);
    if (!isPlainObject(target)) {
      warn(id, pointer, `Cannot resolve $ref "${ref}"; mapped to JSON.`);
      return json();
    }
    if (resolving.has(ref)) {
      warn(id, pointer, `Recursive $ref "${ref}" does not pass through an object; mapped to JSON.`);
      return json();
    }
    const base = `${root}${pascal(ref.split('/').pop())}`;
    const targetPointer = ref.slice(1);
    if (target.type === 'object' && usableProperties(target).length) {
      return namedObject(target, base, targetPointer);
    }
    resolving.add(ref);
    const expr = typeExpr(target, base, targetPointer);
    resolving.delete(ref);
    refCache.set(ref, expr);
    return expr;
  };

  const arrayType = (node, itemBase, pointer) => {
    if (!isPlainObject(node.items)) {
      warn(id, pointer, 'The array has no single "items" schema; mapped to [JSON].');
      return listOf(json());
    }
    return listOf(typeExpr(node.items, itemBase, `${pointer}/items`));
  };

  typeExpr = (node, base, pointer) => {
    if (!isPlainObject(node)) {
      warn(id, pointer, 'Invalid schema node; mapped to JSON.');
      return json();
    }
    if (node.$ref !== undefined) return refType(node.$ref, pointer);
    switch (node.type) {
      case 'object':
        if (usableProperties(node).length) return namedObject(node, base, pointer);
        warn(id, pointer, 'The object has no properties; mapped to JSON.');
        return json();
      case 'array': {
        const itemBase = singular(base) === base ? `${base}Item` : singular(base);
        return arrayType(node, itemBase, pointer);
      }
      default: {
        const scalar = scalarType(node, (message) => warn(id, pointer, message));
        if (scalar) return scalar;
        warn(id, pointer, `Unsupported or missing type "${node.type ?? ''}"; mapped to JSON.`);
        return json();
      }
    }
  };

  // `$ref`s resolve against the whole schema, so a document schema's root `$defs` are found.
  const rootType = () => {
    if (data.type === 'array') return arrayType(data, `${root}Entry`, dataPointer);
    if (usableProperties(data).length) {
      const name = `${root}Data`;
      order.unshift(name);
      defs.set(name, objectType(data, name, dataPointer, root));
      return named(name);
    }
    warn(id, dataPointer, 'The schema root has no properties; data is mapped to JSON.');
    return json();
  };
  const dataType = rootType();

  return [
    documentType({ id, root, dataType }),
    ...order.map((name) => defs.get(name)),
  ];
}

function findSchemaErrors(definitions) {
  try {
    const ast = { kind: Kind.DOCUMENT, definitions: [...PROVIDED, ...definitions] };
    return validateSchema(buildASTSchema(ast)).map(({ message }) => message);
  } catch (error) {
    return [error.message];
  }
}

export function generateSdl({ schemas = [] } = {}) {
  const warnings = [];
  const errors = [];
  const warn = (schemaId, pointer, message) => warnings.push({ schemaId, pointer, message });

  const roots = registerRoots({ schemas, errors, warn });
  if (!roots.length) {
    errors.push({ schemaId: '', pointer: '', message: 'There is no valid schema to generate from.' });
    return { sdl: '', warnings, errors };
  }

  const types = new Set(roots.flatMap(({ names }) => names));
  const typeBlocks = roots.flatMap((entry) => buildSchemaTypes({ entry, types, warn }));

  const used = new Set();
  visit(typeBlocks, { NamedType: ({ name }) => { used.add(name.value); } });
  const definitions = [...SCALARS.filter(({ name }) => used.has(name.value)), ...typeBlocks];
  const sdl = `${print({ kind: Kind.DOCUMENT, definitions })}\n`;
  const invalid = findSchemaErrors(definitions).map((message) => ({
    schemaId: '', pointer: '', message: `The generated GraphQL schema is invalid: ${message}`,
  }));
  const limits = checkLimits({ sdl, definitions, roots });
  return {
    sdl,
    warnings: [...warnings, ...limits.warnings],
    errors: [...errors, ...invalid, ...limits.errors],
  };
}

// The SDL for a schema selection. Missing and invalid schemas are skipped, but an
// unreadable one is an error, so a read failure never drops types from a stored SDL.

function describeUnusable({ id, entry }) {
  const message = entry
    ? 'The schema is invalid and was skipped.'
    : 'The schema no longer exists and was skipped.';
  return { schemaId: id, pointer: '', message };
}

const describeUnreadable = ({ id }) => ({ schemaId: id, pointer: '', message: 'The schema could not be loaded.' });

export function buildSdl({ schemaIds = [], schemas = [] }) {
  if (!schemaIds.length) return { sdl: '', warnings: [], errors: [] };
  const entries = new Map(schemas.map((entry) => [entry.id, entry]));
  const selected = schemaIds.map((id) => ({ id, entry: entries.get(id) }));
  const usable = selected.filter(({ entry }) => entry?.valid);
  const unusable = selected.filter(({ entry }) => !entry?.valid);
  const unreadable = unusable.filter(({ entry }) => entry?.status === 'load-failed');
  const skipped = unusable.filter((item) => !unreadable.includes(item));

  const inputs = usable.map(({ id, entry }) => ({ id, schema: entry.schema }));
  const result = generateSdl({ schemas: inputs });
  return {
    sdl: result.sdl,
    warnings: [...skipped.map(describeUnusable), ...result.warnings],
    errors: [...unreadable.map(describeUnreadable), ...result.errors],
  };
}
