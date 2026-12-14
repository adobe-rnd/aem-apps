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
import {
  FILTERS, buildEntry, filterEntries, formatDetail, formatLogText, hasLongBody, scrubSecrets,
} from './log-model.js';

const MAX_ENTRIES = 1000;
const FILTER_LABELS = {
  all: 'All', errors: 'Errors', egress: 'Egress', connector: 'Connector logs', core: 'Core',
};

const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  kids.forEach((k) => node.append(k));
  return node;
};

export default function createLogPanel({ getInfo, getSecrets }) {
  const entries = [];
  const open = new Set();
  const full = new Set();
  let filter = 'all';
  let seq = 0;

  const list = el('ol', { className: 'tt-log-list' });
  const filterBar = el('div', { className: 'tt-log-filters', role: 'group', ariaLabel: 'Log filters' });
  const root = el('section', { className: 'tt-log', id: 'tt-log' });

  function entryNode(entry) {
    const isOpen = open.has(entry.id);
    const head = el('button', { type: 'button', className: 'tt-log-head' });
    head.append(
      el('span', { className: 'tt-log-time', textContent: entry.time.slice(11, 23) }),
      el('span', { className: 'tt-log-type', textContent: entry.type }),
      el('span', { className: 'tt-log-summary', textContent: entry.summary }),
    );
    head.setAttribute('aria-expanded', String(isOpen));
    head.addEventListener('click', () => {
      if (open.has(entry.id)) open.delete(entry.id);
      else open.add(entry.id);
      // eslint-disable-next-line no-use-before-define
      render();
    });
    const li = el('li', { className: `tt-log-entry tt-sev-${entry.severity}` }, head);
    li.dataset.id = entry.id;
    if (isOpen) {
      const showAll = full.has(entry.id);
      li.append(el('pre', { className: 'tt-log-detail', textContent: formatDetail(entry.detail, { full: showAll }) }));
      if (hasLongBody(entry.detail)) {
        li.append(el('button', {
          type: 'button',
          className: 'tt-link',
          textContent: showAll ? 'Truncate bodies' : 'Show all',
          onclick: () => {
            if (full.has(entry.id)) full.delete(entry.id);
            else full.add(entry.id);
            // eslint-disable-next-line no-use-before-define
            render();
          },
        }));
      }
    }
    return li;
  }

  function render() {
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.textContent = '';
    const shown = filterEntries(entries, filter);
    if (!shown.length) list.append(el('li', { className: 'tt-log-empty', textContent: 'No log entries.' }));
    shown.forEach((e) => list.append(entryNode(e)));
    if (atBottom) list.scrollTop = list.scrollHeight;
    filterBar.querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.filter === filter));
    });
  }

  function add(kind, data, extra = {}) {
    seq += 1;
    const entry = buildEntry({
      kind, data, id: seq, ...extra,
    });
    entries.push(entry);
    if (entries.length > MAX_ENTRIES) entries.shift();
    render();
    return entry.id;
  }

  function reveal(id) {
    filter = 'all';
    open.add(id);
    render();
    list.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'center' });
    root.scrollIntoView({ block: 'nearest' });
  }

  function info() {
    return { ...getInfo(), time: new Date().toISOString() };
  }

  async function copy(button) {
    const text = formatLogText(entries, info(), getSecrets());
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Copy failed';
    }
    setTimeout(() => { button.textContent = 'Copy log'; }, 2000);
  }

  function download() {
    const json = scrubSecrets(JSON.stringify({ info: info(), entries }, null, 2), getSecrets());
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = el('a', { href: url, download: `translation-tester-log-${Date.now()}.json` });
    a.click();
    URL.revokeObjectURL(url);
  }

  FILTERS.forEach((f) => {
    const b = el('button', { type: 'button', textContent: FILTER_LABELS[f], onclick: () => { filter = f; render(); } });
    b.dataset.filter = f;
    filterBar.append(b);
  });
  const copyButton = el('button', { type: 'button', textContent: 'Copy log' });
  copyButton.addEventListener('click', () => copy(copyButton));
  root.append(
    el('h2', { textContent: 'Log' }),
    el('div', { className: 'tt-log-actions' }, copyButton, el('button', { type: 'button', textContent: 'Download log', onclick: download }), el('button', {
      type: 'button',
      textContent: 'Clear',
      onclick: () => {
        entries.length = 0;
        open.clear();
        full.clear();
        render();
      },
    })),
    filterBar,
    list,
  );
  render();

  return {
    element: root, add, reveal, entries,
  };
}
