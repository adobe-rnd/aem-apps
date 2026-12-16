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
import assert from 'node:assert/strict';
import { setup, json } from '../helpers.js';

export const SRC = '<body><header></header><main><div><p>Hello <code>npm i</code></p></div></main><footer></footer></body>';
export const PAGE = { body: SRC };
export const SHEET = { body: JSON.stringify({ ':type': 'sheet', data: [{ key: 'k', value: 'v' }] }) };
export const pages = (...names) => Object.fromEntries(names.map((n) => [`/o/s/en/${n}.html`, PAGE]));
export const hang = () => new Promise(() => {});
export const vendorFail = () => ({ status: 500, headers: {}, body: '' });

export function router(routes) {
  return (req) => routes[new URL(req.request.url).pathname](req);
}

export const body = (call) => JSON.parse(call.request.body);
export const sentTo = (env, path) => env.egressCalls
  .filter((c) => new URL(c.request.url).pathname === path).map(body);

export function counting(extra = {}) {
  let n = 0;
  return router({
    '/submit': () => {
      n += 1;
      return json({ id: `v${n}` });
    },
    ...extra,
  });
}

export const item = (name, lang = 'de', ext = 'html') => ({
  source: `/en/${name}.${ext}`, target: `/${lang}/${name}.${ext}`, lang,
});

export function intent(items, { config, ...extra } = {}) {
  return {
    action: 'translate',
    source: { site: 's', lang: 'en' },
    target: { site: 's' },
    items,
    config: {
      connector: 'vendor', options: { k: 1 }, locations: ['/de'], ...config,
    },
    title: 'T',
    ...extra,
  };
}

export async function created(env, items, extra) {
  const res = await env.core.createJob(intent(items, extra));
  assert.equal(res.ok, true, JSON.stringify(res.error));
  return res.job;
}

export async function started(env, items, extra) {
  const job = await created(env, items, extra);
  const start = await job.start();
  return { job, start };
}

export const states = (job) => job.getStatus().items.map((i) => [i.key, i.state]);

/**
 * A core whose connector module is the fixture plus `module`, with every module call recorded.
 * Capabilities default to one item per batch; connector calls time out after 20 ms.
 */
export function stub({
  files = pages('a', 'b'), module = {}, capabilities = {}, deps = {},
} = {}) {
  const calls = [];
  const base = {
    submit: (input) => ({
      state: { key: input.submissionKey },
      jobs: [{ id: input.submissionKey, targets: input.targets }],
    }),
    status: (input) => ({ state: { ...input.state, polled: true }, items: [] }),
    fetch: (input) => ({ state: input.state, items: [] }),
    ...module,
  };
  const recorded = Object.fromEntries(Object.entries(base).map(([name, fn]) => [
    name,
    (input, host) => {
      calls.push([name, input]);
      return fn(input, host);
    },
  ]));
  const env = setup({
    files,
    module: recorded,
    manifest: { capabilities: { maxBatchItems: 1, ...capabilities } },
    deps: { callTimeoutMs: 20, ...deps },
  });
  const named = (name) => calls.filter(([n]) => n === name).map(([, input]) => input);
  return { ...env, calls, named };
}
