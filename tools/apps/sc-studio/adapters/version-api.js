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
 * A record's versions, from whichever API keeps them: DA's (admin.da.live) or, for sites moved
 * to Helix 6, the Source Bus's (api.aem.live). Experience Workspace's own History does the same
 * (da-nx nx2/utils/api.js `versions`). Both backends answer in DA's version list shape:
 * `{ timestamp, users: [{ email }], label, url }`, where a saved copy has a `url`.
 */
import { convertHtmlToJson } from '../../../deps/da-sc-sdk/dist/index.js';
import { sourceBusVersions } from '../core/model/record-helpers.js';
import { parseRecordJson } from '../core/model/record-json.js';
import { AEM_ADMIN, AEM_API, DA_ADMIN } from '../core/routes.js';

const upgraded = new Map();

/**
 * Whether a site keeps its source (and so its versions) in the Source Bus: AEM's admin ping
 * says so with an `x-api-upgrade-available` header. Asked once per site. An answer that isn't
 * the ping's own (offline, signed out, a server error) reads as "no" for that call only: it is
 * not kept, so one failure doesn't decide the site's store for the rest of the session.
 */
export function isSourceBus(daFetch, org, site) {
  const key = `${org}/${site}`;
  if (!upgraded.has(key)) {
    const forget = () => {
      upgraded.delete(key);
      return false;
    };
    upgraded.set(key, daFetch(`${AEM_ADMIN}/ping/${org}/${site}`)
      .then((r) => {
        if (r?.ok) return r.headers?.get('x-api-upgrade-available') != null;
        // 404: AEM doesn't know the site, which stays so
        return r?.status === 404 ? false : forget();
      })
      .catch(forget));
  }
  return upgraded.get(key);
}

/**
 * @param {object} o
 * @param {string} o.org
 * @param {string} o.site
 * @param {string} o.path the record's path, without .html
 * @param {(url: string, opts?: object) => Promise<Response>} o.daFetch
 */
export default function versionApi({
  org, site, path, daFetch,
}) {
  const file = `${path}.html`;
  // a Helix 6 record is its `.json`, and so are its history and saved copies
  const bus = `${AEM_API}/${org}/sites/${site}/source${path}.json`;

  /** A saved version's source (HTML, or JSON on Helix 6), by the `url` its list entry carries. */
  async function read(url) {
    const r = await daFetch(/^https:\/\//.test(url) ? url : `${DA_ADMIN}${url}`);
    if (!r.ok) throw new Error(`Couldn't read that version (${r.status}).`);
    return r.text();
  }

  return {
    /**
     * The record's history, saved versions and plain edits, in DA's list shape ([] if none),
     * or null when it couldn't be read, so the view says so instead of showing no history.
     */
    async list() {
      const json = (url) => daFetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (await isSourceBus(daFetch, org, site)) {
        const [snapshots, history] = await Promise.all(['.versions', '.history'].map((s) => json(`${bus}/${s}`)));
        if (!snapshots || !history) return null;
        return sourceBusVersions(snapshots, history.entries, `${bus}/.versions`);
      }
      return json(`${DA_ADMIN}/versionlist/${org}/${site}${file}`);
    },

    read,

    /** A saved version as a record, `{ metadata, data }`. */
    async record(url) {
      const text = await read(url);
      if (await isSourceBus(daFetch, org, site)) return parseRecordJson(text);
      const { json, error } = convertHtmlToJson({ html: text });
      if (error) throw new Error(error);
      return json;
    },

    /** Replaces the record's source with a version's, in the store the site reads (a restore). */
    async write(text) {
      if (await isSourceBus(daFetch, org, site)) {
        return daFetch(bus, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text });
      }
      const body = new FormData();
      body.append('data', new Blob([text], { type: 'text/html' }));
      return daFetch(`${DA_ADMIN}/source/${org}/${site}${file}`, { method: 'POST', body });
    },

    /** Saves the record as it is now as a version, with an optional label. True when saved. */
    async create(label) {
      if (await isSourceBus(daFetch, org, site)) {
        // the Source Bus takes the label as a `comment` query parameter, with no body
        const url = new URL(`${bus}/.versions`);
        if (label) url.searchParams.set('comment', label);
        const r = await daFetch(url.toString(), { method: 'POST' }).catch(() => null);
        return Boolean(r?.ok);
      }
      const r = await daFetch(`${DA_ADMIN}/versionsource/${org}/${site}${file}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(label ? { label } : {}),
      }).catch(() => null);
      return Boolean(r?.ok);
    },
  };
}
