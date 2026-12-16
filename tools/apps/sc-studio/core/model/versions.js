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
/** "Nov 30, 2026, 12:24 PM", or '' for no date. */
export function when(value) {
  const t = typeof value === 'number' ? value : Date.parse(value ?? '');
  if (!Number.isFinite(t) || t <= 0) return '';
  return new Date(t).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/** Published, Previewed or Draft, from AEM's status and when DA last saved the record. */
export function publishState(status, edited) {
  const time = (s) => Date.parse(s?.lastModified ?? '') || 0;
  const [previewed, published] = [time(status?.preview), time(status?.live)];
  if (published && published >= previewed && (!edited || published >= edited)) return { label: 'Published', tone: 'ok' };
  if (previewed && (!edited || previewed >= edited)) return { label: 'Previewed', tone: 'warn' };
  return { label: 'Draft', tone: 'muted' };
}

/**
 * People as Experience Workspace's file details name them (da-live shared/da-file-item/item.js):
 * the part of each email before the @, lowercased.
 * @param {(string | undefined)[]} emails
 */
export function shortNames(emails) {
  return emails.map((e) => e?.split('@')[0]).filter(Boolean).join(', ').toLowerCase();
}

/** The first and last versions from a version list in DA's shape (newest first or not). */
export function versionSpan(list) {
  const items = (Array.isArray(list) ? list : []).filter((v) => Number.isFinite(v?.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);
  const who = (v) => shortNames((v?.users ?? []).map((u) => u.email));
  return items.length
    ? {
      first: { at: items[0].timestamp, by: who(items[0]) },
      last: { at: items.at(-1).timestamp, by: who(items.at(-1)) },
    }
    : null;
}

/**
 * Version and Modified by, as Experience Workspace's file details show them (da-live
 * shared/da-file-item/item.js `fetchDaStatus`): the saved copies, each once, whichever store
 * keeps them, and who made the latest entry, by the name part of their email. Null when the
 * history couldn't be read.
 * @param {{ timestamp: number, url?: string, users?: { email: string }[] }[] | null} list
 * @returns {{ version: number, modifiedBy: string } | null}
 */
export function fileDetails(list) {
  if (!Array.isArray(list)) return null;
  const latest = list.reduce((a, b) => (!a || b.timestamp > a.timestamp ? b : a), null);
  return {
    version: new Set(list.map((v) => v.url).filter(Boolean)).size,
    modifiedBy: shortNames((latest?.users ?? []).map((u) => u.email)) || 'anonymous',
  };
}

/**
 * A version's date and time as Experience Workspace's Versions panel shows them
 * (da-live shared/utils.js `formatDate`): "Dec 10, 2026" and "3:59 PM".
 */
export function dateParts(at) {
  const d = new Date(at);
  return {
    date: d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }),
    time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
  };
}

/**
 * History rows (`versionRows`) as the Versions timeline lists them, as da-live's
 * shared/version/helpers.js `buildDisplayItems`: each saved version on its own, and the edits
 * between two of them as one group. With `email`, only that person's versions and edits.
 * @param {{ at: number, emails: string[], url: string }[]} rows newest first
 * @param {string} [email]
 * @returns {({ version: object } | { audits: object[] })[]}
 */
export function timelineItems(rows, email) {
  const mine = (r) => !email || r.emails.includes(email);
  return rows.filter(mine).reduce((items, row) => {
    const last = items.at(-1);
    if (row.url) items.push({ version: row });
    else if (last?.audits) last.audits.push(row);
    else items.push({ audits: [row] });
    return items;
  }, []);
}

/**
 * The saved versions on either side of a group of edits, which together show what the edits
 * changed: `before`, the newest saved before them (null if none was), and `after`, the oldest
 * saved after them (null: the record as it is now).
 * @param {object[]} rows every history row, newest first (unfiltered)
 * @param {object[]} audits the group's rows, newest first, from `rows`
 */
export function editSpan(rows, audits) {
  const newest = rows.indexOf(audits[0]);
  const oldest = rows.indexOf(audits.at(-1));
  return {
    before: rows.slice(oldest + 1).find((r) => r.url) ?? null,
    after: rows.slice(0, newest).findLast((r) => r.url) ?? null,
  };
}

/**
 * Two values of a field as [shared start, differing middle, shared end], so a comparison can
 * mark only what changed: one span per side, covering every difference between them.
 */
export function textChange(then, now) {
  let start = 0;
  while (start < then.length && start < now.length && then[start] === now[start]) start += 1;
  let end = 0;
  while (end < then.length - start && end < now.length - start
    && then.at(-1 - end) === now.at(-1 - end)) end += 1;
  const split = (s) => [s.slice(0, start), s.slice(start, s.length - end), s.slice(s.length - end)];
  return { then: split(then), now: split(now) };
}

/** A timeline item's stable key: a version's copy, or a group's oldest edit. */
export const timelineKey = (item) => (item.version ? item.version.url : `audit-${item.audits.at(-1).at}`);
