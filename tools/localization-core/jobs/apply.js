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
import { fail, messageOf } from '../result.js';
import { clean } from '../shared.js';
import { opFor } from './plan.js';

const RETRY = ['da-error', 'backend-unknown'];

/**
 * Writes one translated item to its target. The op is worked out again from the target as it
 * is now; when it differs from the planned op, nothing is written and the item is
 * `plan-changed`. HTML is merged into the target through `merge.applyCopy`; JSON replaces it.
 * DA failures keep the item `ready` so the next update tries again.
 * @returns {Promise<{ state: string, error?: object, report?: object }>}
 */
export default async function applyItem({
  source, merge, org, site, item, content,
}) {
  const { fileType } = item.source;
  const { path } = item.target;
  const failed = (error, report) => clean({
    state: RETRY.includes(error.code) ? 'ready' : 'failed', error, report,
  });
  const read = await source.read(org, site, path);
  if (read.error) return failed(read.error);
  const exists = read.text !== null;
  const op = opFor(fileType, exists);
  if (op !== item.op) {
    return { state: 'plan-changed', error: fail('plan-changed', `the plan was to ${item.op} ${path}, but it now needs ${op}`).error };
  }
  let body = content;
  let report;
  if (fileType === 'html') {
    if (typeof merge?.applyCopy !== 'function') return failed(fail('merge-error', 'writing HTML needs merge.applyCopy').error);
    let merged;
    try {
      merged = await merge.applyCopy({ source: content, target: read.text, path: `/${org}/${site}${path}` });
    } catch (e) {
      return failed(fail('merge-error', `merge failed for ${path}: ${messageOf(e)}`).error);
    }
    report = merged?.report;
    if (merged?.html === null) return clean({ state: 'unchanged', report });
    if (typeof merged?.html !== 'string') return failed(fail('merge-error', `merge returned no page for ${path}`).error, report);
    body = merged.html;
  } else if (exists && read.text === content) {
    return { state: 'unchanged' };
  }
  const saved = await source.write(org, site, path, body, fileType);
  if (saved.error) return failed(saved.error, report);
  return clean({ state: 'applied', report });
}
