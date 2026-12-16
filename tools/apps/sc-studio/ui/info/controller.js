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
 * Record mode's Info, Versions, Locales and References: views of the tool panel
 * (ui/tool-panel/controller.js), as the Content Fragment editor's right panel has them. The Info
 * view is the `sc-info` element (ui/info): Basic, the record's details as Experience Workspace
 * shows a file's, and Metadata, the record's own metadata and the model's metadata and governance
 * forms.
 */
import versionApi, { isSourceBus } from '../../adapters/version-api.js';
import { aemStatus } from '../../adapters/aem-admin.js';
import { readListing } from '../../adapters/site-files.js';
import { lastModifiedOf } from '../../core/model/record-helpers.js';
import { recordExt } from '../../core/model/record-json.js';
import {
  fileDetails, publishState, shortNames, versionSpan,
} from '../../core/model/versions.js';
import './info.js';

const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return el;
};

/** AEM's status for one environment, as the Info view shows it: when, by whom and where. */
const aemEnv = (env) => (env?.lastModified
  ? { at: env.lastModified, by: shortNames([env.lastModifiedBy]), url: env.url ?? '' }
  : null);

/** What AEM, the record's history and its folder say of it, as the Info view's details. */
async function readDetails({ doc, daFetch, token }) {
  const { org, site, path } = doc;
  const folder = path.slice(0, path.lastIndexOf('/'));
  const bus = await isSourceBus(daFetch, org, site).catch(() => false);
  const [status, versions, listing] = await Promise.all([
    aemStatus(daFetch, token, { org, site, path }, { sourceBus: bus }),
    versionApi({
      org, site, path, daFetch,
    }).list().catch(() => null),
    readListing(daFetch, { org, site }, folder).then((l) => (l.ok ? l.body : null)),
  ]);
  const edited = lastModifiedOf(listing, path, recordExt(bus)) ?? null;
  const counts = fileDetails(versions);
  return {
    status: publishState(status, edited ?? 0),
    version: counts?.version ?? '—',
    modifiedBy: counts?.modifiedBy ?? '—',
    first: versionSpan(versions)?.first ?? null,
    edited,
    preview: aemEnv(status?.preview),
    live: aemEnv(status?.live),
    unauthorized: Boolean(status?.unauthorized),
  };
}

/**
 * @param {object} o
 * @param {{ org: string, site: string, path: string }} o.doc
 * @param {(url: string, opts?: object) => Promise<Response>} o.daFetch
 * @param {string} o.token for AEM's status (the content source token)
 * @param {{ name: string, title: string, url: string }} o.model
 * @param {() => string} o.title the record's title
 * @param {() => { schemaName: string, title: string }} o.metadata the record's own metadata
 * @param {(container: HTMLElement) => Promise<void>} o.governance renders the model's
 *   metadata and governance forms into the Metadata tab
 * @param {Object<string, { title: string, render: Function }>} o.views the other views
 *   (versions, locales, references): `render(el)` draws one each time it is shown
 * @returns {{ id: string, label: string, el: HTMLElement, onShow: () => void }[]} the views,
 *   for the tool panel: Info first
 */
export default function startInfo({
  doc, daFetch, token, model, title, metadata, governance, views: extra = {},
}) {
  const { org, site, path } = doc;
  const info = document.createElement('sc-info');
  const forms = make('div', { slot: 'metadata' });
  info.append(forms);
  let formsStarted = false;
  info.addEventListener('tab', (e) => {
    if (e.detail.tab !== 'metadata' || formsStarted) return;
    formsStarted = true;
    governance(forms).catch((error) => forms.append(make('p', { className: 'info-note', textContent: error.message })));
  });

  async function refresh() {
    // what is known now; the rest reads "Checking" until AEM and the history answer
    const known = {
      title: title(), location: `/${org}/${site}${path}`, model, metadata: metadata(),
    };
    info.details = info.details ? { ...info.details, ...known } : known;
    const details = await readDetails({ doc, daFetch, token });
    info.details = { ...known, ...details };
  }

  return [
    {
      id: 'info', label: 'Info', el: make('div', { className: 'info-view' }, info), onShow: refresh,
    },
    ...Object.entries(extra).map(([id, v]) => {
      const el = make('div', { className: 'info-body info-view' });
      return {
        id, label: v.title, el, onShow: () => v.render(el),
      };
    }),
  ];
}
