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
// JSON as text: parsing it, and where it breaks. Pure, so it is unit-tested.
import { isPlainObject } from './model/json.js';

function lineColumnAt(text, offset) {
  const lines = text.slice(0, offset).split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

/** The 1-based line / column engines report as a line and column, an offset, or the end. */
function locate(text, message) {
  const lineColumn = message.match(/line (\d+) column (\d+)/i);
  if (lineColumn) return { line: Number(lineColumn[1]), column: Number(lineColumn[2]) };
  const position = message.match(/position (\d+)/i);
  if (position) return lineColumnAt(text, Number(position[1]));
  if (/end of (JSON )?(input|data)|\bEOF\b/i.test(message)) return lineColumnAt(text, text.length);
  return {};
}

/** An engine's message without its position wording (reported as line / column instead). */
function describe(message) {
  const text = message
    .replace(/^JSON(\.parse| Parse error):\s*/i, '')
    .replace(/\s+(in JSON )?at (position \d+|line \d+ column \d+).*$/is, '')
    .replace(/,\s+(\.\.\.)?".*"(\.\.\.)?\s+is not valid JSON$/s, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A JSON.parse error `message` (V8, Firefox or Safari) as `{ error, line?, column? }`. */
export function jsonProblem(text, message) {
  return { error: `Not valid JSON: ${describe(message)}`, ...locate(text, message) };
}

/** `{ json }`, or `{ error, line?, column? }` (1-based) when `text` is not valid JSON. */
export function parseJsonText(text) {
  try {
    return { json: JSON.parse(text) };
  } catch (e) {
    return jsonProblem(text, e.message);
  }
}

/** As `parseJsonText`, and a schema file must be a JSON object. */
export function parseSchemaText(text) {
  const result = parseJsonText(text);
  if (result.error || isPlainObject(result.json)) return result;
  return { error: 'The schema must be a JSON object: { … }.' };
}
