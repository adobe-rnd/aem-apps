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
// A fetch for adapter tests: each route answers by the first rule whose pattern matches the URL;
// every call is recorded. A rule's answer is a Response, or a function (url, opts) => Response.

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', ...headers },
});

export const status = (code, headers = {}) => () => new Response(null, { status: code, headers });

/**
 * @param {[RegExp|string, Response|Function][]} rules
 * @returns {{ fetch: Function, calls: { url: string, opts: object }[] }}
 */
export function createFakeFetch(rules) {
  const calls = [];
  const fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const rule = rules.find(([pattern]) => (pattern instanceof RegExp
      ? pattern.test(url) : String(url) === pattern));
    if (!rule) return new Response(null, { status: 404 });
    const answer = rule[1];
    return typeof answer === 'function' ? answer(String(url), opts) : answer.clone();
  };
  return { fetch, calls };
}
