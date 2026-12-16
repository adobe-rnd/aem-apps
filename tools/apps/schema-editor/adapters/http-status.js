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
// The HTTP statuses the adapters read. The core and UI get their meaning, not the status.
export const NOT_FOUND = 404;
export const TOO_MANY_REQUESTS = 429;
const DENIED = [401, 403];

/** A failed request: its error, plus `missing` (404) or `denied` (401, 403). */
export function failure(error, status) {
  if (status === NOT_FOUND) return { error, missing: true };
  if (DENIED.includes(status)) return { error, denied: true };
  return { error };
}
