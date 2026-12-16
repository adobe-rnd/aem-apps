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
 * Referenced records, edited in the right rail: a reference's Open puts that record's form in
 * the rail, over the page's, with a breadcrumb back (Page › Adventure section › Alpine), so the
 * author never leaves the page they're composing.
 *
 * - The referenced record is its own record: it autosaves, and has its own Preview and Publish.
 * - Its drafts go to the channel too, so the page shows the change as it's typed.
 * - One level is live at a time; a reference inside it opens one more level. Back closes the
 *   level (after its last save) and reopens the one before from DA.
 */
import { startLiveForm } from './live.js';
import { studioRecordUrl } from '../../adapters/shell.js';
import './nested-pane.js';

/** A record's name for the breadcrumb: its title, headline or name, else its slug. */
function nameOf(handle, path) {
  const data = handle?.draft?.() ?? {};
  const name = ['title', 'headline', 'name'].map((k) => data[k]).find((v) => typeof v === 'string' && v.trim());
  return name?.trim() || path.split('/').pop();
}

/** The trail the pane draws: ← Page, then each open record. */
function drawCrumbs(r) {
  r.els.pane.trail = r.stack.map(({ name }) => ({ name }));
}

/**
 * Closes the live level (after its last save), then opens stack[index] live. A reference it
 * opens goes one level deeper.
 */
async function showLevel(r, index) {
  const { els, doc, stack } = r;
  stack.length = index + 1;
  await r.current?.close();
  r.current = null;
  const { path } = stack[index];
  els.form.replaceChildren();
  els.status.textContent = 'Loading…';
  els.send.disabled = true;
  els.newTab.onclick = () => window.open(studioRecordUrl(doc.org, doc.site, path), '_blank', 'noopener');
  drawCrumbs(r);
  try {
    r.current = await startLiveForm({
      doc: { ...doc, path },
      daFetch: r.daFetch,
      token: r.token,
      repoConfig: r.repoConfig,
      els: {
        form: els.form, status: els.status, send: els.send,
      },
      onDraft: (data) => {
        r.onDraft(path, data);
        stack[index].name = nameOf(r.current, path);
        drawCrumbs(r);
      },
      onPublished: (tiers) => r.onPublished(path, tiers),
      onHistory: r.onHistory,
      openRecord: r.openNext,
    });
    stack[index].name = nameOf(r.current, path);
    drawCrumbs(r);
  } catch (error) {
    els.status.textContent = error.message;
  }
  r.onHistory();
}

/** Opens a referenced record in the rail, one level deeper. */
function openRecord(r, path) {
  if (typeof path !== 'string' || !path.startsWith('/')) return r.opening;
  r.opening = r.opening.then(async () => {
    if (r.stack.at(-1)?.path === path) return;
    r.stack.push({ path, name: path.split('/').pop() });
    r.els.pane.hidden = false;
    r.onToggle(true);
    await showLevel(r, r.stack.length - 1);
  });
  return r.opening;
}

/** Back to the page: the open record saves first. */
function closeAll(r) {
  if (!r.stack.length) return r.opening;
  r.opening = r.opening.then(async () => {
    r.stack.length = 0;
    await r.current?.close();
    r.current = null;
    r.els.pane.hidden = true;
    r.onToggle(false);
    r.onHistory();
  });
  return r.opening;
}

/**
 * @param {object} options
 * @param {{ pane, form, status, send, newTab }} options.els the rail; `pane` is an
 *   `sc-nested-pane`, `send` an `sc-send`
 * @param {object} options.doc the page's record { org, site, path }
 * @param {Function} options.daFetch
 * @param {string} options.token
 * @param {(path: string, data: object) => void} options.onDraft
 * @param {(path: string, tiers: string[]) => void} options.onPublished
 * @param {(open: boolean) => void} options.onToggle the rail went to a record, or back to the page
 * @param {() => void} options.onHistory undo/redo availability changed
 */
export default function startNested(options) {
  // the open records ([{ path, name }], the last one live), its live form, and the queue
  const r = {
    ...options, stack: [], current: null, opening: Promise.resolve(),
  };
  r.openNext = (path) => openRecord(r, path); // a reference inside an open record
  r.els.pane.addEventListener('crumb-select', ({ detail: { level } }) => {
    if (level === -1) closeAll(r);
    else r.opening = r.opening.then(() => showLevel(r, level));
  });
  return {
    open: (path) => openRecord(r, path),
    closeAll: () => closeAll(r),
    /** The live form of the open record, or null when the rail shows the page. */
    current: () => r.current,
    isOpen: () => r.stack.length > 0,
  };
}
