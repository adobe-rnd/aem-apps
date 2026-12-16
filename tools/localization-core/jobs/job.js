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
import { addDnt, removeDnt } from '../translate/dnt/dnt.js';
import {
  badItems, callSubmission, reconcileSubmission, submitAll,
} from '../translate/vendor.js';
import { fail, messageOf, toResult } from '../result.js';
import { clean, eachInOrder } from '../shared.js';
import applyItem from './apply.js';
import { dntRoot, readSource } from './plan.js';
import {
  isTerminal, jobState, statusOf,
} from './record.js';

const VENDOR_STATES = {
  queued: 'translating',
  'awaiting-authorization': 'translating',
  'in-progress': 'translating',
  ready: 'ready',
  failed: 'failed',
  cancelled: 'cancelled',
};

/**
 * Creates a job handle around a record. The handle changes its record as its methods run;
 * `toJSON()` returns a copy to save. Methods never throw and never run at the same time.
 * @param {object} ctx `{ org, source, connectors, merge, DOMParser, log }`
 * @param {object} initial A job record.
 */
export default function createJobHandle(ctx, initial) {
  const {
    org, source, connectors, merge, DOMParser,
  } = ctx;
  const record = structuredClone(initial);
  const { intent } = record;
  const { site } = intent.target;
  let busy = false;

  const known = () => record.submissions.filter((s) => !s.unknown);
  const rows = () => record.plan.items.map((planned, i) => ({ planned, item: record.items[i] }));
  const setItem = (row, next) => {
    const i = record.items.indexOf(row.item);
    record.items[i] = clean({ key: row.item.key, ...next });
    row.item = record.items[i];
  };
  const open = (submission, lang) => rows().filter(({ planned, item }) => !isTerminal(item)
    && submission.sources.includes(planned.source.path) && (!lang || planned.lang === lang));

  function run(fn) {
    return async (...args) => {
      if (busy) return toResult(fail('busy', 'another call on this job is still running'));
      busy = true;
      try {
        const result = await fn(...args);
        record.state = jobState(record);
        return toResult(result?.error ? { error: result.error } : {});
      } catch (e) {
        record.state = jobState(record);
        return toResult(fail('internal-error', messageOf(e)));
      } finally {
        busy = false;
      }
    };
  }

  async function connect() {
    const loaded = await connectors.load(org, site, intent.config.connector);
    if (loaded.error) return loaded;
    const saved = record.connector?.version;
    if (saved && saved !== loaded.connector.version) {
      return fail('connector-changed', `the job was started with ${loaded.connector.id} ${saved}, but the gateway now allows ${loaded.connector.version}`);
    }
    const { options } = intent.config;
    return { bound: connectors.bind(loaded.connector, { org, site, options }) };
  }

  async function settle(bound) {
    const unknown = record.submissions.filter((s) => s.unknown);
    return eachInOrder(unknown, async (submission) => {
      const found = await reconcileSubmission(bound, record, submission);
      if (found.error) return found;
      const i = record.submissions.indexOf(submission);
      if (found.notFound) {
        record.submissions.splice(i, 1);
        open(submission).forEach((row) => setItem(row, {
          state: 'failed', error: fail('not-submitted', 'the vendor did not receive this item; create a new job for it').error,
        }));
        return {};
      }
      const { unknown: drop, ...rest } = submission;
      record.submissions[i] = { ...rest, state: found.state };
      return {};
    });
  }

  const weightOf = (submission) => record.plan.items.filter((p) => submission.sources
    .includes(p.source.path) && (submission.targets ?? []).includes(p.lang)).length;

  function progressOf(polled) {
    const total = polled.reduce((sum, p) => sum + weightOf(p.submission), 0);
    if (!total || !polled.every((p) => typeof p.progress === 'number')) return undefined;
    return polled.reduce((sum, p) => sum + p.progress * weightOf(p.submission), 0) / total;
  }

  async function poll(bound) {
    const polled = [];
    const done = await eachInOrder(known(), async (submission) => {
      if (!open(submission).length) return {};
      const result = await callSubmission(bound, record, submission, 'status', {});
      if (result.error) return result;
      const invalid = badItems('status', result);
      if (invalid) return invalid;
      if ('state' in result) submission.state = result.state;
      polled.push({ submission, progress: result.progress });
      result.items.forEach((vendor) => {
        const next = VENDOR_STATES[vendor?.status] ?? 'translating';
        open(submission, vendor?.lang)
          .filter(({ planned, item }) => planned.source.path === vendor.id && item.state !== 'ready')
          .forEach((row) => setItem(row, {
            ...row.item, state: next, vendorStatus: vendor.status,
          }));
      });
      return {};
    });
    const progress = progressOf(polled);
    if (progress === undefined) delete record.progress;
    else record.progress = progress;
    return done;
  }

  async function applyFetched(submission, lang, fetched) {
    const waiting = open(submission, lang).filter(({ item }) => item.state === 'ready');
    const seen = new Set();
    return eachInOrder(fetched, async (vendor) => {
      const targets = waiting.filter(({ planned }) => planned.source.path === vendor?.id);
      if (!targets.length || vendor.lang !== lang || seen.has(vendor.id)) {
        ctx.log?.warn?.(`connector fetch returned ${vendor?.id} (${vendor?.lang}), which was not requested or came twice`);
        return {};
      }
      seen.add(vendor.id);
      if (typeof vendor.html !== 'string') {
        targets.forEach((row) => setItem(row, {
          state: 'failed', error: fail('unsupported-message', `item ${vendor.id} is a download, which is not supported`).error,
        }));
        return {};
      }
      const { fileType } = targets[0].planned.source;
      const content = await removeDnt({
        org, site, html: vendor.html, ext: fileType, DOMParser,
      });
      return eachInOrder(targets, async (row) => {
        const applied = await applyItem({
          source, merge, org, site, item: row.planned, content,
        });
        setItem(row, { ...applied, vendorStatus: row.item.vendorStatus });
        return applied.state === 'ready' ? applied : {};
      });
    });
  }

  async function fetchReady(bound) {
    return eachInOrder(known(), async (submission) => {
      const ready = open(submission).filter(({ item }) => item.state === 'ready');
      const langs = [...new Set(ready.map(({ planned }) => planned.lang))];
      return eachInOrder(langs, async (lang) => {
        const ids = [...new Set(ready.filter(({ planned }) => planned.lang === lang)
          .map(({ planned }) => planned.source.path))];
        const result = await callSubmission(bound, record, submission, 'fetch', { lang, ids });
        if (result.error) return result;
        const invalid = badItems('fetch', result);
        if (invalid) return invalid;
        if ('state' in result) submission.state = result.state;
        return applyFetched(submission, lang, result.items);
      });
    });
  }

  async function prepare() {
    const pending = rows().filter(({ item }) => item.state === 'planned').map((r) => r.planned);
    const sources = [...new Set(pending.map((p) => p.source.path))];
    const sourceSite = intent.source.site;
    const read = await Promise.all(sources.map((p) => readSource(source, org, sourceSite, p)));
    const failed = read.find((r) => r.error);
    if (failed) return failed;
    const changed = sources.filter((path, i) => pending
      .find((p) => p.source.path === path).source.hash !== read[i].hash);
    if (changed.length) return fail('stale-plan', `sources changed since the plan: ${changed.join(', ')}`);
    const root = dntRoot(intent);
    const items = await Promise.all(sources.map(async (path, i) => {
      const { fileType } = pending.find((p) => p.source.path === path).source;
      const html = await addDnt(read[i].text, intent.config.dnt ?? {}, {
        fileType, path: path.slice(root.length, path.lastIndexOf('.')), DOMParser,
      });
      return {
        id: path, kind: 'html', html, path, sourceLang: intent.source.lang,
      };
    }));
    const langs = Object.fromEntries(sources.map((path) => [path, new Set(pending
      .filter((p) => p.source.path === path).map((p) => p.lang))]));
    return { items, langs };
  }

  return {
    get id() { return record.id; },
    get plan() { return structuredClone(record.plan); },

    getStatus: () => structuredClone(statusOf(record)),
    toJSON: () => structuredClone(record),

    /** Submits the planned items. Sources that changed since the plan give `stale-plan`. */
    start: run(async () => {
      if (record.state !== 'planned') return fail('invalid-state', `the job is ${record.state}, not planned`);
      const connected = await connect();
      if (connected.error) return connected;
      const prepared = await prepare();
      if (prepared.error) return prepared;
      const { bound } = connected;
      const { submissions, error } = await submitAll(bound, record, prepared.items, prepared.langs);
      if (!submissions.length) return { error };
      const { connector } = connected.bound;
      record.connector = { id: connector.id, version: connector.version };
      record.submissions = submissions;
      const sent = new Set(submissions.flatMap((s) => s.sources));
      rows().filter(({ item }) => item.state === 'planned')
        .forEach((row) => setItem(row, sent.has(row.planned.source.path)
          ? { state: 'submitted' }
          : { state: 'failed', error }));
      return { error };
    }),

    /** One pass: reconcile unknown submissions, poll, fetch what is ready and write it. */
    update: run(async () => {
      if (record.state === 'planned') return fail('invalid-state', 'start the job first');
      if (rows().every(({ item }) => isTerminal(item))) return {};
      const connected = await connect();
      if (connected.error) return connected;
      const settled = await settle(connected.bound);
      const polled = await poll(connected.bound);
      const fetched = await fetchReady(connected.bound);
      return [settled, polled, fetched].find((r) => r.error) ?? {};
    }),

    /** Cancels the job, or one language. Applied targets stay as they are. */
    cancel: run(async ({ lang } = {}) => {
      if (record.state === 'planned') {
        rows().filter(({ planned }) => !lang || planned.lang === lang)
          .forEach((row) => setItem(row, { state: 'cancelled' }));
        return {};
      }
      const connected = await connect();
      if (connected.error) return connected;
      if (connected.bound.connector.manifest.capabilities?.cancel !== true) {
        return fail('unsupported-message', 'connector does not support cancel');
      }
      const settled = await settle(connected.bound);
      const cancelled = await eachInOrder(known(), async (submission) => {
        const rowsToCancel = open(submission, lang);
        if (!rowsToCancel.length) return {};
        const result = await callSubmission(connected.bound, record, submission, 'cancel', clean({ lang }));
        if (result.error) return result;
        if ('state' in result) submission.state = result.state;
        rowsToCancel.forEach((row) => setItem(row, { state: 'cancelled', vendorStatus: row.item.vendorStatus }));
        return {};
      });
      return settled.error ? settled : cancelled;
    }),
  };
}
