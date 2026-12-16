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
const VENDOR = 'https://api.vendor.test';

async function post(host, path, body) {
  const res = await host.message({
    type: 'egress',
    url: `${VENDOR}${path}`,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.error) return res;
  if (res.status >= 400) return { error: { code: 'vendor-error', message: `vendor ${res.status}` } };
  return JSON.parse(res.body);
}

export default {
  async languages(input, host) {
    return post(host, '/languages', {});
  },
  async submit(input, host) {
    const res = await post(host, '/submit', { items: input.items, targets: input.targets });
    if (res.error) return res;
    return {
      state: { vendorId: res.id, count: input.items.length },
      jobs: [{ id: res.id, targets: input.targets }],
    };
  },
  async status(input, host) {
    const res = await post(host, '/status', { id: input.state.vendorId });
    if (res.error) return res;
    return { state: { ...input.state, polled: true }, items: res.items, progress: res.progress };
  },
  async fetch(input, host) {
    const res = await post(host, '/fetch', { id: input.state.vendorId, lang: input.lang, ids: input.ids });
    if (res.error) return res;
    return { state: { ...input.state, fetched: true }, items: res.items };
  },
};
