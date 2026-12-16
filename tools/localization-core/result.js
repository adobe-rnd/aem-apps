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
/**
 * A failed internal result.
 * @returns {{ error: { code: string, message: string } }}
 */
export function fail(code, message, extra) {
  return { error: { code, message, ...extra } };
}

/**
 * Turns an internal result (`{ error }` or a payload) into a public one:
 * `{ ok: true, ...payload }` or `{ ok: false, error }`.
 */
export function toResult(result) {
  if (result?.error) {
    const { error, ...rest } = result;
    return { ok: false, error, ...rest };
  }
  return { ok: true, ...result };
}

/** The message of a thrown value, which may not be an Error. */
export const messageOf = (e) => (e instanceof Error ? e.message : String(e));
