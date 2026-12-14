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
import { daEditUrl } from './util.js';

const ICONS = {
  pending: '○', running: '', ok: '✓', failed: '✗', paused: '⏸', skipped: '–', stopped: '■',
};
const HELP = "Choose your connector's dist folder (connectors/<id>/dist) or the connector folder. Chrome asks to 'upload' — files stay in your browser. Rebuilt? Choose it again.";

const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  kids.forEach((k) => node.append(k));
  return node;
};

export default function createRunPanel({
  onFolder, onRun, onContinue, onStop, onNewJob, onDiscard,
}) {
  const input = el('input', { id: 'connector-folder', type: 'file', multiple: true });
  input.setAttribute('webkitdirectory', '');
  input.addEventListener('change', () => onFolder([...input.files]));
  const note = el('small', { className: 'tt-folder-note' });
  const button = (text, fn, id) => el('button', {
    id, type: 'button', textContent: text, onclick: fn,
  });
  const run = button('Run', onRun, 'run');
  const resume = button('Continue', onContinue, 'continue');
  const stop = button('Stop', onStop, 'stop');
  const newJob = button('New job', onNewJob, 'new-job');
  const message = el('p', { className: 'tt-run-note', hidden: true });
  const saved = el('div', { className: 'tt-saved', hidden: true });
  const list = el('ol', { className: 'tt-checklist' });
  const done = el('div', { className: 'tt-run-done', hidden: true });
  const element = el(
    'section',
    { className: 'tt-run' },
    el('label', { className: 'tt-field' }, el('span', { textContent: 'Connector folder' }), input, el('small', { textContent: HELP }), note),
    saved,
    el('div', { className: 'tt-controls tt-run-controls' }, run, resume, stop, newJob),
    message,
    list,
    done,
  );

  function stageRow(stage) {
    const failed = stage.status === 'failed';
    const text = failed && stage.error ? `${stage.error.code}: ${stage.summary}` : stage.summary;
    const row = el(
      'li',
      { className: `tt-stage tt-stage-${stage.status}` },
      el('span', { className: 'tt-stage-icon', textContent: ICONS[stage.status] }),
      el('strong', { textContent: `${stage.label}:` }),
      el('span', { className: 'tt-stage-text', textContent: text }),
    );
    row.dataset.stage = stage.id;
    const lines = [
      ...stage.details,
      ...stage.problems.map((p) => `${p.id}${p.lang ? ` (${p.lang})` : ''}: ${p.error.code} ${p.error.message ?? ''}`),
    ];
    if (lines.length) {
      row.append(el('details', { className: 'tt-stage-details' }, el('summary', { textContent: 'Details' }), el('pre', { textContent: lines.join('\n') })));
    }
    return row;
  }

  function renderDone(snap, daLinks) {
    done.textContent = '';
    done.hidden = snap.phase !== 'done';
    if (done.hidden) return;
    done.append(el('strong', { textContent: 'Done' }));
    const links = el('ul');
    snap.pages.forEach((p) => {
      const href = daEditUrl(daLinks.org, daLinks.site, p.path);
      links.append(el('li', {}, el('a', {
        href, target: '_blank', rel: 'noopener', textContent: `${p.lang} ${p.path}`,
      })));
    });
    done.append(links);
  }

  function renderSaved({ rows, messages }, disabled) {
    saved.textContent = '';
    saved.hidden = !rows.length;
    if (!rows.length) return;
    const jobs = el('ul', { className: 'tt-saved-list' });
    rows.forEach((r) => {
      const discard = el('button', {
        type: 'button', textContent: 'Discard', disabled, onclick: () => onDiscard(r.id),
      });
      discard.dataset.id = r.id;
      jobs.append(el(
        'li',
        {},
        el('strong', { textContent: r.id }),
        el('span', { textContent: ` started ${r.started}: ${r.progress}` }),
        discard,
      ));
    });
    saved.append(el('h3', { textContent: 'Saved jobs' }), jobs);
    messages.forEach((text) => saved.append(el('p', { className: 'tt-saved-note', textContent: text })));
  }

  return {
    element,
    setFolderNote(text, isError = false) {
      note.textContent = text;
      note.classList.toggle('tt-field-error', isError);
    },
    render(snap, {
      showContinue, canContinue, hasJob, org, site, savedJobs,
    }) {
      const running = snap.phase === 'running';
      renderSaved(savedJobs, running);
      run.disabled = running;
      resume.hidden = !showContinue;
      resume.disabled = running || !canContinue;
      stop.disabled = !running;
      newJob.disabled = running || !hasJob;
      message.hidden = !snap.note && snap.phase !== 'stopped';
      message.textContent = snap.phase === 'stopped' ? 'Stopped' : snap.note;
      list.textContent = '';
      if (snap.phase !== 'idle') snap.stages.forEach((s) => list.append(stageRow(s)));
      renderDone(snap, { org, site });
    },
  };
}
