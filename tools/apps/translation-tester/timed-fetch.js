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
export const REQUEST_TIMEOUT_MS = 120000;
const READS = ['text', 'json', 'arrayBuffer', 'blob', 'formData'];

/**
 * Wraps fetch so that a request, including reading its body, is aborted after `ms`. A stalled
 * request then rejects instead of hanging, so the calls waiting on it end.
 * @param {Function} fetchFn
 * @param {{ ms?: number, setTimer?: Function, clearTimer?: Function }} [opts]
 */
export default function timedFetch(fetchFn, {
  ms = REQUEST_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  return async (url, init = {}) => {
    const controller = new AbortController();
    const timer = setTimer(() => controller.abort(new Error(`the request to ${url} took longer than ${ms / 1000} s`)), ms);
    timer?.unref?.();
    const signals = [init.signal, controller.signal].filter(Boolean);
    const signal = signals.length > 1 ? AbortSignal.any(signals) : controller.signal;
    let resp;
    try {
      resp = await fetchFn(url, { ...init, signal });
    } catch (e) {
      clearTimer(timer);
      throw e;
    }
    READS.forEach((name) => {
      if (typeof resp?.[name] !== 'function') return;
      const read = resp[name].bind(resp);
      resp[name] = () => read().finally(() => clearTimer(timer));
    });
    return resp;
  };
}
