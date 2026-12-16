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
// Content backend: Document Authoring (admin.da.live) through the DA SDK.
const DA = 'https://admin.da.live';
const AEM = 'https://admin.hlx.page';

const stripExt = (path) => path.replace(/\.html$/, '');

// eslint-disable-next-line import/prefer-default-export
export function createDaBackend({
  org, repo, token, daFetch, setPrompt,
}) {
  const call = (url, opts = {}) => {
    if (daFetch) return daFetch(url, opts);
    const headers = { ...(opts.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
    return fetch(url, { ...opts, headers });
  };
  const site = `/${org}/${repo}`;
  // AEM admin API (preview / publish / status) for a DA path, e.g. /about.html → /about.
  const aem = async (action, path, method = 'GET') => {
    const url = `${AEM}/${action}/${org}/${repo}/main${stripExt(path)}`;
    const res = token
      ? await fetch(url, { method, headers: { Authorization: `Bearer ${token}` } })
      : await call(url, { method });
    if (!res.ok) {
      const why = res.headers.get('x-error');
      throw new Error(`${action === 'live' ? 'Publish' : action[0].toUpperCase() + action.slice(1)} ${path}: HTTP ${res.status}${why ? ` (${why})` : ''}`);
    }
    return res;
  };
  const relative = (full) => (full.startsWith(site) ? full.slice(site.length) : full);

  async function list(folder) {
    const res = await call(`${DA}/list${site}${folder}`);
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`List ${folder}: HTTP ${res.status}`);
    const json = await res.json();
    const items = Array.isArray(json) ? json : (json.items ?? []);
    return items.map((item) => ({ path: relative(item.path), ext: item.ext ?? null }));
  }

  return {
    mode: 'da',
    async listDocs(folder, depth = 4) {
      const out = [];
      const walk = async (path, level) => {
        const items = await list(path);
        await Promise.all(items.map(async (item) => {
          if (item.ext === 'html') out.push(item.path);
          else if (!item.ext && level < depth) await walk(item.path, level + 1);
        }));
      };
      await walk(folder, 0);
      return out.sort();
    },
    async read(path) {
      const res = await call(`${DA}/source${site}${path}`, { cache: 'no-store' });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Read ${path}: HTTP ${res.status}`);
      return res.text();
    },
    async readJson(path) {
      const text = await this.read(path);
      return text ? JSON.parse(text) : null;
    },
    async writeJson(path, data) {
      const body = new FormData();
      body.append('data', new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const res = await call(`${DA}/source${site}${path}`, { method: 'POST', body });
      if (!res.ok) throw new Error(`Save ${path}: HTTP ${res.status}`);
    },
    // DA's permission for a path ("x-da-actions: /repo/path=read,write"), also for files that don't
    // exist yet.
    async canWrite(path) {
      const res = await call(`${DA}/source${site}${path}`, { method: 'HEAD', cache: 'no-store' });
      const actions = res.headers.get('x-da-actions');
      return actions ? actions.split('=').pop().split(',').includes('write') : false;
    },
    // Skill names from the DA site config's `skills` sheet (where DA's agent reads them), for
    // suggestions only.
    async listSkills() {
      const res = await call(`${DA}/config${site}/`);
      if (!res.ok) return [];
      const json = await res.json();
      return (json?.skills?.data ?? []).map((row) => row.key).filter(Boolean);
    },
    site: { org, repo },
    // The DA site config (multi-sheet JSON). Writing it needs config (admin) rights.
    async readConfig() {
      const res = await call(`${DA}/config${site}/`, { cache: 'no-store' });
      if (res.status === 404) return {};
      if (!res.ok) throw new Error(`Read site config: HTTP ${res.status}`);
      return res.json();
    },
    async writeConfig(config) {
      const body = new FormData();
      body.append('config', JSON.stringify(config));
      const res = await call(`${DA}/config${site}/`, { method: 'POST', body });
      if (!res.ok) throw new Error(`Save site config: HTTP ${res.status}${res.status === 403 ? ' (you need config rights on the site)' : ''}`);
    },
    // Preview and live state of a path: { preview: { url, at } | null, live: { url, at } | null }.
    async status(path) {
      const json = await (await aem('status', path)).json();
      const pick = (env) => (json[env]?.status === 200
        ? { url: json[env].url, at: json[env].lastModified }
        : null);
      return { preview: pick('preview'), live: pick('live') };
    },
    async preview(path) { await aem('preview', path, 'POST'); },
    // Publishing takes the previewed version, so preview first.
    async publish(path) {
      await aem('preview', path, 'POST');
      await aem('live', path, 'POST');
    },
    editUrl: (path) => `https://da.live/edit#${site}${stripExt(path)}`,
    formUrl: (path) => `https://da.live/form#${site}${stripExt(path)}`,
    async prompt(text) {
      if (setPrompt) {
        await setPrompt(text, { autoSend: false });
        return 'chat';
      }
      await navigator.clipboard.writeText(text);
      return 'clipboard';
    },
  };
}
