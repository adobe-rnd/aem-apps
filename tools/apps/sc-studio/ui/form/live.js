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
 * SC Editor's form: the record's form is Experience Workspace's own (<ew-form-fields>, in
 * ui/form), on Studio's structured content SDK engine, so Studio has the draft on every
 * keystroke and can send it to the channels as you type.
 *
 * The record's state lives in its store (core/session/store.js): saving, undo, Preview and
 * Publish. This view draws the form (ui/form), the state line and Send (ui/send) from the
 * store's bus, and sends the author's clicks to the store.
 */
import { createEngine } from '../../../../deps/da-sc-sdk/dist/index.js';
import getNx2 from '../shared/nx.js';
import chooseFragment from './fragment-picker.js';
import { fragmentFields } from '../../core/model/fragments.js';
import { taxonomySheet } from '../../adapters/site-data.js';
import imageSource from './image-source.js';
import { annotatedFields } from '../../core/model/annotations.js';
import { referenceFields, resolveReferences } from '../../core/model/references.js';
import { deliveredRecords } from '../../adapters/references.js';
import { isSourceBus } from '../../adapters/version-api.js';
import { localizedRecords, siteLocations } from '../../adapters/locales.js';
import { RecordStore } from '../../core/session/store.js';
import { createRecordRepository } from '../../adapters/record-repository.js';
import { studioRecordUrl } from '../../adapters/shell.js';
import '../send/send.js';
import './form.js';
import './form-toolbar.js';
import './json-view.js';

await import(`${getNx2()}/blocks/shared/segmented-btn/segmented.js`);

const VIEWS = [{ value: 'form', label: 'Editor' }, { value: 'json', label: 'JSON preview' }];
const PREVIEW = [['preview', 'Previewing']];
const PUBLISH = [['preview', 'Previewing'], ['live', 'Publishing']];

/**
 * The record with its references resolved, as delivery would return it (core/model/references.js):
 * the linked records read from the live tier, once each per open record.
 */
function resolvedJson(store, doc, daFetch, token) {
  const sourceBus = isSourceBus(daFetch, doc.org, doc.site).catch(() => false);
  // each link read in the record's own location first, then up its sources (adapters/locales.js)
  const recordOf = localizedRecords(
    deliveredRecords(doc, 'live', fetch, sourceBus),
    siteLocations(doc, token),
    doc.path,
  );
  const schemaOf = (name) => (name ? store.repository.loadSchema(name) : Promise.resolve(null));
  return () => resolveReferences(store.document, {
    schema: store.schema, recordOf, schemaOf, path: doc.path, depth: 2,
  });
}

/**
 * The JSON preview (optional: only where the page has one): every record opens on its form.
 * `reveal()` turns the Editor | JSON switch on, once the record has loaded. For a model with
 * reference fields the preview adds `references`, the linked records as delivery would resolve
 * them, after the record.
 */
function createJsonView({
  els, store, doc, daFetch, token, signal,
}) {
  let view = 'form';
  let resolve = null;
  let shown = 0; // the newest request wins when drafts arrive while a resolve is reading
  const showView = (next) => {
    view = next;
    if (!els.json) return;
    els.json.hidden = view === 'form';
    els.form.hidden = view !== 'form';
    if (els.jsonToggle) els.jsonToggle.value = view;
  };
  showView('form');
  // the record as Experience Workspace stores it ({ metadata, data }), read-only, coloured as
  // Schema Editor colours its Schema view (same tokenizer); with its references, if any
  async function showJson() {
    if (!els.json || els.json.hidden) return;
    const request = ++shown; // eslint-disable-line no-plusplus
    els.json.text = JSON.stringify(store.document, null, 2);
    if (!resolve) return;
    const out = await resolve();
    if (request === shown) els.json.text = JSON.stringify(out, null, 2);
  }
  function reveal() {
    if (!els.json || !els.jsonToggle) return;
    const refs = doc && referenceFields(store.schema).length > 0;
    if (refs) resolve = resolvedJson(store, doc, daFetch, token);
    els.jsonToggle.items = VIEWS;
    els.jsonToggle.hidden = false;
    els.jsonToggle.addEventListener('change', (e) => {
      showView(e.detail.value);
      showJson();
    }, { signal });
  }
  return { showJson, reveal };
}

/** The form's `<sc-form>`, drawn once the record has loaded; undo and redo draw it again. */
function createForm({
  store, doc, daFetch, token, els, repoConfig, openRecord, compact,
}) {
  let scForm = null;
  const refresh = () => scForm?.refresh(); // EW's form draws its own errors
  const draw = () => {
    if (scForm) {
      scForm.refresh();
      return;
    }
    scForm = Object.assign(document.createElement('sc-form'), {
      engine: store.engine,
      doc,
      fields: annotatedFields(store.schema),
      onOpen: openRecord,
      images: imageSource({ repoConfig, token, daFetch }),
      schemaName: store.schemaName,
      loadTaxonomy: (path) => taxonomySheet(doc, daFetch, path),
      fragments: fragmentFields(store.schema),
      chooseFragment: (label) => chooseFragment(`Choose a fragment: ${label}`, doc, token),
      compact,
    });
    els.form.replaceChildren(scForm);
  };
  return { draw, refresh };
}

/** What the store's bus tells the view: Send's state, history, drafts, and what was published. */
function subscribeToStore(store, { els, sourceOnly }, { json, form }, handlers) {
  const { bus } = store;
  // Send waits for a valid record, and for nothing else to run
  const showButtons = () => {
    els.send.disabled = sourceOnly || store.busy || store.errors > 0;
  };
  return [
    bus.busyState.subscribe(({ busy }) => {
      els.form.inert = busy;
      showButtons();
    }),
    bus.recordState.subscribe(showButtons),
    bus.historyState.subscribe(() => handlers.onHistory()),
    bus.draftEvent.subscribe((data) => {
      form.refresh();
      json.showJson();
      handlers.onDraft(data);
    }),
    bus.publishedEvent.subscribe((tiers) => handlers.onPublished(tiers)),
  ];
}

/** Send's source: the record's AEM status, and Preview (or Publish too) through the store. */
function sendSource(store) {
  return {
    status: async () => {
      const status = await store.repository.status();
      return status.ok ? status : null;
    },
    send: async (target) => {
      const { ok, error } = await store.publish(target === 'live' ? PUBLISH : PREVIEW);
      return { ok, error: error ?? 'Something else is still running. Try again in a moment.' };
    },
  };
}

/** What the caller gets: the record's state and actions, over the store. */
function liveHandle(store, form, listeners) {
  // undo and redo change fields the form doesn't watch: draw it again
  const step = (move) => {
    if (move()) form.draw();
  };
  return {
    store,
    undo: () => step(() => store.undo()),
    redo: () => step(() => store.redo()),
    canUndo: () => store.canUndo,
    canRedo: () => store.canRedo,
    schemaName: store.schemaName,
    schema: store.schema,
    title: store.title,
    draft: () => store.draft,
    /** The record's metadata ({ schemaName, title, … the model's delivered metadata fields }). */
    metadata: () => store.metadata,
    /** Sets one of the model's delivered metadata fields; false if the SDK didn't keep it. */
    setMetadata: (key, value) => store.setMetadata(key, value),
    /** A value typed outside the form (page mode's inline editing); the SDK validates it. */
    setField: (pointer, value) => store.setField(pointer, value),
    /** For page mode's Publish: wait for the last save. */
    saved: () => store.saved(),
    /** Saves a version once the last save is done (Versions' Save version and Restore). */
    createVersion: (label) => store.createVersion(label),
    errors: () => store.errors,
    /** The fields with a validation error, as pointers (/data/sections/2/heading). */
    errorPointers: () => store.errorPointers,
    /** After page mode's Publish, which saved a version: take its saved time, redraw the state. */
    refresh: () => store.refresh(),
    /** Stop listening, then wait for the last save, before another record opens. */
    close: () => {
      listeners.abort();
      return store.close();
    },
  };
}

export async function startLiveForm({
  doc, daFetch, token, els, onDraft, onPublished, onHistory = () => {},
  // the narrow rail of page mode: the form leaves out its own title for the record
  compact = false,
  // a reference's Open button: the record in Studio, in a new tab, so this one stays open.
  // (Studio runs in EW's frame on another origin: it can't change the EW page's own URL.)
  openRecord = (path) => { window.open(studioRecordUrl(doc.org, doc.site, path), '_blank', 'noopener'); },
  // governance records: saved to source only, never previewed or published
  sourceOnly = false,
  // the site's AEM Assets repository, for image fields in Experience Workspace's form
  repoConfig = null,
  // a new record (Helix 6) as its author started it: its model chosen, saved on the first edit
  start = undefined,
}) {
  const store = new RecordStore({
    repository: createRecordRepository({ ...doc, daFetch, token }),
    createEngine,
    sourceOnly,
  });
  // close() removes these, so page mode can switch records without stacking listeners
  const listeners = new AbortController();
  const { signal } = listeners;
  const offs = [];
  signal.addEventListener('abort', () => offs.forEach((off) => off()));

  const json = createJsonView({
    els, store, doc, daFetch, token, signal,
  });
  offs.push(store.bus.statusState.subscribe(({ text }) => { els.status.textContent = text; }));

  try {
    await store.load({ start });
  } catch (error) {
    listeners.abort(); // the caller shows the error
    throw error;
  }
  const form = createForm({
    store, doc, daFetch, token, els, repoConfig, openRecord, compact,
  });
  json.reveal();
  offs.push(...subscribeToStore(store, { els, sourceOnly }, { json, form }, {
    onDraft, onPublished, onHistory,
  }));

  // Changed elsewhere (e.g. EW's form editor) while Studio was in the background: reload.
  // On the tab becoming visible, not on window focus: focus also returns from the channel
  // frame on every click there, and the check's inert form would swallow the next click.
  document.addEventListener('visibilitychange', async () => {
    if (!document.hidden && await store.changedElsewhere()) window.location.reload();
  }, { signal });

  els.form.addEventListener('submit', (e) => e.preventDefault(), { signal }); // fields save as you type
  /** @type {import('../send/send.js').SendSource} */
  els.send.source = sendSource(store);

  form.draw();
  await store.showPublishState();
  return liveHandle(store, form, listeners);
}
