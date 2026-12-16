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
import { fail } from '../result.js';
import { clean, inSequence } from '../shared.js';
import toBatches from './batches.js';

/** `{ error }` when a connector result has no `items` array, else null. */
export const badItems = (method, result) => (Array.isArray(result.items)
  ? null
  : fail('vendor-error', `connector ${method} returned items that are not an array`));

const locationsOf = (record) => record.intent.config.locations ?? [];

/**
 * Asks the vendor whether a submission whose submit outcome is unknown arrived.
 * @returns {Promise<{ state: object }|{ notFound: true }|{ error: object }>}
 */
export async function reconcileSubmission(bound, record, submission) {
  const result = await bound.call('reconcile', clean({
    submitOptions: record.intent.submitOptions,
    submissionKey: submission.key,
    items: submission.sources.map((path) => ({ id: path, path })),
    targets: submission.targets,
  }), locationsOf(record));
  if (result.error) return result;
  if (result.state !== undefined) return { state: result.state };
  if (result.notFound === true) return { notFound: true };
  return fail('vendor-error', 'connector reconcile returned neither state nor notFound');
}

/**
 * Submits one batch. A submit that times out may have reached the vendor, so it is
 * reconciled; if the vendor does not have it, it is sent once more under the same key. When
 * the outcome stays unknown the submission is kept as `unknown` with the error.
 * @returns {Promise<{ submission: object }|{ error: object, partial?: object }>}
 */
async function submitBatch(bound, record, { key, items, targets }) {
  const submission = { key, sources: items.map((it) => it.id), targets };
  const send = () => bound.call('submit', clean({
    submitOptions: record.intent.submitOptions,
    title: record.intent.title ?? '',
    items,
    targets,
    dueDate: record.intent.dueDate,
    submissionKey: key,
  }), locationsOf(record));
  const done = (result) => ({
    submission: clean({ ...submission, state: result.state, jobs: result.jobs }),
  });
  const unknown = (error) => ({ error, partial: { ...submission, unknown: true } });
  const first = await send();
  if (!first.error) return done(first);
  if (first.error.code !== 'timeout') return first;
  const found = await reconcileSubmission(bound, record, submission);
  if (found.error) return unknown(first.error);
  if (found.state !== undefined) return done(found);
  const second = await send();
  if (!second.error) return done(second);
  return second.error.code === 'timeout' ? unknown(second.error) : second;
}

/**
 * Groups vendor items by their exact set of target languages, splits each group into batches
 * and submits the batches in order. It stops at the first failure.
 * @param {object[]} vendorItems `{ id, kind, html, path, sourceLang }` per source.
 * @param {Record<string, string[]>} langs Target languages per source path.
 * @returns {Promise<{ submissions: object[], error?: object }>}
 */
export async function submitAll(bound, record, vendorItems, langs) {
  const groups = new Map();
  vendorItems.forEach((item) => {
    const targets = [...langs[item.id]].sort();
    const groupKey = targets.join(',');
    if (!groups.has(groupKey)) groups.set(groupKey, { targets, items: [] });
    groups.get(groupKey).items.push(item);
  });
  const capabilities = bound.connector.manifest.capabilities ?? {};
  const batches = [];
  const tooBig = [...groups.values()].map((group) => {
    const split = toBatches(group.items, capabilities);
    if (split.error) return split;
    split.batches.forEach((items) => batches.push({ items, targets: group.targets }));
    return null;
  }).find(Boolean);
  if (tooBig) return { submissions: [], error: tooBig.error };
  const run = await inSequence(batches, (batch, i) => submitBatch(bound, record, {
    ...batch, key: `${record.id}-${i + 1}`,
  }));
  const submissions = run.results.map((r) => r.submission);
  if (run.partial) submissions.push(run.partial);
  return clean({ submissions, error: run.error });
}

/** Calls a connector method on a known submission with its vendor state. */
export const callSubmission = (bound, record, submission, method, input) => bound.call(
  method,
  clean({ ...input, state: submission.state }),
  locationsOf(record),
);
