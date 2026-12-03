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
// Helpers for checking the editor's JSON Schema against the real SC SDK.

import { createEngine } from '@adobe/da-sc-sdk';
import { createModel, createNode, createRefNode } from '../../../../../../tools/apps/schema-editor/core/model/elements.js';
import { insertNode, updateNode } from '../../../../../../tools/apps/schema-editor/core/model/commands.js';
import { getNode, siblingKeys } from '../../../../../../tools/apps/schema-editor/core/model/query.js';

/** Builds a model with the commands and node factories the UI uses (see ui/shared/actions.js). */
export function editor({ name = 'event', title = 'Event', rootElement } = {}) {
  let model = createModel({ name, title, rootElement });
  const run = (command, args) => {
    const result = command(model, args);
    model = result.model;
    return result;
  };
  const place = (parentId, make) => {
    const parent = getNode(model, parentId);
    const node = make(parent?.kind === 'object' ? siblingKeys(parent) : null);
    return run(insertNode, { parentId, node, replace: parent?.kind === 'array' }).nodeId;
  };
  // Inspector edits: the label first (it derives the key), then the other fields.
  const edit = (nodeId, { title: label, ...rest } = {}) => {
    if (label !== undefined) run(updateNode, { nodeId, patch: { title: label } });
    if (Object.keys(rest).length) run(updateNode, { nodeId, patch: rest });
    return nodeId;
  };
  return {
    get model() { return model; },
    get root() { return model.root.id; },
    run,
    edit,
    /** Drops a palette element into a Group or a List and fills in the inspector. */
    add: (parentId, element, patch) => edit(
      place(parentId, (keys) => createNode(element, { siblingKeys: keys })),
      patch,
    ),
    /** Drops a component usage. */
    use: (parentId, defId, patch) => edit(
      place(parentId, (keys) => createRefNode(model.defs.find((d) => d.id === defId), {
        siblingKeys: keys,
      })),
      patch,
    ),
  };
}

const DEFS = '#/$defs/';
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Data with one entry per List, so the SDK builds a node for every schema node. */
function skeleton(schema, defs, depth = 0) {
  const node = schema?.$ref ? defs[schema.$ref.slice(DEFS.length)] : schema;
  if (!isObject(node) || depth > 12) return null;
  if (node.type === 'object') {
    return Object.fromEntries(Object.entries(node.properties ?? {})
      .map(([key, child]) => [key, skeleton(child, defs, depth + 1)]));
  }
  if (node.type === 'array') return [skeleton(node.items, defs, depth + 1)];
  const SAMPLES = {
    string: 'x', number: 1, integer: 1, boolean: true,
  };
  return SAMPLES[node.type] ?? null;
}

const VIEW_FIELDS = [
  'kind', 'label', 'description', 'required', 'readonly', 'defaultValue', 'validation',
  'enumValues', 'format', 'semanticType', 'minItems', 'maxItems', 'itemLabel', 'sharedSchemaName',
];

/**
 * How the SDK's form engine reads `schema`: `{ [dataPointer]: { kind, label, … } }`. Two
 * schemas with the same view render and validate the same form.
 */
export function sdkView(schema) {
  const data = skeleton(schema, schema.$defs ?? {});
  const engine = createEngine({ schema, document: { metadata: { schemaName: 'test' }, data } });
  const { model, schemaIssues: issues } = engine.getState();
  // A data schema's only warning (missing-document-schema) doesn't change the form.
  const schemaIssues = issues.filter(({ severity }) => severity === 'error');
  const view = Object.fromEntries(Object.entries(model?.byPointer ?? {}).map(([pointer, node]) => [
    pointer,
    Object.fromEntries(VIEW_FIELDS.filter((k) => node[k] !== undefined).map((k) => [k, node[k]])),
  ]));
  return { view, schemaIssues };
}

/** Validation errors of a new, empty document (defaults applied), as `{ pointer: keyword }`. */
export function newDocumentErrors(schema) {
  const engine = createEngine({ schema, document: { metadata: { schemaName: 'test' }, data: {} } });
  const { errors } = engine.getState().validation;
  return Object.fromEntries(Object.entries(errors).map(([pointer, e]) => [pointer, e.keyword]));
}
