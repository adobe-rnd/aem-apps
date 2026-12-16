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
const DATE = { year: 'numeric', month: 'short', day: 'numeric' };
const TIME = { hour: 'numeric', minute: '2-digit' };

/** Epoch ms as da.live browse shows it, "Dec 1, 2026 11:33 AM"; empty without a timestamp. */
export function formatDate(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  return `${date.toLocaleDateString([], DATE)} ${date.toLocaleTimeString([], TIME)}`;
}

export function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** What the UI calls each lint severity: blocking ones are just "issues". */
export const SEVERITY_NAME = Object.freeze({ error: 'issue', warning: 'warning', info: 'note' });

/** "2 issues", "1 warning", "3 notes". */
export function severityCount(severity, count) {
  return plural(count, SEVERITY_NAME[severity] ?? severity);
}

/** Where a change to a component used `count` times applies: "both uses", … */
export function usesPhrase(count) {
  if (count === 2) return 'both uses';
  return count > 2 ? `all ${count} uses` : 'every use';
}

/** How often a component is used: "in 1 case", "in 3 cases". */
export function usedIn(count) {
  return `in ${plural(count, 'case')}`;
}

export function usageLabel(count) {
  return count ? `Used ${usedIn(count)}` : 'Not used';
}

const isApple = () => /mac|iphone|ipad/i.test(navigator.userAgentData?.platform ?? navigator.userAgent);

export const modKey = () => (isApple() ? '⌘' : 'Ctrl+');
