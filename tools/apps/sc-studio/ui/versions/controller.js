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
 * A record's Versions view, the same in both modes (SC Editor's Info panel and the visual
 * editor's Versions panel): the `sc-versions` element (ui/versions), fed the record's history
 * from Experience Workspace or, for sites moved to Helix 6, the Source Bus. Restoring first saves
 * the record as it is now as a version, so a restore can itself be undone. A copy is kept only
 * when a version is created: the (+) does that, and so does Publish.
 */
import { changedFields, versionRows } from '../../core/model/record-helpers.js';
import versionApi from '../../adapters/version-api.js';
import './versions.js';

const fieldChanges = (labelFor, then, now) => changedFields(then, now)
  .map((d) => ({ label: labelFor(d.key), then: d.then, now: d.now }));

/** @returns {import('./versions.js').VersionSource} the history, and what each version changed */
function createSource({
  api, draft, labelFor, create, onRestored,
}) {
  return {
    list: async () => {
      const list = await api.list();
      return list && versionRows(list);
    },
    create,
    async compare(row) {
      const { data } = await api.record(row.url);
      return fieldChanges(labelFor, data, draft());
    },
    async changes(before, after) {
      const [then, now] = await Promise.all([
        api.record(before.url).then((j) => j.data),
        after ? api.record(after.url).then((j) => j.data) : draft(),
      ]);
      return fieldChanges(labelFor, then, now);
    },
    async restore(row) {
      const source = await api.read(row.url);
      if (!await create('Before restore')) throw new Error('Couldn\'t save the current record first, so nothing was restored.');
      // to the store the site reads: Experience Workspace's, or the Source Bus for Helix 6 sites
      const r = await api.write(source);
      if (!r.ok) throw new Error(`Couldn't restore (${r.status}).`);
      // the caller redraws its views from the restored record; else Studio reloads from it
      if (onRestored) await onRestored();
      else window.location.reload();
    },
  };
}

/**
 * @param {object} o
 * @param {{ org: string, site: string, path: string }} o.doc
 * @param {(url: string, opts?: object) => Promise<Response>} o.daFetch
 * @param {() => object} o.draft the record's data as it is now
 * @param {() => Promise<void>} o.saved resolves when the live form's pending save is done
 * @param {(key: string) => string} o.labelFor a field's title, for the comparison
 * @param {(label: string) => Promise<boolean>} [o.createVersion] the live form's, which also
 *   keeps its change watcher from reloading for the version's new last-saved time
 * @param {() => Promise<void>} [o.onRestored] after a restore; reloads Studio when not given
 * @returns {{ render: (container: HTMLElement, o?: { email?: string }) => void }}
 */
export default function startVersions({
  doc, daFetch, draft, saved, labelFor, createVersion, onRestored,
}) {
  const api = versionApi({ ...doc, daFetch });

  async function create(label) {
    if (createVersion) return createVersion(label);
    await saved();
    return api.create(label);
  }

  const source = createSource({
    api, draft, labelFor, create, onRestored,
  });

  /** Draws the view in a container, or reads the history again if it's already there. */
  function render(container, { email = '' } = {}) {
    let el = container.querySelector(':scope > sc-versions');
    if (!el) {
      el = document.createElement('sc-versions');
      container.replaceChildren(el);
    }
    el.email = email;
    if (el.source === source) el.refresh();
    else el.source = source;
  }

  return { render };
}
