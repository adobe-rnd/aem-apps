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
 * Record mode's Locales view (a tool panel view, beside Versions: the record across the site's
 * locations, as Versions is the record over time), the `sc-locales` element (ui/locales). It
 * has a tab only when the record is in one of the site's locations (Multi-site Management's
 * locations sheet), and a badge on its tab with the count of copies out of date. The badge is
 * worked out when the record opens and each time the view is shown or a copy is translated, not
 * on each save of the record. Translate puts the source location's record into another location
 * (adapters/translate.js).
 */
import { readLocales } from '../../adapters/locales.js';
import { translateRecord } from '../../adapters/translate.js';
import { openRecordHere, studioRecordUrl } from '../../adapters/shell.js';
import { msmAppUrl } from '../../core/routes.js';
import { outOfDateTab } from '../../core/model/locations.js';
import './locales.js';

/**
 * @param {object} o
 * @param {{ org: string, site: string, path: string }} o.doc
 * @param {(url: string, opts?: object) => Promise<Response>} o.daFetch
 * @param {string} o.token
 * @param {(o: { off: boolean, badge: string, alert: string }) => void} o.onState the tab's: off
 *   when the record is in no location, its badge and what it says while a copy is out of date
 * @returns {{ check: () => Promise<void>, render: (container: HTMLElement) => Promise<void> }}
 */
export default function startLocales({
  doc, daFetch, token, onState,
}) {
  const { org, site } = doc;
  const view = Object.assign(document.createElement('sc-locales'), { msm: msmAppUrl(org, site) });
  let translating = ''; // the path being translated: one at a time, kept across reads

  const report = (rows) => onState({ off: !rows, ...outOfDateTab(rows) });

  async function read() {
    const rows = await readLocales({
      doc, daFetch, token, publishing: true,
    });
    report(rows);
    view.rows = rows && rows.map((l) => ({ ...l, url: studioRecordUrl(org, site, l.path) }));
    view.busy = translating;
  }

  view.addEventListener('open', (e) => openRecordHere(org, site, e.detail.path));

  view.addEventListener('translate', async (e) => {
    const {
      path: target, language, from, stale,
    } = e.detail;
    if (translating) return;
    translating = target;
    Object.assign(view, { busy: target, error: '', note: '' });
    const out = await translateRecord({
      doc,
      from,
      to: { path: target, language },
      overwrite: Boolean(stale),
      daFetch,
      token,
      parseHtml: (h) => new DOMParser().parseFromString(h, 'text/html'),
    });
    translating = '';
    if (!out.ok) {
      Object.assign(view, { busy: '', error: out.error });
      return;
    }
    try {
      await read();
    } catch (error) {
      Object.assign(view, { busy: '', error: `${target} is saved, but Locales couldn't refresh: ${error.message}` });
      return;
    }
    if (out.invalid.length) {
      const fields = out.invalid.map((p) => p.replace(/^\/data\//, '')).join(', ');
      view.note = `${target} is saved; check ${fields}: the translation breaks the model's rules.`;
    }
  });

  return {
    /**
     * Whether the record has locales and any is out of date, for the tab, without drawing. When
     * that can't be read, the tab stays, so opening it shows why.
     */
    async check() {
      try {
        report(await readLocales({ doc, daFetch, token }));
      } catch {
        onState({ off: false, ...outOfDateTab(null) });
      }
    },
    /** Draws the view into the tool panel's container, each time it is shown. */
    async render(container) {
      if (view.parentElement !== container) container.replaceChildren(view);
      view.error = '';
      try {
        await read();
      } catch (error) {
        view.rows = view.rows ?? [];
        view.error = `Locales couldn't be read: ${error.message}`;
      }
    },
  };
}
