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
 * The Info panel's Metadata tab, under the record's schema name and title (ui/info): the model's
 * own metadata fields (x-metadata, see core/model/metadata-schema.js), then its governance form
 * (x-governance) if it names one. Delivered fields are saved in the record's own metadata,
 * through the record's form; internal ones beside it, at /.metadata/<path>, never published.
 */
import { createEngine } from '../../../../deps/da-sc-sdk/dist/index.js';
import {
  changedMetadata, metadataFieldsOf, metadataValues, splitMetadata,
} from '../../core/model/metadata-schema.js';
import { annotatedFields } from '../../core/model/annotations.js';
import { ensureRecord, readInternalMetadata, saveInternalMetadata } from '../../adapters/beside-record.js';
import { startLiveForm } from '../form/live.js';

const $ = (id) => document.getElementById(id);
const INTERNAL_SAVE_MS = 600;

/**
 * Governance metadata (schema "x-governance"): a record of the governance schema at
 * /.governance/<path>, edited in its own tab, saved to DA source only, never previewed,
 * published or delivered. Null when the model names none.
 */
function governanceForm({ daFetch, token }, doc, schema) {
  const schemaName = schema?.['x-governance'];
  if (typeof schemaName !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(schemaName)) return null;
  return async (container) => {
    container.append($('governance'));
    $('governance').hidden = false;
    const govDoc = { ...doc, path: `/.governance${doc.path}` };
    const status = $('governance-status');
    status.textContent = 'Loading…';
    await ensureRecord(daFetch, govDoc, schemaName);
    await startLiveForm({
      doc: govDoc,
      daFetch,
      token,
      sourceOnly: true,
      els: {
        form: $('governance-form'), status, preview: document.createElement('button'), publish: document.createElement('button'),
      },
      onDraft: () => {},
      onPublished: () => {},
    });
  };
}

/** Saves the internal fields a moment after the last change; the status line says how it went. */
function internalSaver(daFetch, doc, schemaName, status) {
  let timer = null;
  return (data) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const saved = await saveInternalMetadata(daFetch, doc, schemaName, data);
      if (saved.error) status.textContent = saved.error;
      else if (saved.ok) status.textContent = 'Internal metadata saved: never published';
      else status.textContent = `Couldn't save the internal metadata (${saved.status ?? 'offline'}). Edit a field to try again.`;
    }, INTERNAL_SAVE_MS);
  };
}

/**
 * EW's form (ui/form) for the model's metadata fields; each change goes to the record's own
 * metadata (delivered fields) or to the internal save.
 */
function metadataForm({
  own, live, doc, internalData, status, saveInternal,
}) {
  let current = internalData;
  let form = null;
  const engine = createEngine({
    schema: own.schema,
    document: {
      metadata: { schemaName: live.schemaName },
      data: metadataValues(own.fields, live.metadata(), current),
    },
    onChange: () => {
      form?.refresh();
      const { delivered, internal } = splitMetadata(own.fields, engine.getState().document.data);
      const lost = changedMetadata(delivered, live.metadata())
        .filter((key) => !live.setMetadata(key, delivered[key]));
      if (lost.length) status.textContent = `This version of the form can't save ${lost.join(', ')} in the record's metadata yet.`;
      else if (Object.keys(delivered).length) status.textContent = 'Saved with the record';
      if (JSON.stringify(internal) !== JSON.stringify(current)) {
        current = internal;
        saveInternal(internal);
      }
    },
  });
  form = Object.assign(document.createElement('sc-form'), {
    engine, doc, fields: annotatedFields(own.schema),
  });
  return form;
}

/** The model's own metadata fields as a form; each change is saved where its field is kept. */
async function ownMetadataForm({ daFetch }, doc, live, own, container) {
  const hasInternal = own.fields.some((f) => f.internal);
  const internalData = hasInternal ? await readInternalMetadata(daFetch, doc) : {};
  const heading = Object.assign(document.createElement('h3'), { className: 'info-subhead', textContent: own.schema.title });
  const form = Object.assign(document.createElement('form'), { className: 'live-form', noValidate: true });
  const status = Object.assign(document.createElement('p'), { className: 'status', role: 'status' });
  container.append(heading, form, status);
  const saveInternal = internalSaver(daFetch, doc, live.schemaName, status);
  form.replaceChildren(metadataForm({
    own, live, doc, internalData, status, saveInternal,
  }));
}

/**
 * @param {{ daFetch: Function, token: string }} access the signed-in fetch and token
 * @param {{ org: string, site: string, path: string }} doc
 * @param {object} live the record's live form (ui/form/live.js)
 * @returns {(container: HTMLElement) => Promise<void>}
 */
export default function metadataTab(access, doc, live) {
  const own = metadataFieldsOf(live.schema);
  const governance = governanceForm(access, doc, live.schema);
  return async (container) => {
    if (own) await ownMetadataForm(access, doc, live, own, container);
    if (governance) await governance(container);
    if (!own && !governance) {
      container.append(Object.assign(document.createElement('p'), {
        className: 'info-note',
        textContent: `The ${live.schema.title || live.schemaName} model has no metadata fields yet. Add them in Schema Editor: a component of the model, picked as its Metadata fields; each field is delivered with the record or kept internal.`,
      }));
    }
  };
}
