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
 * Joins the panel to the record: reads its copies in the site's locations, translates one when
 * asked, and opens a copy in the editor. Ported from SC Studio's Locales controller (AEMXSC/
 * sc-studio ui/locales/controller.js, by Courtney Remekie); here the panel is an editor
 * extension, so it opens a copy by asking the editor to change its address (`setHash`), and it
 * re-reads on Refresh, since the editor doesn't tell panels about saves.
 *
 * When the author opens another record, the editor reloads this panel with a new handshake, so
 * the controller only ever serves the record it started with.
 */
/* eslint-disable import/prefer-default-export */
import {
  publishLocales, readLocales, rollOut, translatePage, translateRecord,
} from '../site/locales.js';
import { msmAppUrl } from '../core/storage.js';
import { createLimiter } from '../core/rate-limit.js';

const editorHash = (org, site, path) => `#/${org}/${site}${path}`;

const DELIVERED = {
  preview: 'previewed', publish: 'published', unpreview: 'unpreviewed', unpublish: 'unpublished',
};

/**
 * @param {HTMLElement} panel an `sc-locales-panel`
 * @param {{ origin: string, port: MessagePort, context: { org: string, site: string,
 *   path: string }, api: object }} editor from the handshake
 */
export function createLocalesController(panel, {
  origin, port, context, api,
}) {
  const { org, site, path } = context;
  const limit = createLimiter();
  let translating = ''; // one at a time, kept across reads
  let delivery = ''; // the preview or publish in flight, as `<path>|<action>`
  let kind = ''; // `record` (structured content) or `page`, read once
  let docs = api; // the API for that kind: pages are HTML, addressed without `.json`

  Object.assign(panel, { msm: msmAppUrl(org, site), path });

  async function read() {
    // set only once it is known, so a failed check is made again
    kind ||= await api.documentKind(path);
    const page = kind === 'page';
    docs = page ? api.pages : api;
    panel.page = page;
    const rows = await readLocales(docs, path, { limit });
    const editor = page ? 'canvas' : 'form';
    panel.rows = rows && rows.map((l) => ({ ...l, url: `${origin}/${editor}${editorHash(org, site, l.path)}` }));
    panel.busy = translating;
  }

  async function refresh() {
    panel.error = '';
    panel.loading = true;
    try {
      await read();
    } catch (error) {
      panel.rows = panel.rows ?? [];
      panel.error = `Locales couldn't be read: ${error.message}`;
    } finally {
      panel.loading = false;
    }
  }

  panel.addEventListener('refresh', () => refresh());

  panel.addEventListener('publish-list', async () => {
    Object.assign(panel, { publishing: true, error: '', note: '' });
    const out = await publishLocales(api, path, { limit });
    panel.publishing = false;
    if (out.ok) {
      panel.note = `Published ${out.count} locations to /locations.json and ${out.shown} previewed or published locales of ${out.page} to /locale-status.json.`;
    } else {
      panel.error = out.error;
    }
  });

  panel.addEventListener('deliver', async (e) => {
    const { path: target, action } = e.detail;
    if (delivery || translating) return;
    delivery = `${target}|${action}`;
    Object.assign(panel, { delivering: delivery, error: '', note: '' });
    let out;
    try {
      out = await docs.deliver(target, action);
    } catch (error) {
      out = { ok: false, error: error.message };
    }
    if (!out.ok) {
      delivery = '';
      Object.assign(panel, { delivering: '', error: out.error });
      return;
    }
    try {
      await read();
      panel.note = `${target} is ${DELIVERED[action]}.`;
    } catch (error) {
      panel.error = `${target} is ${DELIVERED[action]}, but Locales couldn't refresh: ${error.message}`;
    }
    delivery = '';
    panel.delivering = '';
  });

  panel.addEventListener('open', (e) => {
    port.postMessage({ action: 'setHash', details: editorHash(org, site, e.detail.path) });
  });

  // Translating a location's copy, or rolling the source out to it: the row's `via` says which.
  panel.addEventListener('localize', async (e) => {
    const {
      path: target, language, from, state, via,
    } = e.detail;
    if (translating || delivery) return;
    translating = target;
    Object.assign(panel, { busy: target, error: '', note: '' });
    const rolling = via === 'rollout';
    let make = kind === 'page' ? translatePage : translateRecord;
    if (rolling) make = rollOut;
    const out = await make(docs, {
      from, to: { path: target, language }, overwrite: state === 'own',
    });
    translating = '';
    if (!out.ok) {
      Object.assign(panel, { busy: '', error: out.error });
      return;
    }
    try {
      await read();
    } catch (error) {
      Object.assign(panel, { busy: '', error: `${target} is saved, but Locales couldn't refresh: ${error.message}` });
      return;
    }
    if (out.invalid.length) {
      const fields = out.invalid.map((p) => p.replace(/^\/data\//, '')).join(', ');
      panel.note = `${target} is saved; check ${fields}: the translation breaks the model's rules.`;
    } else {
      panel.note = rolling ? `${target} is rolled out from ${from.path}.` : `${target} is translated and saved.`;
    }
  });

  if (!api.hasToken) {
    panel.unavailable = 'Sign in to the structured content editor to see this record\'s locales.';
    return;
  }
  refresh();
}
