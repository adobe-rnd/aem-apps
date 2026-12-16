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
// A schema's issues: the SC SDK's (see sdk.js), then the editor's own, which never repeat an
// SDK check. The editor adds what it needs to write the file (non-empty, distinct keys and
// component names; the `required` entries it drops) and its authoring rules: the schema spec
// rules the SDK doesn't enforce (labels, key format), checks that keep a schema
// usable (choices, ranges, empty groups, cycles) and hints. Errors block saving.
// Issue: { code, severity, message, nodeId, schemaPath, defId?, field?, keyword? }

import { ELEMENTS, PRIMITIVE_KINDS, elementOf } from './elements.js';
import { KEY_PATTERN, DEF_NAME_PATTERN } from './keys.js';
import {
  walk, siblingKeys, cyclicDefs, refUsages, defsKeywordOf,
} from './query.js';
import { encodePointerToken } from './pointer.js';
import { checkValue, schemaIssues } from './sdk.js';
import { documentIssues, documentRoles } from './document.js';

const SEVERITY_ORDER = Object.freeze({ error: 0, warning: 1, info: 2 });

const SPEC_KEYWORDS = [
  'enum', 'format', 'x-semantic-type', 'minLength', 'maxLength', 'pattern',
  'minimum', 'maximum', 'minItems', 'maxItems', 'properties', 'required', 'items',
];
const HARMLESS_KEYWORDS = ['$comment', '$id', '$anchor', 'examples', 'deprecated', 'writeOnly'];
const STRING_EXCLUSIVE = ['enum', 'format', 'x-semantic-type'];
const MAX_DEPTH = 4;

// Parts kept as-is that the SDK accepts; it reports the other reasons itself.
const UNSUPPORTED_REASONS = {
  'R11-root-type': ['error', 'The top level of a schema must be a Group or a List.'],
};

const isNonNegativeInt = (v) => Number.isInteger(v) && v >= 0;
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function lintKey(node, parent, report) {
  if (!node.key) {
    report('empty-key', 'error', 'Enter a key.', { field: 'key' });
  } else if (!KEY_PATTERN.test(node.key)) {
    // Saved documents may already store content under a saved key, so it stays usable.
    const saved = node.key === node.savedKey;
    report('R9-invalid-key', saved ? 'warning' : 'error', saved
      ? 'Keys should start with a letter and use only letters, digits or "-". Renaming it orphans saved content.'
      : 'Keys start with a letter and use letters, digits or "-".', { field: 'key' });
  } else if (siblingKeys(parent, node.id).includes(node.key)) {
    report('dup-key', 'error', `Duplicate key "${node.key}".`, { field: 'key' });
  }
}

// The SDK keeps the dialect of a wrapped data schema on `data`, and closes a document's root.
const ROLE_KEYWORDS = { data: ['$schema'], document: ['additionalProperties'] };

// The SDK reports the keywords it doesn't allow next to a `$ref` (unsupported-adjacent-keywords).
const REFERENCES = ['ref', 'shared'];

function lintExtras(node, report, role) {
  if (REFERENCES.includes(node.kind)) return;
  Object.keys(node.extras ?? {}).forEach((keyword) => {
    if (ROLE_KEYWORDS[role]?.includes(keyword)) return;
    const at = { keyword };
    if (node.kind === 'string' && STRING_EXCLUSIVE.includes(keyword)) {
      const value = node.extras[keyword];
      if (keyword === 'format' && node.variant === 'text') {
        report('unsupported-format', 'warning', `Format "${value}" is not supported and has no effect.`, at);
      } else if (keyword === 'x-semantic-type' && node.variant === 'text') {
        report('unsupported-semantic-type', 'warning', `"x-semantic-type: ${value}" is not supported.`, at);
      } else {
        const winner = ELEMENTS[elementOf(node)]?.label ?? node.variant;
        report('string-exclusive', 'warning', `"${keyword}" is ignored because the field is a ${winner}.`, at);
      }
    } else if (keyword === 'x-semantic-type') {
      report('unsupported-semantic-type', 'warning', '"x-semantic-type" only applies to text.', at);
    } else if (SPEC_KEYWORDS.includes(keyword)) {
      report('keyword-not-applicable', 'warning', `"${keyword}" does not apply to this element.`, at);
    } else if (HARMLESS_KEYWORDS.includes(keyword)) {
      report('ignored-keyword', 'info', `"${keyword}" is not used by the editor.`, at);
    } else {
      report('unsupported-keyword', 'warning', `"${keyword}" is not supported and has no effect.`, at);
    }
  });
}

function lintBounds(node, report) {
  ['minLength', 'maxLength', 'minItems', 'maxItems'].forEach((field) => {
    if (node[field] !== undefined && !isNonNegativeInt(node[field])) {
      report('negative-length', 'error', 'Must be a whole number of 0 or more.', { field });
    }
  });
  ['minimum', 'maximum'].forEach((field) => {
    if (node[field] !== undefined && !isNumber(node[field])) {
      report('invalid-number', 'error', 'Must be a number.', { field });
    } else if (node.kind === 'integer' && node[field] !== undefined && !Number.isInteger(node[field])) {
      report('integer-bounds', 'warning', 'Whole numbers should use whole-number limits.', { field });
    }
  });
  const pairs = [
    ['minLength', 'maxLength', 'range-length', 'Minimum length is greater than maximum length.'],
    ['minimum', 'maximum', 'range-number', 'Minimum is greater than maximum.'],
    ['minItems', 'maxItems', 'range-items', 'Minimum entries is greater than maximum entries.'],
  ];
  pairs.forEach(([min, max, code, message]) => {
    if (isNumber(node[min]) && isNumber(node[max]) && node[min] > node[max]) {
      report(code, 'error', message, { field: min });
    }
  });
}

function lintString(node, report) {
  // Whether the pattern compiles is the SDK's call.
  if (typeof node.pattern === 'string' && node.variant !== 'choice'
    && /^\^?\((?:[^()|]+\|)+[^()|]+\)\$?$/.test(node.pattern)) {
    report('pattern-for-closed-set', 'info', 'This pattern lists fixed values — consider a Choice.', { field: 'pattern' });
  }
  if (node.variant !== 'choice') return;
  ['minLength', 'maxLength', 'pattern'].forEach((field) => {
    if (node[field] !== undefined) {
      report('choice-constraint', 'info', `"${field}" also applies to a Choice but can't be edited here.`, {});
    }
  });
  if (!Array.isArray(node.enum) || !node.enum.length) {
    report('enum-empty', 'error', 'Add at least one choice.', { field: 'enum' });
    return;
  }
  if (node.enum.some((v) => typeof v !== 'string')) {
    report('enum-non-string', 'error', 'Choices must be text.', { field: 'enum' });
  }
  if (node.enum.some((v) => typeof v === 'string' && !v.trim())) {
    report('enum-blank', 'warning', 'A blank choice saves no value. Remove it, or make the field optional.', { field: 'enum' });
  }
  if (new Set(node.enum).size !== node.enum.length) {
    report('enum-duplicate', 'error', 'Choices must be unique.', { field: 'enum' });
  }
  const blocked = node.enum.find((v) => typeof v === 'string' && v.trim() && checkValue(node, v));
  if (blocked !== undefined) {
    report('choice-unusable', 'warning', `Choice "${blocked}" can never be picked: ${checkValue(node, blocked)}`, { field: 'enum' });
  }
}

/** `role`: the node's fixed part of a document schema (document.js), whose key is set. */
function lintNode(entry, report, role) {
  const { node, parent } = entry;
  if (parent?.kind === 'object' && !role) lintKey(node, parent, report);

  if (node.kind === 'unsupported') {
    const [severity, message] = UNSUPPORTED_REASONS[node.reason] ?? [];
    if (severity) report(node.reason, severity, `${message} It is kept unchanged when you save.`, {});
    return;
  }
  lintExtras(node, report, role);
  if (node.kind === 'ref') return;

  if (!String(node.title ?? '').trim()) {
    if (node.savedUntitled) {
      const fallback = entry.parent?.kind === 'array' ? 'the list\'s label' : 'the field\'s key';
      report('R4-missing-title', 'warning', `Label is missing. Forms display ${fallback} instead.`, { field: 'title' });
    } else {
      report('R4-missing-title', 'error', 'Label is required.', { field: 'title' });
    }
  }
  lintBounds(node, report);
  if (node.kind === 'string') lintString(node, report);

  if (node.default !== undefined && (PRIMITIVE_KINDS.includes(node.kind) || node.kind === 'shared')) {
    const problem = checkValue(node, node.default);
    if (problem) report('default-invalid', 'error', `Default: ${problem}`, { field: 'default' });
  }

  if (node.kind === 'object') {
    if (!node.children?.length) {
      const message = (entry.path.length || entry.def) && role !== 'data'
        ? 'Add at least one field to this Group.'
        : 'Add at least one field to the schema.';
      report('empty-group', 'error', message, {});
    }
    if (node.requiredUnknown?.length) {
      report('required-unknown', 'warning', `Required lists unknown fields: ${node.requiredUnknown.join(', ')}. They will be dropped on save.`, {});
    }
  }

  if (node.kind === 'array' && !node.item) {
    report('list-without-item', 'error', 'Choose what each entry of the list is.', {});
  }

  if (node.required && node.readOnly && node.default === undefined) {
    report('readonly-required-nodefault', 'warning', 'Required and read-only without a default — authors can never fill it.', { field: 'default' });
  }
  if (node.required && node.default !== undefined) {
    report('required-with-default', 'info', 'A field with a default rarely needs to be required.', { field: 'required' });
  }
  if (entry.path.length === MAX_DEPTH + 1) {
    report('deep-nesting', 'info', 'Deeply nested — keep the schema flat where possible.', {});
  }
}

function lintDefs(model, issues) {
  const cyclic = new Set(cyclicDefs(model).map((def) => def.id));
  model.defs.forEach((def) => {
    const report = (code, severity, message, field) => issues.push({
      code,
      severity,
      message,
      nodeId: def.node.id,
      defId: def.id,
      schemaPath: `/${defsKeywordOf(model)}/${encodePointerToken(def.name)}`,
      field,
    });
    if (!def.name) {
      report('empty-def-name', 'error', 'Enter a component name.', 'name');
    } else if (!DEF_NAME_PATTERN.test(def.name)) {
      report('invalid-def-name', 'error', 'Component names start with a letter and use letters, digits, "-" or "_".', 'name');
    } else if (model.defs.some((other) => other !== def && other.name === def.name)) {
      report('dup-def-name', 'error', `Duplicate component name "${def.name}".`, 'name');
    }
    if (cyclic.has(def.id)) {
      report('ref-cycle', 'error', `Component "${def.name}" contains itself.`);
    } else if (!refUsages(model, def.id).length) {
      report('unused-component', 'info', `Component "${def.name}" is not used.`);
    }
  });
}

/** Errors first, then warnings and notes; stable, so each level keeps document order. */
export function sortIssues(issues) {
  return issues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

/** The SDK's issues and the editor's own; errors first, then in document order. */
export function lint(model) {
  const issues = [...schemaIssues(model), ...documentIssues(model)];
  const roles = documentRoles(model);
  [...walk(model)].forEach((entry) => {
    lintNode(entry, (code, severity, message, { field, keyword } = {}) => {
      issues.push({
        code,
        severity,
        message,
        nodeId: entry.node.id,
        schemaPath: entry.pointer,
        field,
        ...(keyword && { keyword }),
      });
    }, roles.get(entry.node.id) ?? null);
  });
  lintDefs(model, issues);
  return sortIssues(issues);
}

export function worstSeverity(issues) {
  return (issues ?? []).reduce((worst, { severity }) => (
    worst && SEVERITY_ORDER[worst] <= SEVERITY_ORDER[severity] ? worst : severity
  ), null);
}

export function countIssues(issues) {
  return issues.reduce((acc, { severity }) => {
    acc[severity] += 1;
    return acc;
  }, { error: 0, warning: 0, info: 0 });
}

export function issuesByNode(issues) {
  const map = new Map();
  issues.forEach((issue) => {
    if (!map.has(issue.nodeId)) map.set(issue.nodeId, []);
    map.get(issue.nodeId).push(issue);
  });
  return map;
}
