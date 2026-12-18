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
 * Page mode's records: the one open in the rail (its live form), its draft sent to the app as
 * it is typed, its history for Undo and Redo, and its versions for the Versions panel.
 */
import { startLiveForm } from '../form/live.js';
import { studioRecordUrl, schemaEditorUrl } from '../../adapters/shell.js';
import { recordTitle } from '../../core/model/record-helpers.js';
import startVersions from '../versions/controller.js';

const $ = (id) => document.getElementById(id);
const DRAFT_MS = 250;

/** The record's history, for the Versions panel: the same view as record mode's. */
function versionsFor({ state, post }, path, daFetch, reopen) {
  const { live } = state;
  return startVersions({
    doc: { org: state.org, site: state.site, path },
    daFetch,
    draft: () => live.draft(),
    saved: () => live.saved(),
    labelFor: (key) => live.schema?.properties?.[key]?.title || key,
    createVersion: (label) => live.createVersion(label),
    // the form and the app show the restored record; the rail stays on Versions
    onRestored: async () => {
      state.path = ''; // open it again, from the restored source
      await reopen(path);
      if (state.live) post('sc:draft', { path, data: state.live.draft() });
    },
  });
}

/** While the record opens: its file name, and no way on yet. */
function nameRecord(path) {
  Object.assign($('record-head'), {
    label: path.split('/').pop(), labelTitle: path, openHref: '', editHref: '',
  });
}

/** The record's name and its ways on: its model's editor, and the whole record in Studio. */
function describeRecord({ state }, path) {
  Object.assign($('record-head'), {
    label: recordTitle({ metadata: { title: state.live.title }, data: state.live.draft() }, path.split('/').pop()),
    // the record's model in Experience Workspace's schema editor
    editHref: schemaEditorUrl(state.org, state.site, state.live.schemaName),
    // the whole record in Studio's record mode (every field, its channels), on the same code
    openHref: studioRecordUrl(state.org, state.site, path, { from: state.href }),
  });
}

/**
 * @param {object} ctx page mode's context (page.js)
 * @returns {{ openRecord: (path: string) => Promise<void>, sendDraft: () => void,
 *   showHistory: () => void, showField: (field: string|null) => void }}
 */
export function createRecords(ctx) {
  const {
    state, header, els, post, connected,
  } = ctx;
  let draftTimer;

  function sendDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => state.live && post('sc:draft', { path: state.path, data: state.live.draft() }), DRAFT_MS);
  }

  function showHistory() {
    header.canUndo = Boolean(state.live?.canUndo());
    header.canRedo = Boolean(state.live?.canRedo());
  }

  /** Point at the field in the form: EW's form scrolls to it and marks it (ui/form). */
  function showField(field) {
    if (field) els.form.querySelector('sc-form')?.select(`/data/${field}`);
  }

  async function openRecord(path) {
    if (state.path === path && state.live) return;
    const { sdk, daFetch } = await connected;
    await state.live?.close();
    Object.assign(state, { live: null, path, versions: null });
    // the previous record's form is no longer connected: never leave it on screen
    els.form.replaceChildren();
    showHistory(); // history is per record
    $('live').classList.remove('empty');
    nameRecord(path);
    try {
      state.live = await startLiveForm({
        doc: { org: state.org, site: state.site, path },
        daFetch,
        token: sdk.token,
        repoConfig: state.repo,
        els,
        compact: true,
        onDraft: sendDraft,
        onPublished: () => {},
        onHistory: showHistory,
      });
      showHistory();
      state.versions = versionsFor(ctx, path, daFetch, openRecord);
      ctx.panels?.recordOpened();
      describeRecord(ctx, path);
    } catch (error) {
      els.status.textContent = error.message;
      state.path = '';
    }
  }

  return {
    openRecord, sendDraft, showHistory, showField,
  };
}
