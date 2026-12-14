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
const HOST = 'api.sample.example.com';
const PREFIX = '/v1/projects/';
const LANGUAGE_PAIRS = [{ from: 'en', to: ['de', 'fr', 'es', 'it', 'ja'] }];
const POLLS_UNTIL_DONE = 2;

const reply = (status, body) => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export function translateHtml(html, DOMParser) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walk = (node) => {
    if (node.nodeType === 3) {
      node.textContent = node.textContent.toUpperCase();
      return;
    }
    if (node.nodeType === 1 && node.getAttribute('translate') === 'no') return;
    [...node.childNodes].forEach(walk);
  };
  walk(doc.documentElement);
  return doc.documentElement.outerHTML;
}

export function isStubUrl(url) {
  try {
    const u = new URL(url);
    return u.hostname === HOST && u.pathname.startsWith('/v1/');
  } catch {
    return false;
  }
}

export function createStubVendor({ DOMParser }) {
  const jobs = new Map();
  let counter = 0;

  function submit(body) {
    counter += 1;
    const id = `stub-job-${counter}`;
    jobs.set(id, { ...body, id, polls: 0 });
    return reply(201, { id });
  }

  function status(job) {
    job.polls += 1;
    const done = job.polls >= POLLS_UNTIL_DONE;
    const documents = job.documents.flatMap((d) => job.targets.map((lang) => ({
      id: d.id, lang, state: done ? 'done' : 'translating',
    })));
    return reply(200, { progress: done ? 100 : 50, documents });
  }

  function fetchTranslations(job, lang, ids) {
    if (job.polls < POLLS_UNTIL_DONE) return reply(409, { error: 'not done' });
    const documents = job.documents
      .filter((d) => !ids.length || ids.includes(d.id))
      .map((d) => ({ id: d.id, html: translateHtml(d.html, DOMParser) }));
    return reply(200, { documents });
  }

  function handle({ url, method = 'GET', body }) {
    const u = new URL(url);
    const rest = u.pathname.slice(PREFIX.length).split('/');
    const [, resource, id, sub, lang] = rest;
    const json = body ? JSON.parse(body) : {};
    if (resource === 'languages') return reply(200, { pairs: LANGUAGE_PAIRS });
    if (resource === 'jobs' && !id) {
      if (method === 'POST') return submit(json);
      const name = u.searchParams.get('name');
      const found = [...jobs.values()].filter((j) => j.name === name);
      return reply(200, { jobs: found.map((j) => ({ id: j.id })) });
    }
    const job = jobs.get(id);
    if (!job) return reply(404, { error: 'unknown job' });
    if (!sub) return status(job);
    if (sub === 'cancel') return reply(200, {});
    if (sub === 'translations') {
      const ids = (u.searchParams.get('ids') ?? '').split(',').filter(Boolean).map(decodeURIComponent);
      return fetchTranslations(job, lang, ids);
    }
    return reply(404, { error: 'unknown endpoint' });
  }

  return { handle, jobs, matches: isStubUrl };
}
