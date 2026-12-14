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
const MAX_RETRIES = 3;
const MAX_WAIT_S = 60;

const defaultSleep = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

function waitMs(resp, attempt) {
  const header = resp?.headers?.get('retry-after');
  const seconds = Number(header);
  if (header && Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds, MAX_WAIT_S) * 1000;
  }
  return 1000 * 2 ** attempt;
}

/**
 * Fetches, retrying a 429 or a thrown network error up to 3 times. Returns the last
 * response, or throws the last network error once the retries are spent.
 */
export default async function fetchWithRetry(fetch, sleep, url, init, attempt = 0) {
  const wait = sleep ?? defaultSleep;
  let resp;
  let failure;
  try {
    resp = await fetch(url, init);
  } catch (e) {
    failure = e;
  }
  if (resp && resp.status !== 429) return resp;
  if (attempt >= MAX_RETRIES) {
    if (failure) throw failure;
    return resp;
  }
  await wait(waitMs(resp, attempt));
  return fetchWithRetry(fetch, wait, url, init, attempt + 1);
}
