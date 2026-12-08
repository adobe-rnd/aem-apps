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
// JSON Pointer (RFC 6901) reference tokens: `~` and `/` are escaped as `~0` and `~1`.

export function encodePointerToken(token) {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

export function decodePointerToken(token) {
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}
