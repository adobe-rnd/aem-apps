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
const ICONS = {
  pending: '○', running: '', ok: '✓', failed: '✗', skipped: '–', stopped: '■',
};
const BUILD_HINT = 'Build first: npm run build -w connectors/<id> in aem-translation-connectors. Chrome asks to "upload": the files stay in your browser.';

const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  kids.forEach((k) => node.append(k));
  return node;
};

export default function createRunPanel({
  onFolder, onGateway, onGatewayConnector, onRun, onContinue, onStop, onDiscard,
}) {
  const input = el('input', {
    id: 'connector-folder', type: 'file', multiple: true, hidden: true,
  });
  input.setAttribute('webkitdirectory', '');
  input.addEventListener('change', () => {
    const files = [...input.files];
    input.value = '';
    onFolder(files);
  });
  const note = el('small', { className: 'tt-folder-note' });
  const button = (text, fn, id, className = '') => el('button', {
    id, type: 'button', textContent: text, onclick: fn, className,
  });
  const choose = button('Choose dist folder…', () => input.click(), 'choose-folder');
  const fromGateway = button('Load from gateway', () => onGateway(), 'load-gateway');
  const picker = el('select', { id: 'gateway-connector', hidden: true });
  picker.addEventListener('change', () => onGatewayConnector(picker.value));
  const buildHint = el('small', { textContent: BUILD_HINT });
  const run = button('Run', onRun, 'run', 'tt-primary');
  const stop = button('Stop', onStop, 'stop');
  const resume = button('Continue', onContinue, 'continue');
  const discard = button('Discard', () => onDiscard(discard.dataset.id), 'discard');
  const connectorNote = el('div', { className: 'tt-note', hidden: true });
  const jobText = el('span');
  const jobNote = el('div', { className: 'tt-note tt-job-note', hidden: true }, jobText, resume, discard);
  const message = el('p', { className: 'tt-run-note', hidden: true }, 'Stopped');
  const list = el('ol', { className: 'tt-checklist' });
  const results = el('div', { className: 'tt-results', hidden: true });
  const folder = el(
    'div',
    { className: 'tt-folder' },
    el('div', { className: 'tt-controls' }, choose, fromGateway, picker, input, buildHint),
    note,
  );

  const link = ({ url, text, title }) => el('a', {
    href: url, target: '_blank', rel: 'noopener', textContent: text, title: title ?? '',
  });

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
    stage.links.forEach((l) => row.append(link(l)));
    const lines = [
      ...stage.details,
      ...stage.problems.map((p) => `${p.id}${p.lang ? ` (${p.lang})` : ''}: ${p.error.code} ${p.error.message ?? ''}`),
    ];
    if (lines.length) {
      row.append(el('details', { className: 'tt-stage-details' }, el('summary', { textContent: 'Details' }), el('pre', { textContent: lines.join('\n') })));
    }
    return row;
  }

  function renderResults(model) {
    results.textContent = '';
    results.hidden = !model;
    if (!model) return;
    const head = el('tr', {}, el('th', { textContent: 'File' }));
    model.langs.forEach((lang) => head.append(el('th', { textContent: lang })));
    const body = el('tbody');
    model.rows.forEach((row) => {
      const tr = el('tr', {}, el('td', { textContent: row.file }));
      row.cells.forEach((cell) => {
        tr.append(el('td', { className: `tt-cell-${cell.state}` }, link({
          url: cell.url, text: cell.state, title: cell.error?.message,
        })));
      });
      body.append(tr);
    });
    results.append(
      el('strong', { textContent: 'Results' }),
      el('table', { className: 'tt-table' }, el('thead', {}, head), body),
    );
  }

  return {
    connectorNote,
    folder,
    jobNote,
    controls: el('div', { className: 'tt-controls tt-run-controls' }, run, stop),
    progress: el('div', {}, message, list, results),
    setMode(gateway) {
      choose.hidden = gateway;
      buildHint.hidden = gateway;
      fromGateway.hidden = !gateway;
      if (!gateway) picker.hidden = true;
    },
    setConnectors(ids, selected) {
      picker.textContent = '';
      ids.forEach((id) => picker.append(el('option', { value: id, textContent: id })));
      picker.value = selected;
      picker.hidden = ids.length < 2;
    },
    setFolderNote(text, isError = false) {
      note.textContent = text;
      note.classList.toggle('tt-field-error', isError);
    },
    render(snap, {
      connectorText, jobSaved, resultsModel, blocked = false,
    }) {
      const running = snap.phase === 'running';
      connectorNote.hidden = !connectorText;
      connectorNote.textContent = connectorText;
      jobNote.hidden = !jobSaved;
      if (jobSaved) {
        jobText.textContent = jobSaved.text;
        discard.dataset.id = jobSaved.id;
      }
      resume.disabled = running || blocked;
      discard.disabled = running;
      choose.disabled = running;
      fromGateway.disabled = running;
      picker.disabled = running;
      run.disabled = running || blocked;
      stop.disabled = !running;
      message.hidden = snap.phase !== 'stopped';
      list.textContent = '';
      if (snap.phase !== 'idle') snap.stages.forEach((st) => list.append(stageRow(st)));
      renderResults(resultsModel);
    },
  };
}
