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
 * Send's rules, as Experience Workspace's Send (nx2 blocks/ew-actions): the "unpublished
 * changes" badge, what each destination card shows, and its relative time (nx2 utils/format.js).
 */

/** Previewed content that isn't on live yet: never published, or previewed since. */
export function hasUnpublished(status) {
  const { preview, live } = status ?? {};
  if (preview?.status !== 200) return false;
  if (live?.status !== 200) return true;
  const [previewed, published] = [preview, live].map((env) => Date.parse(env.lastModified || ''));
  return Number.isFinite(previewed) && Number.isFinite(published) && previewed > published;
}

/**
 * A destination card ('preview' or 'live'): whether AEM has the record there, its URL, and when.
 * @returns {{ ok: boolean, url: string | null, time: string | null }}
 */
export function deployCard(status, kind) {
  const env = status?.[kind];
  if (!env) return { ok: false, url: null, time: null };
  return { ok: env.status === 200, url: env.url || null, time: env.lastModified || null };
}

/** "Today at 09:05", "Yesterday at 23:30" or "3 Nov, 08:00"; null for no date. */
export function relativeTime(value, now = new Date()) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, now)) return `Today at ${time}`;
  if (sameDay(date, yesterday)) return `Yesterday at ${time}`;
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

/**
 * Page mode: one record on the page against a destination ('preview' or 'live'), from when
 * Experience Workspace last saved it (`edited`, ms) and AEM's times (`preview`, `live`).
 * @returns {'never' | 'changed' | 'done'}
 */
export function itemState(item, kind) {
  const at = Date.parse(item[kind] ?? '') || 0;
  if (!at) return 'never';
  return item.edited > at ? 'changed' : 'done';
}

/** Page mode's line on a destination card: how many of the page's records still need it. */
export function itemsSummary(items, kind) {
  if (!items.length) return 'No records on this page';
  const noun = (n) => `${n} ${n === 1 ? 'record' : 'records'}`;
  const states = items.map((item) => itemState(item, kind));
  const pending = states.filter((s) => s !== 'done');
  const verb = kind === 'live' ? 'published' : 'previewed';
  if (!pending.length) return `All ${noun(items.length)} ${verb}`;
  const how = pending.every((s) => s === 'changed')
    ? `changed since ${kind === 'live' ? 'publish' : 'preview'}`
    : `not ${verb}`;
  return `${pending.length} of ${noun(items.length)} ${how}`;
}

/**
 * What page mode's Send says once it has run, for the records the author chose.
 * @param {object} o
 * @param {'preview'|'live'} o.target
 * @param {number} o.requested how many records were chosen
 * @param {number} o.ready how many of them could be sent (the rest had errors to fix)
 * @param {number} o.blocked how many had errors
 * @param {number} o.failed how many of those sent failed in AEM
 * @returns {{ ok: true, toast: string } | { ok: false, error: string }}
 */
export function sendOutcome({
  target, requested, ready, blocked, failed,
}) {
  const noun = (n) => `${n} ${n === 1 ? 'record' : 'records'}`;
  const done = target === 'live' ? 'published' : 'previewed';
  if (blocked) return { ok: false, error: `Fix the highlighted fields first: ${noun(blocked)} of ${requested} weren't ${done}.` };
  if (failed) return { ok: false, error: `${failed} of ${noun(requested)} couldn't be ${done}. Try again.` };
  return { ok: true, toast: `${noun(ready)} ${done}` };
}
