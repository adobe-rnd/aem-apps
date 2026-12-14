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
import { redactHeaders, summarize } from './util.js';

export const BODY_LIMIT = 2000;
export const FILTERS = ['all', 'errors', 'egress', 'connector', 'core'];
const BODY_KEYS = ['body', 'requestBody', 'responseBody'];
const CORE_LOG_TYPES = { 'core-info': 'info', 'core-warn': 'warn', 'core-error': 'error' };
const DA_KINDS = ['ensure', 'copy', 'dnt-config', 'prepare'];

export function truncateText(text, limit = BODY_LIMIT) {
  if (typeof text !== 'string' || text.length <= limit) return text;
  return `${text.slice(0, limit)}... [${text.length - limit} more chars]`;
}

export function truncateBodies(detail, limit = BODY_LIMIT) {
  if (Array.isArray(detail)) return detail.map((d) => truncateBodies(d, limit));
  if (!detail || typeof detail !== 'object') return detail;
  return Object.fromEntries(Object.entries(detail).map(([k, v]) => {
    if (BODY_KEYS.includes(k) && typeof v === 'string') return [k, truncateText(v, limit)];
    return [k, truncateBodies(v, limit)];
  }));
}

export function hasLongBody(detail, limit = BODY_LIMIT) {
  if (Array.isArray(detail)) return detail.some((d) => hasLongBody(d, limit));
  if (!detail || typeof detail !== 'object') return false;
  return Object.entries(detail).some(([k, v]) => (BODY_KEYS.includes(k) && typeof v === 'string'
    ? v.length > limit : hasLongBody(v, limit)));
}

export function scrubSecrets(text, secrets = []) {
  return secrets
    .filter((s) => typeof s === 'string' && s.length >= 4)
    .reduce((out, s) => out.split(s).join('[redacted]'), text);
}

function errorText(error) {
  return `${error.code ?? 'error'}: ${error.message ?? ''}`;
}

function egressDetail(data) {
  return {
    ...data,
    headers: data.headers ? redactHeaders(data.headers) : undefined,
  };
}

function classify(kind, data) {
  if (kind.startsWith('call:')) {
    return { type: 'core-call', severity: 'info', summary: kind.slice(5) };
  }
  if (kind.startsWith('result:')) {
    const name = kind.slice(7);
    if (data?.error) return { type: 'core-result', severity: 'error', summary: `${name} failed, ${errorText(data.error)}` };
    return { type: 'core-result', severity: 'info', summary: `${name} ok` };
  }
  if (kind === 'egress') {
    return { type: 'egress-request', severity: 'info', summary: `${data.method} ${data.url}` };
  }
  if (kind === 'egress-response') {
    const bad = data.status >= 400;
    return {
      type: 'egress-response',
      severity: bad ? 'warn' : 'info',
      summary: `${data.status} ${data.method} ${data.url}`,
    };
  }
  if (kind === 'egress-failed') {
    return { type: 'egress-response', severity: 'error', summary: `failed ${data.method} ${data.url}: ${data.message}` };
  }
  if (kind in CORE_LOG_TYPES) {
    return { type: 'connector-log', severity: CORE_LOG_TYPES[kind], summary: data?.message ?? '' };
  }
  if (kind === 'app-error') {
    return { type: 'app-error', severity: 'error', summary: data?.message ?? '' };
  }
  if (kind === 'stale-response') {
    return { type: 'app-error', severity: 'warn', summary: `ignored stale ${data?.call} response` };
  }
  if (DA_KINDS.includes(kind)) {
    const failed = data?.error;
    return {
      type: 'da',
      severity: failed ? 'error' : 'info',
      summary: [kind, data?.path ?? data?.to ?? data?.action, data?.status].filter(Boolean).join(' '),
    };
  }
  return { type: 'da', severity: 'info', summary: kind };
}

export function buildEntry({
  kind, data, id = 0, now = new Date(), durationMs,
}) {
  const { type, severity, summary } = classify(kind, data);
  let detail;
  if (type.startsWith('egress')) detail = egressDetail(data);
  else if (type === 'core-result') detail = { result: summarize(data), durationMs };
  else if (type === 'core-call') detail = { input: summarize(data) };
  else detail = summarize(data);
  return {
    id, time: now.toISOString(), kind, type, severity, summary, detail,
  };
}

export function matchesFilter(entry, filter) {
  switch (filter) {
    case 'errors': return entry.severity === 'error' || entry.severity === 'warn';
    case 'egress': return entry.type.startsWith('egress');
    case 'connector': return entry.type === 'connector-log';
    case 'core': return entry.type === 'core-call' || entry.type === 'core-result';
    default: return true;
  }
}

export function filterEntries(entries, filter) {
  return entries.filter((e) => matchesFilter(e, filter));
}

export function formatDetail(detail, { full = false } = {}) {
  return JSON.stringify(full ? detail : truncateBodies(detail), null, 2);
}

export function formatLogText(entries, info = {}, secrets = []) {
  const head = [
    `connector: ${info.connectorId ?? 'none'} ${info.connectorVersion ?? ''}`.trim(),
    `org/site: ${info.org}/${info.site}`,
    `user agent: ${info.userAgent}`,
    `time: ${info.time}`,
    '',
  ];
  const lines = entries.map((e) => {
    const detail = e.detail === undefined ? '' : `\n${formatDetail(e.detail)}`;
    return `${e.time} [${e.severity}] ${e.type}: ${e.summary}${detail}`;
  });
  return scrubSecrets([...head, ...lines].join('\n'), secrets);
}
