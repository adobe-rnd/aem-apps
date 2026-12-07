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
// The SC SDK is the single source of truth for what a schema and its data may be. This module is
// the editor's way to it: it runs the SDK bundled with the app (`tools/deps/da-sc-sdk`, built from
// the pinned `@adobe/da-sc-sdk`) and maps its answers onto the authoring model.

import { validateSchema, validateData } from '../../../../deps/da-sc-sdk/dist/index.js';
import { serializeNode, serializeSchema } from './serialize.js';
import { sharedProperties } from './shared.js';
import { walk, LEGACY_DEFS_KEYWORD } from './query.js';

// Inspector fields that show an SDK issue next to the keyword it is about.
const ISSUE_FIELDS = Object.freeze({
  'invalid-pattern': 'pattern',
});

// The editor reads the components of an older schema from `definitions`; a command updates them.
const DEPRECATED_DEFINITIONS = 'deprecated-definitions';
export const UPDATE_DEFS_ACTION = 'update-defs-keyword';

// The SDK lists the keywords not allowed next to a `$ref` in one issue; the editor reports each
// on its own, so that its notice removes it.
const ADJACENT_KEYWORDS = 'unsupported-adjacent-keywords';

// SDK issues the editor handles itself: a data schema not wrapped in a document schema is
// upgraded when it opens on a document site (core/session/store.js), and is a data model
// elsewhere. Keys and labels are linted in lint.js, which tells saved ones from new ones.
const HANDLED = new Set(['missing-document-schema', 'invalid-key', 'missing-title']);

// The schema's top level as the SDK checks it, in the author's words (`invalid-document-schema`).
const DOCUMENT_PROBLEMS = Object.freeze({
  'root-type': () => 'The top level of the schema must be a Group.',
  'root-keyword': ({ keyword }) => `The top level of the schema can't have the setting "${keyword}".`,
  'extra-property': ({ key }) => `Only Metadata and Data can be at the top level. Move "${key}" into Data.`,
  required: () => 'Metadata and Data must both be required.',
  'additional-properties': () => 'The top level of the schema can\'t allow other fields.',
  'missing-data': () => 'The schema needs a Data group.',
  'data-type': () => 'Data must be a Group or a List.',
});

// What each SDK issue means for the author, in their words: never the SDK's keywords or refs.
const SDK_MESSAGES = Object.freeze({
  'missing-type': () => 'Its field type is not set.',
  'type-as-array': () => 'It allows more than one field type.',
  'unsupported-type': () => 'Its field type is not supported.',
  'unsupported-composition': () => 'It combines several alternative definitions, which is not supported.',
  'external-ref': () => 'It uses a definition from outside this schema, which is not supported.',
  'unresolved-ref': () => 'It uses a component that does not exist.',
  'unsupported-ref': () => 'It points to a part of the schema that is not a component.',
  'unsupported-adjacent-keywords': () => 'It has settings that a component or shared field can\'t have.',
  'invalid-pattern': () => 'The pattern is not a valid regular expression.',
  'unsupported-semantic-type': ({ type }) => (type === 'string'
    ? 'Its text format is not supported. Use Long text or Rich text.'
    : 'Only text fields can have a text format.'),
  'invalid-document-schema': ({ problem, ...details }) => DOCUMENT_PROBLEMS[problem]?.(details),
  'misplaced-metadata': () => 'The shared metadata can only be used as the schema\'s Metadata.',
});

/** What the SDK `issue` means for the author; the SDK's message for a reason not mapped here. */
const messageOf = ({ reason, details, message }) => SDK_MESSAGES[reason]?.(details ?? {})
  ?? message;

const isError = (issue) => (issue.severity ?? 'error') === 'error';

/**
 * Whether `json` is a document schema, `{ metadata, data }`: the SDK warns about any other
 * schema (`missing-document-schema`).
 */
export function isDocumentSchema(json) {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return false;
  try {
    return !validateSchema({ schema: json }).schemaIssues
      .some(({ reason }) => reason === 'missing-document-schema');
  } catch {
    return false;
  }
}

/** The SDK's issues with the model's schema, in the editor's issue shape. */
export function schemaIssues(model) {
  let result;
  try {
    result = validateSchema({ schema: serializeSchema(model) });
  } catch (e) {
    return [{
      code: 'sdk-crash',
      severity: 'error',
      message: `The schema could not be checked: ${e.message}`,
      nodeId: model.root.id,
      schemaPath: '',
    }];
  }
  const byPointer = new Map([...walk(model)].map(({ node, pointer }) => [pointer, node.id]));
  const nodeFor = (path = '') => {
    let pointer = path;
    while (pointer && !byPointer.has(pointer)) pointer = pointer.slice(0, pointer.lastIndexOf('/'));
    return byPointer.get(pointer) ?? model.root.id;
  };
  // A List without an item is saved without `items`, which the SDK reports at the schema root;
  // lint.js reports it on the List instead.
  const emptyList = [...walk(model)].some(({ node }) => node.kind === 'array' && !node.item);
  const handled = ({ reason, schemaPath }) => HANDLED.has(reason)
    || (emptyList && reason === 'missing-type' && schemaPath === '/');
  const issues = (result.schemaIssues ?? []).filter((issue) => !handled(issue));
  return issues.flatMap((issue) => {
    const mapped = {
      code: `sdk-${issue.reason}`,
      severity: issue.severity ?? 'error',
      message: messageOf(issue),
      nodeId: nodeFor(issue.schemaPath),
      schemaPath: issue.schemaPath ?? '',
      field: ISSUE_FIELDS[issue.reason],
    };
    if (issue.reason === DEPRECATED_DEFINITIONS && model.defsKeyword === LEGACY_DEFS_KEYWORD) {
      return [{
        ...mapped,
        message: 'Components use "definitions", which is deprecated and may stop working. Select Update to replace it with "$defs".',
        action: UPDATE_DEFS_ACTION,
      }];
    }
    const keywords = issue.reason === ADJACENT_KEYWORDS ? issue.details?.keywords ?? [] : [];
    if (!keywords.length) return [mapped];
    return keywords.map((keyword) => ({
      ...mapped, keyword, message: `"${keyword}" is not allowed on this element.`,
    }));
  });
}

const VALUE = '/data/value';

/** The SDK's verdict on `value` as data for a field: `{ errors, schemaIssues }`. */
function validateValue(node, value) {
  const schema = { type: 'object', properties: { value: serializeNode(node, () => undefined) } };
  return validateData({ schema, data: { value } });
}

/** Why the SDK rejects `value` for a field, or null. */
export function checkValue(node, value) {
  let result;
  try {
    result = validateValue(node, value);
  } catch {
    return null;
  }
  const [error] = Object.values(result.errors ?? {});
  if (!error) return null;
  const path = error.instancePath ?? '';
  const key = path.startsWith(`${VALUE}/`) ? path.slice(VALUE.length + 1) : '';
  if (!key) return error.message;
  const title = sharedProperties(node).find((p) => p.key === key)?.title ?? key;
  return `${title}: ${error.message}`;
}

/** Tries a sample against a pattern with the SDK, for the live tester. */
export function testPattern(pattern, sample) {
  if (!pattern) return { state: 'empty', message: 'Any text is accepted.' };
  let result;
  try {
    result = validateValue({ kind: 'string', variant: 'text', pattern }, sample ?? '');
  } catch (e) {
    return { state: 'invalid', message: e.message };
  }
  const issue = (result.schemaIssues ?? []).find(isError);
  if (issue) return { state: 'invalid', message: issue.message };
  if (!sample) return { state: 'empty', message: 'Type a sample to try the pattern.' };
  return Object.keys(result.errors ?? {}).length
    ? { state: 'nomatch', message: 'Doesn\'t match.' }
    : { state: 'match', message: 'Matches.' };
}
